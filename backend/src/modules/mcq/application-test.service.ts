import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import { JobApplicationEntity } from '../job-applications/entities/job-application.entity';
import { JobApplicationSkipEntity } from '../job-applications/entities/job-application-skip.entity';
import { JobApplicationEventEntity } from '../job-applications/entities/job-application-event.entity';
import { ApplicationSkipStage } from '../job-applications/constants/job-application.constants';
import {
  ApplicationActorType,
  ApplicationHistoryKind,
  CLOSED_STATUSES,
  JobApplicationStatus,
} from '../job-applications/constants/job-application.constants';
import { ApplicationInterviewEntity } from '../interviews/entities/application-interview.entity';
import { InterviewStatus } from '../interviews/constants/interview.constants';
import { ApplicationTestEntity } from './entities/application-test.entity';
import { McqQuestionEntity } from './entities/mcq-question.entity';
import { CancelTestDto, ChangeTestResultDto, DecideTestDto, SendTestDto } from './dto';
import {
  ApplicationTestStatus,
  CANCELLABLE_TEST_STATUSES,
  DECIDED_TEST_STATUSES,
  MCQ_ANSWER_TYPE_SQL,
  MCQ_ERRORS,
  MCQ_RESPONSES,
  McqAnswerType,
  McqAutoSubmitReason,
  McqLevel,
  MCQ_LEVELS,
  MCQ_TAB_SWITCH_LIMIT,
  OPEN_TEST_STATUSES,
  POSTGRES_UNIQUE_VIOLATION,
  SCORED_TEST_STATUSES,
  TestDecision,
  TEST_DEADLINE_GRACE_MS,
} from './constants/mcq.constants';
import {
  CandidateTestSummary,
  HrApplicationTestView,
  TestAnswers,
  TestHistoryEvent,
  TestHistoryInfo,
  TestQuestionReview,
} from './mcq.types';
import { isExactMatch, shuffle, splitQuestionCount } from './mcq-answer.util';
import { McqQuestionService } from './mcq-question.service';

/**
 * The test on an application. HR sends, cancels, and passes or fails it; the application
 * services use it to cancel open tests and to show a test on the candidate's card.
 */
@Injectable()
export class ApplicationTestService {
  constructor(
    @InjectRepository(ApplicationTestEntity)
    private readonly repository: Repository<ApplicationTestEntity>,
    private readonly dataSource: DataSource,
    private readonly questionService: McqQuestionService,
  ) {}

  // ==================== HR ====================

  async listForApplication(applicationId: string): Promise<HrApplicationTestView[]> {
    await this.findApplication(applicationId);
    const tests = await this.finalizeExpired(
      await this.repository.find({ where: { applicationId }, order: { sentAt: 'DESC' } }),
    );
    const names = await this.findUserNames(tests.flatMap((test) => this.actorIds(test)));
    // Once interviews have started, the test is settled: its result can no longer change.
    const isOpen =
      (await this.isApplicationOpen(applicationId)) &&
      !(await this.hasInterviewRounds(applicationId));
    // Newest first: the first test that was not cancelled is the one whose result can change.
    const latestId = tests.find((test) => test.status !== ApplicationTestStatus.CANCELLED)?.id;
    return tests.map((test) => this.toHrView(test, names, isOpen && test.id === latestId));
  }

