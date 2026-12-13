import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isInterviewSkipped } from '../job-applications/job-application-skip.rules';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { JobApplicationEntity } from '../job-applications/entities/job-application.entity';
import { JobApplicationEventEntity } from '../job-applications/entities/job-application-event.entity';
import {
  ApplicationActorType,
  ApplicationHistoryKind,
  CLOSED_STATUSES,
  JobApplicationStatus,
} from '../job-applications/constants/job-application.constants';
import { ApplicationTestService } from '../mcq/application-test.service';
import { ApplicationInterviewEntity } from './entities/application-interview.entity';
import {
  CancelInterviewDto,
  ChangeInterviewResultDto,
  InterviewFeedbackDto,
  InterviewResultDto,
  RescheduleInterviewDto,
  ScheduleInterviewDto,
} from './dto';
import {
  CANCELLABLE_INTERVIEW_STATUSES,
  DECIDED_INTERVIEW_STATUSES,
  FEEDBACK_INTERVIEW_STATUSES,
  INTERVIEW_ERRORS,
  INTERVIEW_LIMITS,
  INTERVIEW_LINK_PATTERN,
  INTERVIEW_RESPONSES,
  INTERVIEW_RESULT_TO_STATUS,
  InterviewMode,
  InterviewResult,
  InterviewStatus,
  OPEN_INTERVIEW_STATUSES,
  POSTGRES_UNIQUE_VIOLATION,
  RESULT_INTERVIEW_STATUSES,
  RESULT_SHOWN_STATUSES,
  SCHEDULABLE_APPLICATION_STATUSES,
} from './constants/interview.constants';
import {
  CandidateInterviewView,
  HrInterviewView,
  InterviewDetails,
  InterviewHistoryEvent,
  InterviewHistoryInfo,
  InterviewPlace,
  InterviewResultNote,
} from './interview.types';

/**
 * Interview rounds on an application. HR schedules, reschedules, cancels, writes feedback and
 * gives the result; the application services read rounds for the history and the candidate.
 */
@Injectable()
export class ApplicationInterviewService {
  constructor(
    @InjectRepository(ApplicationInterviewEntity)
    private readonly repository: Repository<ApplicationInterviewEntity>,
    private readonly dataSource: DataSource,
    private readonly testService: ApplicationTestService,
  ) {}

  // ==================== HR ====================

  /** Rounds in order, cancelled ones included. */
  async listForApplication(applicationId: string): Promise<HrInterviewView[]> {
    await this.findApplication(applicationId);
    const interviews = await this.repository.find({
      where: { applicationId },
      order: { createdAt: 'ASC' },
    });
    const names = await this.findUserNames(interviews.flatMap((i) => this.actorIds(i)));
    const isOpen = await this.isApplicationOpen(applicationId);
    const latestId = this.latestRound(interviews)?.id;
    return interviews.map((interview) =>
      this.toHrView(interview, names, isOpen && interview.id === latestId),
    );
  }

  /**
   * The first round moves a shortlisted application to INTERVIEW. Another round needs the
   * previous one passed or failed (or cancelled).
   */
  async schedule(applicationId: string, dto: ScheduleInterviewDto, userId: string) {
    const application = await this.findApplication(applicationId);
    if (!SCHEDULABLE_APPLICATION_STATUSES.includes(application.status)) {
      throw new BadRequestException(INTERVIEW_ERRORS.CANNOT_SCHEDULE);
    }
    if (await this.testService.hasOpenTest(applicationId)) {
      throw new BadRequestException(INTERVIEW_ERRORS.TEST_OPEN);
    }
    if (await this.testService.isLatestTestFailed(applicationId)) {
      throw new BadRequestException(INTERVIEW_ERRORS.TEST_FAILED);
    }
    const rounds = await this.repository.find({ where: { applicationId } });
    // MCQ first: the first round waits for a passed or skipped test.
    if (!rounds.length && !(await this.testService.isTestCleared(applicationId))) {
      throw new BadRequestException(INTERVIEW_ERRORS.TEST_FIRST);
    }
    if (rounds.some((round) => OPEN_INTERVIEW_STATUSES.includes(round.status))) {
      throw new ConflictException(INTERVIEW_ERRORS.ROUND_OPEN);
    }
    const place = await this.toPlace(dto);
    const roundNumber =
      rounds
        .filter((round) => round.status !== InterviewStatus.CANCELLED)
        .reduce((max, round) => Math.max(max, round.roundNumber), 0) + 1;

    try {
      const saved = await this.dataSource.transaction(async (em) => {
        const repo = em.getRepository(ApplicationInterviewEntity);
        const row = await repo.save(
          repo.create({
            ...place,
            applicationId,
            candidateId: application.candidateId,
            roundNumber,
            roundType: dto.roundType,
            status: InterviewStatus.SCHEDULED,
            reschedules: [],
            createdBy: userId,
          }),
        );
        if (application.status === JobApplicationStatus.SHORTLISTED) {
          await this.moveToInterview(application, userId, em);
        }
        return row;
      });
      return { message: INTERVIEW_RESPONSES.SCHEDULED, id: saved.id };
    } catch (error) {
      if (this.isUniqueViolation(error)) throw new ConflictException(INTERVIEW_ERRORS.ROUND_OPEN);
      throw error;
    }
  }

