import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FilesService } from '../common/file-upload/files.service';
import { ApplicationTestService } from '../mcq/application-test.service';
import { ApplicationInterviewService } from '../interviews/application-interview.service';
import { ApplicationOfferService } from '../offers/application-offer.service';
import { ApplicationJoiningService } from '../joinings/application-joining.service';
import { cancelJoiningLetter } from '../joinings/joining.rules';
import { JOINING_HISTORY_KIND } from '../joinings/constants/joining.constants';
import { CandidateDocumentEntity } from '../candidates/entities/candidate-document.entity';
import { JobOpeningService } from '../job-openings/job-opening.service';
import { JobApplicationRepository } from './job-application.repository';
import { JobApplicationEntity } from './entities/job-application.entity';
import { GetJobApplicationsDto } from './dto/get-job-applications.dto';
import { UpdateJobApplicationStatusDto } from './dto/update-job-application-status.dto';
import { ReopenJobApplicationDto } from './dto/reopen-job-application.dto';
import { SkipJobApplicationStageDto } from './dto/skip-job-application-stage.dto';
import { JobApplicationSkipEntity } from './entities/job-application-skip.entity';
import {
  ApplicationActorType,
  ApplicationHistoryKind,
  ApplicationSkipStage,
  HR_STATUS_TRANSITIONS,
  JobApplicationStatus,
  JOB_APPLICATION_ERRORS,
  JOB_APPLICATION_HR_ERRORS,
  JOB_APPLICATION_HR_RESPONSES,
  REOPEN_FALLBACK,
  REOPENABLE_TARGET_STATUSES,
  SKIPPABLE_INTERVIEW_STATUSES,
} from './constants/job-application.constants';
import {
  HrApplicationDetail,
  HrApplicationEventView,
  HrApplicationJobOption,
  HrApplicationList,
  HrApplicationSkipView,
} from './job-application.types';

/** HR's side of applications: list, read, and move them along the pipeline. */
@Injectable()
export class JobApplicationReviewService {
  constructor(
    private readonly repository: JobApplicationRepository,
    private readonly jobOpeningService: JobOpeningService,
    private readonly filesService: FilesService,
    private readonly dataSource: DataSource,
    private readonly testService: ApplicationTestService,
    private readonly interviewService: ApplicationInterviewService,
    private readonly offerService: ApplicationOfferService,
    private readonly joiningService: ApplicationJoiningService,
  ) {}

  async list(query: GetJobApplicationsDto): Promise<HrApplicationList> {
    return await this.repository.findForHr(query);
  }

  async jobOptions(): Promise<HrApplicationJobOption[]> {
    return await this.repository.findJobOptions();
  }