  /**
   * Every step of every test on an application, oldest test first, for the history: sent (a
   * second one is a retest), started, submitted, passed or failed, cancelled.
   */
  async historyFor(applicationId: string): Promise<TestHistoryEvent[]> {
    const tests = await this.repository.find({
      where: { applicationId },
      order: { sentAt: 'ASC' },
    });
    const names = await this.findUserNames(tests.flatMap((test) => this.actorIds(test)));
    const hr = (id: string | null): Pick<TestHistoryEvent, 'actorType' | 'actorName'> =>
      id
        ? { actorType: ApplicationActorType.HR, actorName: names.get(id) ?? '—' }
        : { actorType: ApplicationActorType.SYSTEM, actorName: null };
    const candidate = { actorType: ApplicationActorType.CANDIDATE, actorName: null };
    return tests.flatMap((test, index) => {
      const info: TestHistoryInfo = {
        number: index + 1,
        questionCount: test.questionCount,
        durationMinutes: test.durationMinutes,
        totalMarks: test.totalMarks,
        passMarks: test.passMarks,
        score: SCORED_TEST_STATUSES.includes(test.status) ? test.score : null,
        autoSubmitReason: test.autoSubmitReason,
        tabSwitchCount: test.tabSwitchCount ?? 0,
      };
      const step = (
        kind: ApplicationHistoryKind,
        at: Date | null,
        actor: Pick<TestHistoryEvent, 'actorType' | 'actorName'>,
        note: string | null = null,
      ): TestHistoryEvent[] =>
        at
          ? [{ id: `${test.id}:${kind}`, kind, at, note, test: info, resultChange: null, ...actor }]
          : [];
      const changes = test.resultChanges ?? [];
      // The first decision, before any correction.
      const decided = changes[0]?.from ?? test.status;
      const decision =
        decided === ApplicationTestStatus.PASSED
          ? ApplicationHistoryKind.TEST_PASSED
          : ApplicationHistoryKind.TEST_FAILED;
      return [
        ...step(ApplicationHistoryKind.TEST_SENT, test.sentAt, hr(test.createdBy)),
        ...step(ApplicationHistoryKind.TEST_STARTED, test.startedAt, candidate),
        ...step(ApplicationHistoryKind.TEST_SUBMITTED, test.submittedAt, candidate),
        ...step(decision, test.decidedAt, hr(test.decidedBy), test.note),
        ...step(
          ApplicationHistoryKind.TEST_CANCELLED,
          test.cancelledAt,
          hr(test.decidedBy),
          test.note,
        ),
        ...changes.map(
          (change, changeIndex): TestHistoryEvent => ({
            id: `${test.id}:changed-${changeIndex}`,
            kind: ApplicationHistoryKind.TEST_RESULT_CHANGED,
            at: new Date(change.at),
            note: change.reason,
            test: info,
            resultChange: { from: change.from, to: change.to },
            ...hr(change.by),
          }),
        ),
      ];
    });
  }