  async reschedule(
    applicationId: string,
    interviewId: string,
    dto: RescheduleInterviewDto,
    userId: string,
  ) {
    const interview = await this.findInterview(applicationId, interviewId);
    if (interview.status !== InterviewStatus.SCHEDULED) {
      throw new BadRequestException(INTERVIEW_ERRORS.CANNOT_RESCHEDULE);
    }
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException(INTERVIEW_ERRORS.REASON_REQUIRED);
    const place = await this.toPlace(dto);
    const now = new Date();
    await this.repository.update(
      { id: interviewId, status: InterviewStatus.SCHEDULED },
      {
        ...place,
        reschedules: [
          ...(interview.reschedules ?? []),
          {
            at: now,
            by: userId,
            reason,
            previousScheduledAt: interview.scheduledAt,
            scheduledAt: place.scheduledAt,
          },
        ],
        updatedBy: userId,
      },
    );
    return { message: INTERVIEW_RESPONSES.RESCHEDULED };
  }

  async cancel(
    applicationId: string,
    interviewId: string,
    dto: CancelInterviewDto,
    userId: string,
  ) {
    const interview = await this.findInterview(applicationId, interviewId);
    if (!CANCELLABLE_INTERVIEW_STATUSES.includes(interview.status)) {
      throw new BadRequestException(INTERVIEW_ERRORS.CANNOT_CANCEL);
    }
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException(INTERVIEW_ERRORS.REASON_REQUIRED);
    await this.repository.update(
      { id: interviewId, status: In([...CANCELLABLE_INTERVIEW_STATUSES]) },
      {
        status: InterviewStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelledBy: userId,
        cancelReason: reason,
        updatedBy: userId,
      },
    );
    return { message: INTERVIEW_RESPONSES.CANCELLED };
  }

  /** The first feedback marks the interview as held; later calls edit it. */
  async saveFeedback(
    applicationId: string,
    interviewId: string,
    dto: InterviewFeedbackDto,
    userId: string,
  ) {
    const interview = await this.findInterview(applicationId, interviewId);
    if (!FEEDBACK_INTERVIEW_STATUSES.includes(interview.status)) {
      throw new BadRequestException(INTERVIEW_ERRORS.CANNOT_FEEDBACK);
    }
    const now = new Date();
    const isFirst = interview.status === InterviewStatus.SCHEDULED;
    if (isFirst && interview.scheduledAt.getTime() > now.getTime()) {
      throw new BadRequestException(INTERVIEW_ERRORS.NOT_STARTED);
    }
    await this.repository.update(
      { id: interviewId, status: interview.status },
      {
        rating: dto.rating,
        feedback: dto.feedback?.trim() || null,
        feedbackAt: now,
        feedbackBy: userId,
        updatedBy: userId,
        ...(isFirst
          ? { status: InterviewStatus.COMPLETED, completedAt: now, completedBy: userId }
          : {}),
      },
    );
    return { message: INTERVIEW_RESPONSES.FEEDBACK_SAVED };
  }

