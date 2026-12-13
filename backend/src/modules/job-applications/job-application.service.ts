import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CandidateProfileService } from '../candidates/candidate-profile.service';
import { JobOpeningService } from '../job-openings/job-opening.service';
import { JobOpeningSummary } from '../job-openings/job-opening.types';
import { JobApplicationRepository } from './job-application.repository';
import { JobApplicationEntity } from './entities/job-application.entity';
import { JobApplicationEventEntity } from './entities/job-application-event.entity';
import { JobApplicationSkipEntity } from './entities/job-application-skip.entity';
import { DataSource } from 'typeorm';
import { ApplicationTestService } from '../mcq/application-test.service';
import { CandidateTestSummary } from '../mcq/mcq.types';
import { ApplicationTestStatus } from '../mcq/constants/mcq.constants';
import { ApplicationInterviewService } from '../interviews/application-interview.service';
import { CandidateInterviewView } from '../interviews/interview.types';
import { InterviewStatus } from '../interviews/constants/interview.constants';
import { ApplicationOfferService } from '../offers/application-offer.service';
import {
  ACTIVE_STATUSES,
  ApplicationActorType,
  ApplicationSkipStage,
  IN_REVIEW_STATUSES,
  JobApplicationStatus,
  JOB_APPLICATION_ERRORS,
  JOB_APPLICATION_RESPONSES,
  POSTGRES_UNIQUE_VIOLATION,
  SKIP_NOTE_WINDOW_MS,
  WITHDRAWABLE_STATUSES,
} from './constants/job-application.constants';
import {
  CandidateApplicationList,
  CandidateApplicationSummary,
  CandidateApplicationView,
} from './job-application.types';

/** The candidate's side of applications: apply, list, withdraw. */
@Injectable()
export class JobApplicationService {
  constructor(
    private readonly repository: JobApplicationRepository,
    private readonly profileService: CandidateProfileService,
    private readonly jobOpeningService: JobOpeningService,
    private readonly dataSource: DataSource,
    private readonly testService: ApplicationTestService,
    private readonly interviewService: ApplicationInterviewService,
    private readonly offerService: ApplicationOfferService,
  ) {}

  async listForCandidate(candidateId: string): Promise<CandidateApplicationList> {
    const applications = await this.repository.findForCandidate(candidateId);
    const jobs = await this.jobOpeningService.findSummaries([
      ...new Set(applications.map((application) => application.jobOpeningId)),
    ]);
    const ids = applications.map((application) => application.id);
    const [tests, events, skips, interviews, offers] = await Promise.all([
      this.testService.summariesForApplications(ids),
      this.repository.findEventsFor(ids),
      this.repository.findSkipsFor(ids),
      this.interviewService.candidateViewsFor(ids),
      this.offerService.candidateSummariesFor(applications),
    ]);
    const allEvents = [...events.values()].flat();
    const allSkips = [...skips.values()].flat();
    const names = await this.repository.findActorNames(
      [candidateId],
      [
        ...allEvents
          .filter((event) => event.actorType === ApplicationActorType.HR)
          .map((event) => event.actorId),
        ...allSkips.map((skip) => skip.createdBy).filter((by): by is string => !!by),
      ],
    );
    const nameOf = (event: JobApplicationEventEntity): string =>
      event.actorType === ApplicationActorType.SYSTEM ? '' : names.get(event.actorId) ?? '—';
    const records = applications.flatMap((application) => {
      const job = jobs.get(application.jobOpeningId);
      return job
        ? [
            this.toView(
              application,
              job,
              tests.get(application.id) ?? [],
              interviews.get(application.id) ?? [],
              offers.get(application.id) ?? null,
              events.get(application.id) ?? [],
              skips.get(application.id) ?? [],
              nameOf,
              (skip) => (skip.createdBy && names.get(skip.createdBy)) || '—',
            ),
          ]
        : [];
    });
    return { records, summary: this.summarise(applications) };
  }

