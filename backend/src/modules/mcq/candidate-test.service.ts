import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ApplicationTestEntity } from './entities/application-test.entity';
import { ApplicationTestService } from './application-test.service';
import {
  ApplicationTestStatus,
  MCQ_ERRORS,
  MCQ_TAB_SWITCH_LIMIT,
  McqAutoSubmitReason,
  SCORED_TEST_STATUSES,
} from './constants/mcq.constants';
import { CandidateAwayResult, CandidateTestView, TestAnswers } from './mcq.types';
import { toIndexSet } from './mcq-answer.util';

/** The candidate takes a test: read it, start the timer, save answers, submit. */
@Injectable()
export class CandidateTestService {
  constructor(
    @InjectRepository(ApplicationTestEntity)
    private readonly repository: Repository<ApplicationTestEntity>,
    private readonly testService: ApplicationTestService,
    private readonly dataSource: DataSource,
  ) {}

  async get(candidateId: string, testId: string): Promise<CandidateTestView> {
    return this.toView(await this.findOwn(candidateId, testId));
  }

  /** Starts the timer. Starting again is refused so the clock cannot be reset. */
  async start(candidateId: string, testId: string): Promise<CandidateTestView> {
    const test = await this.findOwn(candidateId, testId);
    if (test.status !== ApplicationTestStatus.SENT) {
      throw new BadRequestException(MCQ_ERRORS.ALREADY_STARTED);
    }
    const startedAt = new Date();
    const deadlineAt = new Date(startedAt.getTime() + test.durationMinutes * 60_000);
    const result = await this.repository.update(
      { id: testId, status: ApplicationTestStatus.SENT },
      { status: ApplicationTestStatus.IN_PROGRESS, startedAt, deadlineAt },
    );
    if (!result.affected) throw new BadRequestException(MCQ_ERRORS.ALREADY_STARTED);
    return this.get(candidateId, testId);
  }

  /** Saved as the candidate goes, so closing the page loses nothing. */
  async saveAnswers(candidateId: string, testId: string, answers: TestAnswers) {
    const test = await this.findOpen(candidateId, testId);
    if (this.testService.isPastDeadline(test)) {
      await this.testService.finalizeExpired([test]);
      throw new BadRequestException(MCQ_ERRORS.TIME_UP);
    }
    const saved = this.checkAnswers(test, answers);
    await this.repository.update(
      { id: testId, status: ApplicationTestStatus.IN_PROGRESS },
      { answers: saved },
    );
    return { answeredCount: Object.keys(saved).length };
  }

  /**
   * The candidate left the test tab or window. Counted for HR; past the warnings the test is
   * submitted with the answers saved so far.
   */
  async recordAway(candidateId: string, testId: string): Promise<CandidateAwayResult> {
    const test = await this.findOpen(candidateId, testId);
    const tabSwitchCount = (test.tabSwitchCount ?? 0) + 1;
    if (this.testService.isPastDeadline(test)) {
      await this.testService.finalizeExpired([test]);
      return { tabSwitchCount: test.tabSwitchCount ?? 0, isSubmitted: true };
    }
    if (tabSwitchCount >= MCQ_TAB_SWITCH_LIMIT) {
      await this.repository.update(
        { id: testId, status: ApplicationTestStatus.IN_PROGRESS },
        {
          ...this.testService.scoreChanges(
            test,
            test.answers ?? {},
            McqAutoSubmitReason.TAB_SWITCH,
          ),
          tabSwitchCount,
        },
      );
      return { tabSwitchCount, isSubmitted: true };
    }
    await this.repository.increment(
      { id: testId, status: ApplicationTestStatus.IN_PROGRESS },
      'tabSwitchCount',
      1,
    );
    return { tabSwitchCount, isSubmitted: false };
  }