  /** Picks HR's number of questions at random from the active bank. */
  async send(applicationId: string, dto: SendTestDto, userId: string) {
    const application = await this.findApplication(applicationId);
    if (application.status !== JobApplicationStatus.SHORTLISTED) {
      throw new BadRequestException(MCQ_ERRORS.NOT_SHORTLISTED);
    }
    const totalMarks = dto.questionCount * dto.marksPerQuestion;
    if (dto.passMarks > totalMarks) throw new BadRequestException(MCQ_ERRORS.PASS_MARKS);
    const open = await this.repository.count({
      where: { applicationId, status: In([...OPEN_TEST_STATUSES]) },
    });
    if (open > 0) throw new ConflictException(MCQ_ERRORS.TEST_ALREADY_OPEN);
    // A pass settles it; only a failed or cancelled test can be followed by another.
    const passed = await this.repository.count({
      where: { applicationId, status: ApplicationTestStatus.PASSED },
    });
    if (passed > 0) throw new ConflictException(MCQ_ERRORS.TEST_ALREADY_PASSED);

    const levels = MCQ_LEVELS.filter((level) => dto.levels.includes(level));
    const questions = await this.pickQuestions(dto.questionCount, levels);

    try {
      const saved = await this.repository.save(
        this.repository.create({
          applicationId,
          candidateId: application.candidateId,
          questionCount: dto.questionCount,
          marksPerQuestion: dto.marksPerQuestion,
          totalMarks,
          passMarks: dto.passMarks,
          durationMinutes: dto.durationMinutes,
          levels,
          questions: questions.map((q) => ({
            id: q.id,
            question: q.question,
            options: q.options,
            correctIndexes: q.correctIndexes,
            explanation: q.explanation ?? null,
            level: q.level,
          })),
          answers: {},
          status: ApplicationTestStatus.SENT,
          sentAt: new Date(),
          createdBy: userId,
        }),
      );
      return { message: MCQ_RESPONSES.TEST_SENT, id: saved.id };
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(MCQ_ERRORS.TEST_ALREADY_OPEN);
      }
      throw error;
    }
  }

  /**
   * Only from HR's levels, mixed together at random. About 75% single-answer and 25% multiple
   * when those levels have both, shuffled together.
   */
  private async pickQuestions(count: number, levels: McqLevel[]): Promise<McqQuestionEntity[]> {
    const { singleCount, multipleCount } = await this.questionService.countActive(levels);
    if (singleCount + multipleCount < count) {
      throw new BadRequestException(
        MCQ_ERRORS.NOT_ENOUGH_QUESTIONS_AT_LEVELS(
          count,
          singleCount + multipleCount,
          levels.map((level) => level.toLowerCase()).join(' / '),
        ),
      );
    }
    const mix = splitQuestionCount(count, singleCount, multipleCount);
    const pick = (type: McqAnswerType, limit: number): Promise<McqQuestionEntity[]> =>
      limit > 0
        ? this.dataSource
            .getRepository(McqQuestionEntity)
            .createQueryBuilder('q')
            .where('q.isActive = true')
            .andWhere('q.level IN (:...levels)', { levels })
            .andWhere(MCQ_ANSWER_TYPE_SQL[type])
            .orderBy('RANDOM()')
            .limit(limit)
            .getMany()
        : Promise.resolve([]);
    const [single, multiple] = await Promise.all([
      pick(McqAnswerType.SINGLE, mix.single),
      pick(McqAnswerType.MULTIPLE, mix.multiple),
    ]);
    const picked = [...single, ...multiple];
    if (picked.length < count) {
      throw new BadRequestException(MCQ_ERRORS.NOT_ENOUGH_QUESTIONS(count, picked.length));
    }
    return shuffle(picked);
  }

  async cancel(applicationId: string, testId: string, dto: CancelTestDto, userId: string) {
    const test = await this.findTest(applicationId, testId);
    if (!CANCELLABLE_TEST_STATUSES.includes(test.status)) {
      throw new BadRequestException(MCQ_ERRORS.CANNOT_CANCEL);
    }
    await this.repository.update(
      { id: testId, status: In([...CANCELLABLE_TEST_STATUSES]) },
      {
        status: ApplicationTestStatus.CANCELLED,
        cancelledAt: new Date(),
        note: dto.note?.trim() || null,
        decidedBy: userId,
        updatedBy: userId,
      },
    );
    return { message: MCQ_RESPONSES.TEST_CANCELLED };
  }

  /** HR's call after seeing the score; the pass mark only guides it. */
  async decide(applicationId: string, testId: string, dto: DecideTestDto, userId: string) {
    const test = await this.findTest(applicationId, testId);
    if (test.status !== ApplicationTestStatus.SUBMITTED) {
      throw new BadRequestException(MCQ_ERRORS.NOT_SUBMITTED);
    }
    const isPassed = dto.decision === TestDecision.PASSED;
    await this.repository.update(
      { id: testId, status: ApplicationTestStatus.SUBMITTED },
      {
        status: isPassed ? ApplicationTestStatus.PASSED : ApplicationTestStatus.FAILED,
        decidedAt: new Date(),
        decidedBy: userId,
        note: dto.note?.trim() || null,
        updatedBy: userId,
      },
    );
    return { message: isPassed ? MCQ_RESPONSES.TEST_PASSED : MCQ_RESPONSES.TEST_FAILED };
  }

  /**
   * Corrects a pass or fail given by mistake. Only the latest test that was not cancelled, and
   * only while the application is open; the first decision stays in the history.
   */
  async changeResult(
    applicationId: string,
    testId: string,
    dto: ChangeTestResultDto,
    userId: string,
  ) {
    const test = await this.findTest(applicationId, testId);
    if (!(await this.isApplicationOpen(applicationId))) {
      throw new BadRequestException(MCQ_ERRORS.APPLICATION_CLOSED);
    }
    if (!DECIDED_TEST_STATUSES.includes(test.status)) {
      throw new BadRequestException(MCQ_ERRORS.CANNOT_CHANGE_RESULT);
    }
    const to =
      dto.decision === TestDecision.PASSED
        ? ApplicationTestStatus.PASSED
        : ApplicationTestStatus.FAILED;
    if (to === test.status) throw new BadRequestException(MCQ_ERRORS.SAME_RESULT);
    const latest = await this.repository.findOne({
      where: { applicationId, status: Not(ApplicationTestStatus.CANCELLED) },
      order: { sentAt: 'DESC' },
    });
    if (latest?.id !== testId) throw new BadRequestException(MCQ_ERRORS.NOT_LATEST_TEST);
    if (await this.hasInterviewRounds(applicationId)) {
      throw new BadRequestException(MCQ_ERRORS.INTERVIEWS_STARTED);
    }
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException(MCQ_ERRORS.REASON_REQUIRED);
    const application = await this.findApplication(applicationId);

    await this.dataSource.transaction(async (em) => {
      await em.getRepository(ApplicationTestEntity).update(
        { id: testId, status: test.status },
        {
          status: to,
          resultChanges: [
            ...(test.resultChanges ?? []),
            { at: new Date(), by: userId, from: test.status, to, reason },
          ],
          updatedBy: userId,
        },
      );
      // A pass moved it on to Interview (rounds since cancelled, or interviews skipped). Failed
      // now, it goes back to Shortlisted so HR can send a retest or skip the test.
      if (
        to === ApplicationTestStatus.FAILED &&
        application.status === JobApplicationStatus.INTERVIEW
      ) {
        await this.moveBackToShortlisted(application, reason, userId, em);
      }
    });
    return { message: MCQ_RESPONSES.RESULT_CHANGED };
  }

  /** INTERVIEW → SHORTLISTED, with a history row, in the caller's transaction. */
  private async moveBackToShortlisted(
    application: JobApplicationEntity,
    note: string,
    userId: string,
    em: EntityManager,
  ): Promise<void> {
    await em.getRepository(JobApplicationEntity).update(
      { id: application.id, status: JobApplicationStatus.INTERVIEW },
      {
        status: JobApplicationStatus.SHORTLISTED,
        statusChangedAt: new Date(),
        updatedBy: userId,
      },
    );
    const events = em.getRepository(JobApplicationEventEntity);
    await events.save(
      events.create({
        applicationId: application.id,
        fromStatus: JobApplicationStatus.INTERVIEW,
        toStatus: JobApplicationStatus.SHORTLISTED,
        note,
        actorType: ApplicationActorType.HR,
        actorId: userId,
        createdBy: userId,
      }),
    );
  }

  // ==================== For the application services ====================

  /** Called when an application is rejected or withdrawn. */
  async cancelOpenForApplication(applicationId: string, em: EntityManager): Promise<void> {
    await em
      .getRepository(ApplicationTestEntity)
      .update(
        { applicationId, status: In([...CANCELLABLE_TEST_STATUSES]) },
        { status: ApplicationTestStatus.CANCELLED, cancelledAt: new Date() },
      );
  }

  /**
   * The latest test that was not cancelled was failed: no interview until that is settled. A
   * skip after the failure settles it (HR's call).
   */
  async isLatestTestFailed(applicationId: string): Promise<boolean> {
    const latest = await this.latestTest(applicationId);
    if (latest?.status !== ApplicationTestStatus.FAILED) return false;
    const skip = await this.latestSkip(applicationId);
    return !skip || skip.createdAt <= (latest.decidedAt ?? latest.sentAt);
  }

  /** HR skipped the test after the latest one (or before any was sent). */
  async isTestSkipped(applicationId: string): Promise<boolean> {
    const [latest, skip] = await Promise.all([
      this.latestTest(applicationId),
      this.latestSkip(applicationId),
    ]);
    return !!skip && (!latest || skip.createdAt > latest.sentAt);
  }

  /** The MCQ stage is over: a test was passed, or HR skipped the test. Interviews come after it. */
  async isTestCleared(applicationId: string): Promise<boolean> {
    const [passed, skipped] = await Promise.all([
      this.hasPassedTest(applicationId),
      this.isTestSkipped(applicationId),
    ]);
    return passed || skipped;
  }

  async hasPassedTest(applicationId: string): Promise<boolean> {
    return (
      (await this.repository.count({
        where: { applicationId, status: ApplicationTestStatus.PASSED },
      })) > 0
    );
  }

  private async latestTest(applicationId: string): Promise<ApplicationTestEntity | null> {
    return await this.repository.findOne({
      where: { applicationId, status: Not(ApplicationTestStatus.CANCELLED) },
      order: { sentAt: 'DESC' },
    });
  }

  private async latestSkip(applicationId: string): Promise<JobApplicationSkipEntity | null> {
    return await this.dataSource.getRepository(JobApplicationSkipEntity).findOne({
      where: { applicationId, stage: ApplicationSkipStage.TEST },
      order: { createdAt: 'DESC' },
    });
  }

  /** A test is waiting on the candidate or on HR's decision. */
  async hasOpenTest(applicationId: string): Promise<boolean> {
    const open = await this.finalizeExpired(
      await this.repository.find({
        where: { applicationId, status: In([...OPEN_TEST_STATUSES]) },
      }),
    );
    return open.some((test) => OPEN_TEST_STATUSES.includes(test.status));
  }

  /** The latest test that was not cancelled, per application. */
  /** Every test of each application, cancelled ones included, newest first. */
  async summariesForApplications(
    applicationIds: string[],
  ): Promise<Map<string, CandidateTestSummary[]>> {
    if (!applicationIds.length) return new Map();
    const tests = await this.finalizeExpired(
      await this.repository.find({
        where: { applicationId: In(applicationIds) },
        order: { sentAt: 'DESC' },
      }),
    );
    const names = await this.findUserNames(tests.flatMap((test) => this.actorIds(test)));
    const grouped = new Map<string, CandidateTestSummary[]>();
    tests.forEach((test) => {
      grouped.set(test.applicationId, [
        ...(grouped.get(test.applicationId) ?? []),
        this.toSummary(test, names),
      ]);
    });
    return grouped;
  }

  // ==================== Shared with the candidate side ====================

  /** `names` holds the decider's name (user id → name) for the action note. */
  toSummary(test: ApplicationTestEntity, names: Map<string, string>): CandidateTestSummary {
    const actedAt = test.decidedAt ?? test.cancelledAt;
    const lastChange = test.resultChanges?.at(-1);
    return {
      id: test.id,
      status: test.status,
      questionCount: test.questionCount,
      durationMinutes: test.durationMinutes,
      totalMarks: test.totalMarks,
      score: SCORED_TEST_STATUSES.includes(test.status) ? test.score : null,
      sentAt: test.sentAt,
      deadlineAt: test.deadlineAt,
      // A correction replaces the first decision's note: it explains the result now shown.
      actionNote: lastChange
        ? {
            note: lastChange.reason,
            byName: names.get(lastChange.by) ?? '—',
            at: new Date(lastChange.at),
          }
        : test.note && actedAt
        ? {
            note: test.note,
            byName: (test.decidedBy && names.get(test.decidedBy)) || '—',
            at: actedAt,
          }
        : null,
      submittedAt: test.submittedAt,
      isAutoSubmitted: test.isAutoSubmitted,
      autoSubmitReason: test.autoSubmitReason,
      tabSwitchCount: test.tabSwitchCount ?? 0,
      tabSwitchLimit: MCQ_TAB_SWITCH_LIMIT,
      startedAt: test.startedAt,
      decision: actedAt
        ? {
            status: test.cancelledAt
              ? ApplicationTestStatus.CANCELLED
              : test.resultChanges?.[0]?.from ?? test.status,
            note: test.note,
            byName: (test.decidedBy && names.get(test.decidedBy)) || '—',
            at: actedAt,
          }
        : null,
      resultChanges: (test.resultChanges ?? []).map((change) => ({
        from: change.from,
        to: change.to,
        reason: change.reason,
        byName: names.get(change.by) ?? '—',
        at: new Date(change.at),
      })),
    };
  }

  /** In progress and past the deadline (plus grace): submit the saved answers. */
  async finalizeExpired(tests: ApplicationTestEntity[]): Promise<ApplicationTestEntity[]> {
    const now = Date.now();
    const expired = tests.filter(
      (test) =>
        test.status === ApplicationTestStatus.IN_PROGRESS &&
        test.deadlineAt !== null &&
        now > test.deadlineAt.getTime() + TEST_DEADLINE_GRACE_MS,
    );
    await Promise.all(
      expired.map(async (test) => {
        const changes = this.scoreChanges(test, test.answers ?? {}, McqAutoSubmitReason.TIME_UP);
        await this.repository.update(
          { id: test.id, status: ApplicationTestStatus.IN_PROGRESS },
          changes,
        );
        Object.assign(test, changes);
      }),
    );
    return tests;
  }

  /**
   * The columns a submission sets. `autoReason` is null when the candidate submitted; a time-up
   * submit counts as made at the deadline.
   */
  scoreChanges(
    test: ApplicationTestEntity,
    answers: TestAnswers,
    autoReason: McqAutoSubmitReason | null,
  ): Partial<ApplicationTestEntity> {
    const isTimeUp = autoReason === McqAutoSubmitReason.TIME_UP;
    const correctCount = test.questions.filter((question) =>
      isExactMatch(answers[question.id], question.correctIndexes),
    ).length;
    return {
      answers,
      status: ApplicationTestStatus.SUBMITTED,
      submittedAt: isTimeUp && test.deadlineAt ? test.deadlineAt : new Date(),
      isAutoSubmitted: autoReason !== null,
      autoSubmitReason: autoReason,
      correctCount,
      score: correctCount * test.marksPerQuestion,
    };
  }

  /** The timer has run out (no grace): the candidate may submit with questions left open. */
  isDeadlineReached(test: ApplicationTestEntity): boolean {
    return test.deadlineAt !== null && Date.now() >= test.deadlineAt.getTime();
  }

  isPastDeadline(test: ApplicationTestEntity): boolean {
    return (
      test.deadlineAt !== null && Date.now() > test.deadlineAt.getTime() + TEST_DEADLINE_GRACE_MS
    );
  }

  // ==================== Helpers ====================

  private toHrView(
    test: ApplicationTestEntity,
    names: Map<string, string>,
    isLatestOnOpenApplication: boolean,
  ): HrApplicationTestView {
    const isScored = SCORED_TEST_STATUSES.includes(test.status);
    return {
      id: test.id,
      status: test.status,
      questionCount: test.questionCount,
      marksPerQuestion: test.marksPerQuestion,
      totalMarks: test.totalMarks,
      passMarks: test.passMarks,
      durationMinutes: test.durationMinutes,
      levels: test.levels ?? null,
      sentAt: test.sentAt,
      startedAt: test.startedAt,
      deadlineAt: test.deadlineAt,
      submittedAt: test.submittedAt,
      isAutoSubmitted: test.isAutoSubmitted,
      autoSubmitReason: test.autoSubmitReason,
      answeredCount: Object.keys(test.answers ?? {}).length,
      correctCount: isScored ? test.correctCount : null,
      score: isScored ? test.score : null,
      decidedAt: test.decidedAt,
      decidedByName: test.decidedBy ? names.get(test.decidedBy) ?? null : null,
      sentByName: test.createdBy ? names.get(test.createdBy) ?? null : null,
      note: test.note,
      cancelledAt: test.cancelledAt,
      tabSwitchCount: test.tabSwitchCount ?? 0,
      resultChanges: (test.resultChanges ?? []).map((change) => ({
        at: change.at,
        byName: names.get(change.by) ?? '—',
        from: change.from,
        to: change.to,
        reason: change.reason,
      })),
      canChangeResult: isLatestOnOpenApplication && DECIDED_TEST_STATUSES.includes(test.status),
      review: isScored ? this.toReview(test) : [],
    };
  }

  /** Every question with the chosen and the correct options. Call only for a scored test. */
  toReview(test: ApplicationTestEntity): TestQuestionReview[] {
    return test.questions.map((question) => {
      const chosenIndexes = test.answers?.[question.id] ?? [];
      return {
        id: question.id,
        question: question.question,
        options: question.options,
        correctIndexes: question.correctIndexes,
        chosenIndexes,
        isCorrect: isExactMatch(chosenIndexes, question.correctIndexes),
        explanation: question.explanation ?? null,
        level: question.level ?? null,
      };
    });
  }

  /** An interview round that was not cancelled exists. */
  private async hasInterviewRounds(applicationId: string): Promise<boolean> {
    const count = await this.dataSource.getRepository(ApplicationInterviewEntity).count({
      where: { applicationId, status: Not(InterviewStatus.CANCELLED) },
    });
    return count > 0;
  }

  /** Not rejected or withdrawn. */
  private async isApplicationOpen(applicationId: string): Promise<boolean> {
    const application = await this.findApplication(applicationId);
    return !CLOSED_STATUSES.includes(application.status);
  }

  private actorIds(test: ApplicationTestEntity): (string | null | undefined)[] {
    return [
      test.createdBy,
      test.decidedBy,
      ...(test.resultChanges ?? []).map((change) => change.by),
    ];
  }

  private async findApplication(id: string): Promise<JobApplicationEntity> {
    const application = await this.dataSource
      .getRepository(JobApplicationEntity)
      .findOne({ where: { id } });
    if (!application) throw new NotFoundException(MCQ_ERRORS.APPLICATION_NOT_FOUND);
    return application;
  }

  private async findTest(applicationId: string, testId: string): Promise<ApplicationTestEntity> {
    const [test] = await this.finalizeExpired(
      await this.repository.find({ where: { id: testId, applicationId } }),
    );
    if (!test) throw new NotFoundException(MCQ_ERRORS.TEST_NOT_FOUND);
    return test;
  }

  /** User id → "First Last". */
  async findUserNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return new Map();
    const rows: { id: string; firstName: string; lastName: string }[] = await this.dataSource.query(
      `SELECT id, "firstName", "lastName" FROM users WHERE id = ANY($1)`,
      [unique],
    );
    return new Map(rows.map((row) => [row.id, `${row.firstName} ${row.lastName}`.trim()]));
  }

  private isUniqueViolation(error: unknown): boolean {
    const { code, driverError } = (error ?? {}) as {
      code?: string;
      driverError?: { code?: string };
    };
    return code === POSTGRES_UNIQUE_VIOLATION || driverError?.code === POSTGRES_UNIQUE_VIOLATION;
  }
}