  /**
   * Needs a complete profile and an open job. One application per job: applying again is only
   * possible after a withdrawal, and reuses that row.
   */
  async apply(candidateId: string, jobOpeningId: string) {
    const profile = await this.profileService.getProfile(candidateId);
    if (!profile.completion.isComplete) {
      throw new BadRequestException(JOB_APPLICATION_ERRORS.PROFILE_INCOMPLETE);
    }
    if (!(await this.jobOpeningService.isAcceptingApplications(jobOpeningId))) {
      throw new BadRequestException(JOB_APPLICATION_ERRORS.JOB_NOT_OPEN);
    }
    const existing = await this.repository.findForJob(candidateId, jobOpeningId);
    if (existing && existing.status !== JobApplicationStatus.WITHDRAWN) {
      throw new ConflictException(JOB_APPLICATION_ERRORS.ALREADY_APPLIED);
    }

    const snapshot: Omit<typeof profile, 'completion'> & { completion?: unknown } = { ...profile };
    delete snapshot.completion;
    const now = new Date();
    const application = existing ?? this.repository.create({ candidateId, jobOpeningId });
    Object.assign(application, {
      status: JobApplicationStatus.APPLIED,
      appliedAt: now,
      statusChangedAt: now,
      withdrawnAt: null,
      profileSnapshot: snapshot,
    });

    try {
      const saved = await this.dataSource.transaction(async (em) => {
        const row = await this.repository.save(application, em);
        await this.repository.addEvent(
          {
            applicationId: row.id,
            fromStatus: existing?.status ?? null,
            toStatus: JobApplicationStatus.APPLIED,
            note: null,
            actorType: ApplicationActorType.CANDIDATE,
            actorId: candidateId,
          },
          em,
        );
        return row;
      });
      return { message: JOB_APPLICATION_RESPONSES.APPLIED, id: saved.id };
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(JOB_APPLICATION_ERRORS.ALREADY_APPLIED);
      }
      throw error;
    }
  }

  async withdraw(candidateId: string, id: string) {
    const application = await this.repository.findOwn(candidateId, id);
    if (!application) throw new NotFoundException(JOB_APPLICATION_ERRORS.NOT_FOUND);
    if (!WITHDRAWABLE_STATUSES.includes(application.status)) {
      throw new BadRequestException(JOB_APPLICATION_ERRORS.CANNOT_WITHDRAW);
    }
    const now = new Date();
    await this.dataSource.transaction(async (em) => {
      await this.repository.update(
        id,
        { status: JobApplicationStatus.WITHDRAWN, statusChangedAt: now, withdrawnAt: now },
        em,
      );
      await this.repository.addEvent(
        {
          applicationId: id,
          fromStatus: application.status,
          toStatus: JobApplicationStatus.WITHDRAWN,
          note: null,
          actorType: ApplicationActorType.CANDIDATE,
          actorId: candidateId,
        },
        em,
      );
      await this.testService.cancelOpenForApplication(id, em);
      await this.interviewService.cancelOpenForApplication(id, em);
    });
    return { message: JOB_APPLICATION_RESPONSES.WITHDRAWN };
  }

  private toView(
    application: JobApplicationEntity,
    job: JobOpeningSummary,
    tests: CandidateTestSummary[],
    interviews: CandidateInterviewView[],
    offer: CandidateApplicationView['offer'],
    events: JobApplicationEventEntity[],
    skips: JobApplicationSkipEntity[],
    nameOf: (event: JobApplicationEventEntity) => string,
    skipByName: (skip: JobApplicationSkipEntity) => string,
  ): CandidateApplicationView {
    const test = tests.find((t) => t.status !== ApplicationTestStatus.CANCELLED) ?? null;
    // Skipping interviews from Shortlisted also writes a status change with the same reason;
    // the skip already shows it, so that note is left out of HR's messages.
    const isSkipNote = (event: JobApplicationEventEntity): boolean =>
      skips.some(
        (skip) =>
          skip.reason === event.note &&
          Math.abs(skip.createdAt.getTime() - event.createdAt.getTime()) < SKIP_NOTE_WINDOW_MS,
      );
    const hrMessages = events
      .filter(
        (event) =>
          event.actorType === ApplicationActorType.HR && !!event.note && !isSkipNote(event),
      )
      .reverse()
      .map((event) => ({
        fromStatus: event.fromStatus,
        status: event.toStatus,
        note: event.note ?? '',
        byName: nameOf(event),
        at: event.createdAt,
      }));
    return {
      id: application.id,
      status: application.status,
      appliedAt: application.appliedAt,
      statusChangedAt: application.statusChangedAt,
      withdrawnAt: application.withdrawnAt,
      canWithdraw: WITHDRAWABLE_STATUSES.includes(application.status),
      job,
      test,
      tests,
      interviews,
      hrMessages,
      offer,
      timeline: events.map((event) => ({
        fromStatus: event.fromStatus,
        status: event.toStatus,
        actorType: event.actorType,
        byName: nameOf(event),
        at: event.createdAt,
      })),
      skips: skips.map((skip) => ({
        stage: skip.stage,
        isActive: this.isSkipActive(skip, skips, test, interviews),
        reason: skip.reason,
        byName: skipByName(skip),
        at: skip.createdAt,
      })),
    };
  }

  /** Same rule as the API: the newest skip of its stage, after the latest test sent or round made. */
  private isSkipActive(
    skip: JobApplicationSkipEntity,
    skips: JobApplicationSkipEntity[],
    test: CandidateTestSummary | null,
    interviews: CandidateInterviewView[],
  ): boolean {
    const newest = skips.filter((other) => other.stage === skip.stage).at(-1);
    if (newest !== skip) return false;
    const after = (at: Date | undefined): boolean =>
      !at || skip.createdAt.getTime() > new Date(at).getTime();
    if (skip.stage === ApplicationSkipStage.TEST) return after(test?.sentAt);
    const round = interviews.filter((r) => r.status !== InterviewStatus.CANCELLED).at(-1);
    return after(round?.createdAt);
  }

  private summarise(applications: JobApplicationEntity[]): CandidateApplicationSummary {
    const count = (statuses: readonly JobApplicationStatus[]): number =>
      applications.filter((application) => statuses.includes(application.status)).length;
    return {
      applied: applications.filter(
        (application) => application.status !== JobApplicationStatus.WITHDRAWN,
      ).length,
      inReview: count(IN_REVIEW_STATUSES),
      interviews: count([JobApplicationStatus.INTERVIEW]),
      offers: count([JobApplicationStatus.OFFERED, JobApplicationStatus.HIRED]),
      active: count(ACTIVE_STATUSES),
    };
  }

  private isUniqueViolation(error: unknown): boolean {
    const { code, driverError } = (error ?? {}) as {
      code?: string;
      driverError?: { code?: string };
    };
    return code === POSTGRES_UNIQUE_VIOLATION || driverError?.code === POSTGRES_UNIQUE_VIOLATION;
  }
}