  /** Pass, fail or on hold; an on-hold round can later pass or fail. */
  async giveResult(
    applicationId: string,
    interviewId: string,
    dto: InterviewResultDto,
    userId: string,
  ) {
    const interview = await this.findInterview(applicationId, interviewId);
    if (!RESULT_INTERVIEW_STATUSES.includes(interview.status)) {
      throw new BadRequestException(INTERVIEW_ERRORS.FEEDBACK_FIRST);
    }
    if (dto.result === InterviewResult.ON_HOLD && interview.status === InterviewStatus.ON_HOLD) {
      throw new BadRequestException(INTERVIEW_ERRORS.ALREADY_ON_HOLD);
    }
    if (!(await this.isApplicationOpen(applicationId))) {
      throw new BadRequestException(INTERVIEW_ERRORS.APPLICATION_CLOSED);
    }
    const now = new Date();
    const note = dto.note?.trim() || null;
    // Put back on hold by a correction: deciding again is a correction too, so the first result stays.
    if (interview.resultAt) {
      if (!note) throw new BadRequestException(INTERVIEW_ERRORS.REASON_REQUIRED);
      await this.recordChange(interview, INTERVIEW_RESULT_TO_STATUS[dto.result], note, userId);
      return { message: INTERVIEW_RESPONSES.RESULT[dto.result] };
    }
    const isHold = dto.result === InterviewResult.ON_HOLD;
    await this.repository.update(
      { id: interviewId, status: interview.status },
      {
        status: INTERVIEW_RESULT_TO_STATUS[dto.result],
        updatedBy: userId,
        ...(isHold
          ? { heldAt: now, heldBy: userId, heldNote: note }
          : { resultAt: now, resultBy: userId, resultNote: note }),
      },
    );
    return { message: INTERVIEW_RESPONSES.RESULT[dto.result] };
  }

  /**
   * Corrects a pass or fail given by mistake, or puts the round back on hold. Only the latest
   * round that was not cancelled, and only while the application is open.
   */
  async changeResult(
    applicationId: string,
    interviewId: string,
    dto: ChangeInterviewResultDto,
    userId: string,
  ) {
    const interview = await this.findInterview(applicationId, interviewId);
    if (!(await this.isApplicationOpen(applicationId))) {
      throw new BadRequestException(INTERVIEW_ERRORS.APPLICATION_CLOSED);
    }
    if (!DECIDED_INTERVIEW_STATUSES.includes(interview.status)) {
      throw new BadRequestException(INTERVIEW_ERRORS.CANNOT_CHANGE_RESULT);
    }
    const to = INTERVIEW_RESULT_TO_STATUS[dto.result];
    if (to === interview.status) throw new BadRequestException(INTERVIEW_ERRORS.SAME_RESULT);
    const rounds = await this.repository.find({ where: { applicationId } });
    if (this.latestRound(rounds)?.id !== interviewId) {
      throw new BadRequestException(INTERVIEW_ERRORS.NOT_LATEST_ROUND);
    }
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException(INTERVIEW_ERRORS.REASON_REQUIRED);
    try {
      await this.recordChange(interview, to, reason, userId);
    } catch (error) {
      // Back on hold while another round is open (should not happen for the latest round).
      if (this.isUniqueViolation(error)) throw new ConflictException(INTERVIEW_ERRORS.ROUND_OPEN);
      throw error;
    }
    return { message: INTERVIEW_RESPONSES.RESULT_CHANGED };
  }

  // ==================== For the application services ====================

  /** Called when an application is rejected or withdrawn: rounds not yet held are cancelled. */
  /** A round is waiting to be held or for its result. */
  async hasOpenRound(applicationId: string): Promise<boolean> {
    return (
      (await this.repository.count({
        where: { applicationId, status: In([...OPEN_INTERVIEW_STATUSES]) },
      })) > 0
    );
  }

  /** HR skipped the interviews after the latest round (or before any was held). */
  async isInterviewSkipped(applicationId: string): Promise<boolean> {
    return await isInterviewSkipped(this.dataSource, applicationId);
  }

  async cancelOpenForApplication(applicationId: string, em: EntityManager): Promise<void> {
    await em
      .getRepository(ApplicationInterviewEntity)
      .update(
        { applicationId, status: In([...CANCELLABLE_INTERVIEW_STATUSES]) },
        { status: InterviewStatus.CANCELLED, cancelledAt: new Date() },
      );
  }