  async getDetail(id: string): Promise<HrApplicationDetail> {
    const application = await this.findOrFail(id);
    const [
      jobs,
      [candidate],
      events,
      testEvents,
      interviewEvents,
      offerEvents,
      joiningEvents,
      skips,
    ] = await Promise.all([
      this.jobOpeningService.findSummaries([application.jobOpeningId]),
      this.repository.findCandidates([application.candidateId]),
      this.repository.findEvents(id),
      this.testService.historyFor(id),
      this.interviewService.historyFor(id),
      this.offerService.historyFor(id),
      this.joiningService.historyFor(id),
      this.dataSource.getRepository(JobApplicationSkipEntity).find({
        where: { applicationId: id },
        order: { createdAt: 'DESC' },
      }),
    ]);
    const job = jobs.get(application.jobOpeningId);
    if (!candidate || !job) throw new NotFoundException(JOB_APPLICATION_ERRORS.NOT_FOUND);

    const names = await this.repository.findActorNames(
      events.filter((e) => e.actorType === ApplicationActorType.CANDIDATE).map((e) => e.actorId),
      [
        ...events.filter((e) => e.actorType === ApplicationActorType.HR).map((e) => e.actorId),
        ...skips.map((skip) => skip.createdBy).filter((by): by is string => !!by),
      ],
    );
    const skipViews = skips.map(
      (skip): HrApplicationSkipView => ({
        id: skip.id,
        stage: skip.stage,
        reason: skip.reason,
        byName: (skip.createdBy && names.get(skip.createdBy)) || '—',
        at: skip.createdAt,
      }),
    );
    return {
      id: application.id,
      status: application.status,
      appliedAt: application.appliedAt,
      statusChangedAt: application.statusChangedAt,
      withdrawnAt: application.withdrawnAt,
      candidate,
      job,
      profile: application.profileSnapshot,
      allowedMoves: [...(HR_STATUS_TRANSITIONS[application.status] ?? [])],
      skips: skipViews,
      // Status changes, test steps and interview steps together, newest first.
      history: [
        ...skipViews.map(
          (skip): HrApplicationEventView => ({
            id: skip.id,
            kind:
              skip.stage === ApplicationSkipStage.TEST
                ? ApplicationHistoryKind.TEST_SKIPPED
                : ApplicationHistoryKind.INTERVIEW_SKIPPED,
            fromStatus: null,
            toStatus: null,
            note: skip.reason,
            actorType: ApplicationActorType.HR,
            actorName: skip.byName,
            createdAt: skip.at,
            test: null,
            interview: null,
            resultChange: null,
            offer: null,
            joining: null,
          }),
        ),
        ...events.map(
          (event): HrApplicationEventView => ({
            id: event.id,
            kind: ApplicationHistoryKind.STATUS,
            fromStatus: event.fromStatus,
            toStatus: event.toStatus,
            note: event.note,
            actorType: event.actorType,
            actorName: names.get(event.actorId) ?? '—',
            createdAt: event.createdAt,
            test: null,
            interview: null,
            resultChange: null,
            offer: null,
            joining: null,
          }),
        ),
        ...offerEvents.map(
          (event): HrApplicationEventView => ({
            id: event.id,
            kind: event.kind as ApplicationHistoryKind,
            fromStatus: null,
            toStatus: null,
            note: event.note,
            actorType: event.actorType,
            actorName: event.actorName ?? `${candidate.firstName} ${candidate.lastName}`.trim(),
            createdAt: event.at,
            test: null,
            interview: null,
            resultChange: null,
            offer: event.offer,
            joining: null,
          }),
        ),
        ...joiningEvents.map(
          (event): HrApplicationEventView => ({
            id: event.id,
            kind: JOINING_HISTORY_KIND[event.kind],
            fromStatus: null,
            toStatus: null,
            note: event.note,
            actorType: event.actorType,
            actorName: event.actorName ?? `${candidate.firstName} ${candidate.lastName}`.trim(),
            createdAt: event.at,
            test: null,
            interview: null,
            resultChange: null,
            offer: null,
            joining: event.joining,
          }),
        ),
        ...interviewEvents.map(
          (event): HrApplicationEventView => ({
            id: event.id,
            kind: event.kind,
            fromStatus: null,
            toStatus: null,
            note: event.note,
            actorType: event.actorType,
            actorName: event.actorName ?? '—',
            createdAt: event.at,
            test: null,
            interview: event.interview,
            resultChange: event.resultChange,
            offer: null,
            joining: null,
          }),
        ),
        ...testEvents.map(
          (event): HrApplicationEventView => ({
            id: event.id,
            kind: event.kind,
            fromStatus: null,
            toStatus: null,
            note: event.note,
            actorType: event.actorType,
            actorName: event.actorName ?? `${candidate.firstName} ${candidate.lastName}`.trim(),
            createdAt: event.at,
            test: event.test,
            interview: null,
            resultChange: event.resultChange,
            offer: null,
            joining: null,
          }),
        ),
      ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    };
  }

  async updateStatus(id: string, dto: UpdateJobApplicationStatusDto, userId: string) {
    const application = await this.findOrFail(id);
    const allowed = HR_STATUS_TRANSITIONS[application.status] ?? [];
    if (!allowed.includes(dto.status)) {
      throw new BadRequestException(
        JOB_APPLICATION_HR_ERRORS.INVALID_MOVE(application.status, dto.status),
      );
    }
    const note = dto.note?.trim() || null;
    if (dto.status === JobApplicationStatus.REJECTED && !note) {
      throw new BadRequestException(JOB_APPLICATION_HR_ERRORS.NOTE_REQUIRED);
    }

    await this.dataSource.transaction(async (em) => {
      await this.repository.update(
        id,
        { status: dto.status, statusChangedAt: new Date(), updatedBy: userId },
        em,
      );
      await this.repository.addEvent(
        {
          applicationId: id,
          fromStatus: application.status,
          toStatus: dto.status,
          note,
          actorType: ApplicationActorType.HR,
          actorId: userId,
          createdBy: userId,
        },
        em,
      );
      // A test belongs to the shortlist stage; moving on or back stops one not yet submitted.
      if (dto.status !== JobApplicationStatus.SHORTLISTED) {
        await this.testService.cancelOpenForApplication(id, em);
      }
      // A rejected application has no rounds still to be held.
      if (dto.status === JobApplicationStatus.REJECTED) {
        await this.interviewService.cancelOpenForApplication(id, em);
        await this.offerService.cancelOpenForApplication(id, em);
        await cancelJoiningLetter(em, id, userId, note);
      }
    });
    return { message: JOB_APPLICATION_HR_RESPONSES.STATUS_UPDATED };
  }

  /**
   * Undo a rejection made by mistake: back to the status it was rejected from, with the reason
   * in the history. Tests and rounds cancelled by the rejection stay cancelled; HR sends new ones.
   */
  async reopen(id: string, dto: ReopenJobApplicationDto, userId: string) {
    const application = await this.findOrFail(id);
    if (application.status !== JobApplicationStatus.REJECTED) {
      throw new BadRequestException(JOB_APPLICATION_HR_ERRORS.CANNOT_REOPEN);
    }
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException(JOB_APPLICATION_HR_ERRORS.REASON_REQUIRED);
    const events = await this.repository.findEvents(id);
    // Newest first: the latest rejection tells where it stood.
    const rejectedFrom = events.find(
      (event) => event.toStatus === JobApplicationStatus.REJECTED,
    )?.fromStatus;
    const target =
      rejectedFrom && REOPENABLE_TARGET_STATUSES.includes(rejectedFrom)
        ? rejectedFrom
        : (rejectedFrom && REOPEN_FALLBACK[rejectedFrom]) ?? JobApplicationStatus.IN_REVIEW;

    await this.dataSource.transaction(async (em) => {
      await this.repository.update(
        id,
        { status: target, statusChangedAt: new Date(), updatedBy: userId },
        em,
      );
      await this.repository.addEvent(
        {
          applicationId: id,
          fromStatus: JobApplicationStatus.REJECTED,
          toStatus: target,
          note: reason,
          actorType: ApplicationActorType.HR,
          actorId: userId,
          createdBy: userId,
        },
        em,
      );
    });
    return { message: JOB_APPLICATION_HR_RESPONSES.REOPENED, status: target };
  }

  /**
   * Skip the MCQ test (while shortlisted) or the interviews (shortlisted or in interview). The
   * reason stays in the history; a test or round can still be sent later. Skipping interviews
   * from Shortlisted moves the application to Interview, so the offer can go out.
   */
  async skip(id: string, dto: SkipJobApplicationStageDto, userId: string) {
    const application = await this.findOrFail(id);
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException(JOB_APPLICATION_HR_ERRORS.REASON_REQUIRED);
    const errors = JOB_APPLICATION_HR_ERRORS;
    const isTest = dto.stage === ApplicationSkipStage.TEST;
    if (await this.testService.hasOpenTest(id)) throw new BadRequestException(errors.TEST_OPEN);
    if (isTest) {
      if (application.status !== JobApplicationStatus.SHORTLISTED) {
        throw new BadRequestException(errors.CANNOT_SKIP_TEST);
      }
      if (await this.testService.hasPassedTest(id)) {
        throw new BadRequestException(errors.TEST_PASSED);
      }
      if (await this.testService.isTestSkipped(id)) {
        throw new BadRequestException(errors.ALREADY_SKIPPED);
      }
    } else {
      if (!SKIPPABLE_INTERVIEW_STATUSES.includes(application.status)) {
        throw new BadRequestException(errors.CANNOT_SKIP_INTERVIEW);
      }
      if (await this.testService.isLatestTestFailed(id)) {
        throw new BadRequestException(errors.TEST_FAILED);
      }
      // MCQ first: interviews can be skipped only after the test is passed or skipped.
      if (
        application.status === JobApplicationStatus.SHORTLISTED &&
        !(await this.testService.isTestCleared(id))
      ) {
        throw new BadRequestException(errors.TEST_FIRST);
      }
      if (await this.interviewService.hasOpenRound(id)) {
        throw new BadRequestException(errors.ROUND_OPEN);
      }
      if (await this.interviewService.isInterviewSkipped(id)) {
        throw new BadRequestException(errors.ALREADY_SKIPPED);
      }
    }

    await this.dataSource.transaction(async (em) => {
      const skips = em.getRepository(JobApplicationSkipEntity);
      await skips.save(
        skips.create({ applicationId: id, stage: dto.stage, reason, createdBy: userId }),
      );
      if (!isTest && application.status === JobApplicationStatus.SHORTLISTED) {
        await this.repository.update(
          id,
          {
            status: JobApplicationStatus.INTERVIEW,
            statusChangedAt: new Date(),
            updatedBy: userId,
          },
          em,
        );
        await this.repository.addEvent(
          {
            applicationId: id,
            fromStatus: application.status,
            toStatus: JobApplicationStatus.INTERVIEW,
            note: reason,
            actorType: ApplicationActorType.HR,
            actorId: userId,
            createdBy: userId,
          },
          em,
        );
      }
    });
    return {
      message: isTest
        ? JOB_APPLICATION_HR_RESPONSES.TEST_SKIPPED
        : JOB_APPLICATION_HR_RESPONSES.INTERVIEW_SKIPPED,
    };
  }

  /** A short-lived link to a file sent with the application, even if the candidate later replaced it. */
  async getDocumentUrl(id: string, documentId: string): Promise<{ url: string }> {
    const application = await this.findOrFail(id);
    const isInApplication = (application.profileSnapshot.documents ?? []).some(
      (document) => document.id === documentId,
    );
    const document = isInApplication
      ? await this.dataSource.getRepository(CandidateDocumentEntity).findOne({
          where: { id: documentId, candidateId: application.candidateId },
          withDeleted: true,
        })
      : null;
    if (!document) throw new NotFoundException(JOB_APPLICATION_HR_ERRORS.DOCUMENT_NOT_FOUND);
    const { url } = await this.filesService.getDownloadFileUrl(document.fileKey);
    return { url };
  }

  private async findOrFail(id: string): Promise<JobApplicationEntity> {
    const application = await this.repository.findById(id);
    if (!application) throw new NotFoundException(JOB_APPLICATION_ERRORS.NOT_FOUND);
    return application;
  }
}