  /** After the deadline only the answers already saved count. */
  async submit(
    candidateId: string,
    testId: string,
    answers: TestAnswers,
  ): Promise<CandidateTestView> {
    const test = await this.findOpen(candidateId, testId);
    if (this.testService.isPastDeadline(test)) {
      await this.testService.finalizeExpired([test]);
    } else {
      const checked = this.checkAnswers(test, answers);
      // Before time runs out every question needs an answer; at the deadline, what is there counts.
      const isComplete = test.questions.every((question) => checked[question.id] !== undefined);
      const isTimeUp = this.testService.isDeadlineReached(test);
      if (!isComplete && !isTimeUp) {
        throw new BadRequestException(MCQ_ERRORS.ANSWER_ALL);
      }
      await this.repository.update(
        { id: testId, status: ApplicationTestStatus.IN_PROGRESS },
        this.testService.scoreChanges(test, checked, isTimeUp ? McqAutoSubmitReason.TIME_UP : null),
      );
    }
    return this.get(candidateId, testId);
  }

  private async findOwn(candidateId: string, testId: string): Promise<ApplicationTestEntity> {
    const test = await this.repository.findOne({ where: { id: testId, candidateId } });
    if (!test) throw new NotFoundException(MCQ_ERRORS.TEST_NOT_FOUND);
    const [current] = await this.testService.finalizeExpired([test]);
    return current;
  }

  private async findOpen(candidateId: string, testId: string): Promise<ApplicationTestEntity> {
    const test = await this.repository.findOne({ where: { id: testId, candidateId } });
    if (!test) throw new NotFoundException(MCQ_ERRORS.TEST_NOT_FOUND);
    if (test.status === ApplicationTestStatus.SENT) {
      throw new BadRequestException(MCQ_ERRORS.NOT_STARTED);
    }
    if (test.status !== ApplicationTestStatus.IN_PROGRESS) {
      throw new BadRequestException(MCQ_ERRORS.NOT_IN_PROGRESS);
    }
    return test;
  }

  /**
   * Every key must be a question of this test and every value a list of its option indexes;
   * a single-answer question takes one. Empty lists mean "not answered" and are dropped.
   */
  private checkAnswers(test: ApplicationTestEntity, answers: TestAnswers): TestAnswers {
    const questions = new Map(test.questions.map((q) => [q.id, q]));
    const entries = Object.entries(answers ?? {}).filter(
      ([, indexes]) => !Array.isArray(indexes) || indexes.length > 0,
    );
    const isValid = entries.every(([questionId, indexes]) => {
      const question = questions.get(questionId);
      if (!question || !Array.isArray(indexes)) return false;
      const maxCount = question.correctIndexes.length > 1 ? question.options.length : 1;
      return (
        indexes.length <= maxCount &&
        indexes.every(
          (index) => Number.isInteger(index) && index >= 0 && index < question.options.length,
        )
      );
    });
    if (!isValid) throw new BadRequestException(MCQ_ERRORS.INVALID_ANSWER);
    return Object.fromEntries(entries.map(([id, indexes]) => [id, toIndexSet(indexes)]));
  }

  private async toView(test: ApplicationTestEntity): Promise<CandidateTestView> {
    const [job]: { title: string }[] = await this.dataSource.query(
      `SELECT j.title FROM job_applications a JOIN job_openings j ON j.id = a."jobOpeningId"
       WHERE a.id = $1`,
      [test.applicationId],
    );
    const isInProgress = test.status === ApplicationTestStatus.IN_PROGRESS;
    const answers = test.answers ?? {};
    return {
      ...this.testService.toSummary(test, await this.testService.findUserNames([test.decidedBy])),
      jobTitle: job?.title ?? '',
      marksPerQuestion: test.marksPerQuestion,
      startedAt: test.startedAt,
      submittedAt: test.submittedAt,
      isAutoSubmitted: test.isAutoSubmitted,
      autoSubmitReason: test.autoSubmitReason,
      serverNow: new Date(),
      questions: isInProgress
        ? test.questions.map(({ id, question, options, correctIndexes }) => ({
            id,
            question,
            options,
            isMultiple: correctIndexes.length > 1,
          }))
        : [],
      answers: isInProgress ? answers : {},
      answeredCount: Object.keys(answers).length,
      correctCount: test.score === null ? null : test.correctCount,
      tabSwitchCount: test.tabSwitchCount ?? 0,
      tabSwitchLimit: MCQ_TAB_SWITCH_LIMIT,
      review: SCORED_TEST_STATUSES.includes(test.status) ? this.testService.toReview(test) : [],
    };
  }
}