  /** Every step of every round, for the history. */
  async historyFor(applicationId: string): Promise<InterviewHistoryEvent[]> {
    const interviews = await this.repository.find({
      where: { applicationId },
      order: { createdAt: 'ASC' },
    });
    const names = await this.findUserNames(interviews.flatMap((i) => this.actorIds(i)));
    const hr = (id: string | null): Pick<InterviewHistoryEvent, 'actorType' | 'actorName'> =>
      id
        ? { actorType: ApplicationActorType.HR, actorName: names.get(id) ?? '—' }
        : { actorType: ApplicationActorType.SYSTEM, actorName: null };

    return interviews.flatMap((interview) => {
      const firstScheduledAt =
        interview.reschedules?.[0]?.previousScheduledAt ?? interview.scheduledAt;
      const info = (extra: Partial<InterviewHistoryInfo> = {}): InterviewHistoryInfo => ({
        roundNumber: interview.roundNumber,
        roundType: interview.roundType,
        mode: interview.mode,
        durationMinutes: interview.durationMinutes,
        interviewerName: interview.interviewerName,
        scheduledAt: interview.scheduledAt,
        previousScheduledAt: null,
        rating: null,
        ...extra,
      });
      const step = (
        key: string,
        kind: ApplicationHistoryKind,
        at: Date | null,
        actorId: string | null,
        note: string | null,
        details: InterviewHistoryInfo,
      ): InterviewHistoryEvent[] =>
        at
          ? [
              {
                id: `${interview.id}:${key}`,
                kind,
                at,
                note,
                interview: details,
                resultChange: null,
                ...hr(actorId),
              },
            ]
          : [];
      const changes = interview.resultChanges ?? [];
      // The first pass or fail, before any correction.
      const firstResult = changes[0]?.from ?? interview.status;
      const finalKind =
        firstResult === InterviewStatus.PASSED
          ? ApplicationHistoryKind.INTERVIEW_PASSED
          : ApplicationHistoryKind.INTERVIEW_FAILED;

      return [
        ...step(
          'scheduled',
          ApplicationHistoryKind.INTERVIEW_SCHEDULED,
          interview.createdAt,
          interview.createdBy ?? null,
          interview.candidateNote,
          info({ scheduledAt: firstScheduledAt }),
        ),
        ...(interview.reschedules ?? []).flatMap((entry, index) =>
          step(
            `rescheduled-${index}`,
            ApplicationHistoryKind.INTERVIEW_RESCHEDULED,
            new Date(entry.at),
            entry.by,
            entry.reason,
            info({
              scheduledAt: new Date(entry.scheduledAt),
              previousScheduledAt: new Date(entry.previousScheduledAt),
            }),
          ),
        ),
        ...step(
          'completed',
          ApplicationHistoryKind.INTERVIEW_COMPLETED,
          interview.completedAt,
          interview.completedBy,
          null,
          info({ rating: interview.rating }),
        ),
        ...step(
          'on-hold',
          ApplicationHistoryKind.INTERVIEW_ON_HOLD,
          interview.heldAt,
          interview.heldBy,
          interview.heldNote,
          info(),
        ),
        ...step(
          'result',
          finalKind,
          interview.resultAt,
          interview.resultBy,
          interview.resultNote,
          info(),
        ),
        ...step(
          'cancelled',
          ApplicationHistoryKind.INTERVIEW_CANCELLED,
          interview.cancelledAt,
          interview.cancelledBy,
          interview.cancelReason,
          info(),
        ),
        ...changes.map(
          (change, index): InterviewHistoryEvent => ({
            id: `${interview.id}:changed-${index}`,
            kind: ApplicationHistoryKind.INTERVIEW_RESULT_CHANGED,
            at: new Date(change.at),
            note: change.reason,
            interview: info(),
            resultChange: { from: change.from, to: change.to },
            ...hr(change.by),
          }),
        ),
      ];
    });
  }

  /** The candidate's rounds per application, in order; no rating or feedback. */
  async candidateViewsFor(
    applicationIds: string[],
  ): Promise<Map<string, CandidateInterviewView[]>> {
    const grouped = new Map<string, CandidateInterviewView[]>();
    if (!applicationIds.length) return grouped;
    const interviews = await this.repository.find({
      where: { applicationId: In(applicationIds) },
      order: { createdAt: 'ASC' },
    });
    const names = await this.findUserNames(interviews.flatMap((i) => this.actorIds(i)));
    interviews.forEach((interview) => {
      grouped.set(interview.applicationId, [
        ...(grouped.get(interview.applicationId) ?? []),
        this.toCandidateView(interview, names),
      ]);
    });
    return grouped;
  }

  // ==================== Helpers ====================

