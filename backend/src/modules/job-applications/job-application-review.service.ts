import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FilesService } from '../common/file-upload/files.service';
import { ApplicationTestService } from '../mcq/application-test.service';
import { ApplicationInterviewService } from '../interviews/application-interview.service';
import { ApplicationOfferService } from '../offers/application-offer.service';
import { CandidateDocumentEntity } from '../candidates/entities/candidate-document.entity';
import { JobOpeningService } from '../job-openings/job-opening.service';
import { JobApplicationRepository } from './job-application.repository';
import { JobApplicationEntity } from './entities/job-application.entity';
import { GetJobApplicationsDto } from './dto/get-job-applications.dto';
import { UpdateJobApplicationStatusDto } from './dto/update-job-application-status.dto';
import { ReopenJobApplicationDto } from './dto/reopen-job-application.dto';
import {
  ApplicationActorType,
  ApplicationHistoryKind,
  HR_STATUS_TRANSITIONS,
  JobApplicationStatus,
  JOB_APPLICATION_ERRORS,
  JOB_APPLICATION_HR_ERRORS,
  JOB_APPLICATION_HR_RESPONSES,
  REOPEN_FALLBACK,
  REOPENABLE_TARGET_STATUSES,
} from './constants/job-application.constants';
import {
  HrApplicationDetail,
  HrApplicationEventView,
  HrApplicationJobOption,
  HrApplicationList,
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
  ) {}

  async list(query: GetJobApplicationsDto): Promise<HrApplicationList> {
    return await this.repository.findForHr(query);
  }

  async jobOptions(): Promise<HrApplicationJobOption[]> {
    return await this.repository.findJobOptions();
  }

  async getDetail(id: string): Promise<HrApplicationDetail> {
    const application = await this.findOrFail(id);
    const [jobs, [candidate], events, testEvents, interviewEvents, offerEvents] = await Promise.all(
      [
        this.jobOpeningService.findSummaries([application.jobOpeningId]),
        this.repository.findCandidates([application.candidateId]),
        this.repository.findEvents(id),
        this.testService.historyFor(id),
        this.interviewService.historyFor(id),
        this.offerService.historyFor(id),
      ],
    );
    const job = jobs.get(application.jobOpeningId);
    if (!candidate || !job) throw new NotFoundException(JOB_APPLICATION_ERRORS.NOT_FOUND);

    const names = await this.repository.findActorNames(
      events.filter((e) => e.actorType === ApplicationActorType.CANDIDATE).map((e) => e.actorId),
      events.filter((e) => e.actorType === ApplicationActorType.HR).map((e) => e.actorId),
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
      // Status changes, test steps and interview steps together, newest first.
      history: [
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