  /** Checks the mode's address or link and finds the interviewer's name. */
  private async toPlace(
    dto: ScheduleInterviewDto | RescheduleInterviewDto,
  ): Promise<InterviewPlace> {
    const scheduledAt = new Date(dto.scheduledAt);
    if (scheduledAt.getTime() < Date.now() - INTERVIEW_LIMITS.PAST_GRACE_MS) {
      throw new BadRequestException(INTERVIEW_ERRORS.IN_PAST);
    }
    const location = dto.location?.trim() || null;
    const meetingLink = dto.meetingLink?.trim() || null;
    if (dto.mode === InterviewMode.IN_PERSON && !location) {
      throw new BadRequestException(INTERVIEW_ERRORS.LOCATION_REQUIRED);
    }
    if (dto.mode === InterviewMode.VIDEO && !meetingLink) {
      throw new BadRequestException(INTERVIEW_ERRORS.LINK_REQUIRED);
    }
    if (
      dto.mode === InterviewMode.VIDEO &&
      meetingLink &&
      !INTERVIEW_LINK_PATTERN.test(meetingLink)
    ) {
      throw new BadRequestException(INTERVIEW_ERRORS.LINK_INVALID);
    }

    let interviewerName = dto.interviewerName?.trim() || '';
    const interviewerUserId = dto.interviewerUserId ?? null;
    if (interviewerUserId) {
      const name = (await this.findUserNames([interviewerUserId])).get(interviewerUserId);
      if (!name) throw new BadRequestException(INTERVIEW_ERRORS.INTERVIEWER_NOT_FOUND);
      interviewerName = name;
    }
    if (!interviewerName) throw new BadRequestException(INTERVIEW_ERRORS.INTERVIEWER_REQUIRED);

    return {
      scheduledAt,
      durationMinutes: dto.durationMinutes,
      mode: dto.mode,
      // Keep only what the mode uses, so old values do not linger after a mode change.
      location: dto.mode === InterviewMode.IN_PERSON ? location : null,
      meetingLink: dto.mode === InterviewMode.VIDEO ? meetingLink : null,
      interviewerUserId,
      interviewerName,
      candidateNote: dto.candidateNote?.trim() || null,
    };
  }

  /** SHORTLISTED → INTERVIEW, with a history row in the same transaction. */
  private async moveToInterview(
    application: JobApplicationEntity,
    userId: string,
    em: EntityManager,
  ): Promise<void> {
    await em
      .getRepository(JobApplicationEntity)
      .update(
        { id: application.id },
        { status: JobApplicationStatus.INTERVIEW, statusChangedAt: new Date(), updatedBy: userId },
      );
    const events = em.getRepository(JobApplicationEventEntity);
    await events.save(
      events.create({
        applicationId: application.id,
        fromStatus: application.status,
        toStatus: JobApplicationStatus.INTERVIEW,
        note: null,
        actorType: ApplicationActorType.HR,
        actorId: userId,
        createdBy: userId,
      }),
    );
  }

  private toHrView(
    interview: ApplicationInterviewEntity,
    names: Map<string, string>,
    isLatestOnOpenApplication: boolean,
  ): HrInterviewView {
    const name = (id: string | null | undefined): string | null =>
      id ? names.get(id) ?? '—' : null;
    return {
      ...this.details(interview),
      interviewerUserId: interview.interviewerUserId,
      scheduledByName: name(interview.createdBy),
      createdAt: interview.createdAt,
      reschedules: (interview.reschedules ?? []).map((entry) => ({
        at: entry.at,
        byName: name(entry.by) ?? '—',
        reason: entry.reason,
        previousScheduledAt: entry.previousScheduledAt,
        scheduledAt: entry.scheduledAt,
      })),
      cancelledAt: interview.cancelledAt,
      cancelledByName: name(interview.cancelledBy),
      cancelReason: interview.cancelReason,
      completedAt: interview.completedAt,
      rating: interview.rating,
      feedback: interview.feedback,
      feedbackAt: interview.feedbackAt,
      feedbackByName: name(interview.feedbackBy),
      hold: interview.heldAt
        ? {
            note: interview.heldNote ?? '',
            byName: name(interview.heldBy) ?? '—',
            at: interview.heldAt,
          }
        : null,
      result: interview.resultAt
        ? {
            note: interview.resultNote,
            byName: name(interview.resultBy) ?? '—',
            at: interview.resultAt,
          }
        : null,
      resultChanges: (interview.resultChanges ?? []).map((change) => ({
        at: change.at,
        byName: name(change.by) ?? '—',
        from: change.from,
        to: change.to,
        reason: change.reason,
      })),
      canChangeResult:
        isLatestOnOpenApplication && DECIDED_INTERVIEW_STATUSES.includes(interview.status),
    };
  }

  private toCandidateView(
    interview: ApplicationInterviewEntity,
    names: Map<string, string>,
  ): CandidateInterviewView {
    const name = (id: string | null | undefined): string => (id && names.get(id)) || '—';
    const lastReschedule = interview.reschedules?.at(-1);
    const hasResult = RESULT_SHOWN_STATUSES.includes(interview.status);
    // The latest of: put on hold, the first pass or fail, each correction. It explains the status now shown.
    const steps: InterviewResultNote[] = [
      ...(interview.heldAt
        ? [{ note: interview.heldNote, byName: name(interview.heldBy), at: interview.heldAt }]
        : []),
      ...(interview.resultAt
        ? [{ note: interview.resultNote, byName: name(interview.resultBy), at: interview.resultAt }]
        : []),
      ...(interview.resultChanges ?? []).map((change) => ({
        note: change.reason,
        byName: name(change.by),
        at: new Date(change.at),
      })),
    ];
    const latestStep = steps.reduce<InterviewResultNote | null>(
      (latest, step) =>
        !latest || new Date(step.at).getTime() > new Date(latest.at).getTime() ? step : latest,
      null,
    );
    return {
      ...this.details(interview),
      createdAt: interview.createdAt,
      rescheduled: lastReschedule
        ? { reason: lastReschedule.reason, byName: name(lastReschedule.by), at: lastReschedule.at }
        : null,
      cancelled: interview.cancelledAt
        ? {
            reason: interview.cancelReason,
            byName: interview.cancelledBy ? name(interview.cancelledBy) : null,
            at: interview.cancelledAt,
          }
        : null,
      result: hasResult ? latestStep : null,
    };
  }

  private details(interview: ApplicationInterviewEntity): InterviewDetails {
    return {
      id: interview.id,
      roundNumber: interview.roundNumber,
      roundType: interview.roundType,
      status: interview.status,
      scheduledAt: interview.scheduledAt,
      durationMinutes: interview.durationMinutes,
      mode: interview.mode,
      location: interview.location,
      meetingLink: interview.meetingLink,
      interviewerName: interview.interviewerName,
      candidateNote: interview.candidateNote,
    };
  }

  /** Moves the round to another result and keeps the correction. */
  private async recordChange(
    interview: ApplicationInterviewEntity,
    to: InterviewStatus,
    reason: string,
    userId: string,
  ): Promise<void> {
    await this.repository.update(
      { id: interview.id, status: interview.status },
      {
        status: to,
        resultChanges: [
          ...(interview.resultChanges ?? []),
          { at: new Date(), by: userId, from: interview.status, to, reason },
        ],
        updatedBy: userId,
      },
    );
  }

  /** The latest round that was not cancelled. */
  private latestRound(
    interviews: ApplicationInterviewEntity[],
  ): ApplicationInterviewEntity | undefined {
    return interviews
      .filter((interview) => interview.status !== InterviewStatus.CANCELLED)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  }

  /** Not rejected or withdrawn. */
  private async isApplicationOpen(applicationId: string): Promise<boolean> {
    const application = await this.findApplication(applicationId);
    return !CLOSED_STATUSES.includes(application.status);
  }

  private actorIds(interview: ApplicationInterviewEntity): (string | null | undefined)[] {
    return [
      ...(interview.resultChanges ?? []).map((change) => change.by),
      interview.createdBy,
      interview.cancelledBy,
      interview.completedBy,
      interview.feedbackBy,
      interview.heldBy,
      interview.resultBy,
      ...(interview.reschedules ?? []).map((entry) => entry.by),
    ];
  }

  private async findApplication(id: string): Promise<JobApplicationEntity> {
    const application = await this.dataSource
      .getRepository(JobApplicationEntity)
      .findOne({ where: { id } });
    if (!application) throw new NotFoundException(INTERVIEW_ERRORS.APPLICATION_NOT_FOUND);
    return application;
  }

  private async findInterview(
    applicationId: string,
    interviewId: string,
  ): Promise<ApplicationInterviewEntity> {
    const interview = await this.repository.findOne({
      where: { id: interviewId, applicationId },
    });
    if (!interview) throw new NotFoundException(INTERVIEW_ERRORS.INTERVIEW_NOT_FOUND);
    return interview;
  }

  /** User id → "First Last". */
  private async findUserNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    return await this.testService.findUserNames(ids);
  }

  private isUniqueViolation(error: unknown): boolean {
    const { code, driverError } = (error ?? {}) as {
      code?: string;
      driverError?: { code?: string };
    };
    return code === POSTGRES_UNIQUE_VIOLATION || driverError?.code === POSTGRES_UNIQUE_VIOLATION;
  }
}
