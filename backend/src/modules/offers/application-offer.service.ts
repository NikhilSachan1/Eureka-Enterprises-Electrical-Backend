import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isReadyForOffer } from '../job-applications/job-application-skip.rules';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { DateTimeService } from 'src/utils/datetime/datetime.service';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { JobApplicationEntity } from '../job-applications/entities/job-application.entity';
import { JobApplicationEventEntity } from '../job-applications/entities/job-application-event.entity';
import {
  ApplicationActorType,
  ApplicationHistoryKind,
  JobApplicationStatus,
} from '../job-applications/constants/job-application.constants';
import { CandidateEntity } from '../candidates/entities/candidate.entity';
import { JobOpeningEntity } from '../job-openings/entities/job-opening.entity';
import { ApplicationTestService } from '../mcq/application-test.service';
import { SalaryStructureService } from '../salary-structures/salary-structure.service';
import { JobOpeningService } from '../job-openings/job-opening.service';
import { ApplicationOfferEntity } from './entities/application-offer.entity';
import { liveJoinings, reissueJoiningLetter } from '../joinings/joining.rules';
import { CandidateOfferSummary } from '../job-applications/job-application.types';
import { AmendOfferDto, CounterOfferDto, OfferReasonDto, SendOfferDto } from './dto';
import { AcceptLetterDto } from '../joinings/dto';
import { JoiningLetterService } from '../joinings/joining-letter.service';
import { JOINING_ERRORS, LetterKind } from '../joinings/constants/joining.constants';
import { CompanyPolicyService } from '../company-policies/company-policy.service';
import { CandidateProfileEntity } from '../candidates/entities/candidate-profile.entity';
import {
  OFFER_AMEND_FIELD_KEYS,
  OFFER_ERRORS,
  OFFER_LIMITS,
  OFFER_RESPONSES,
  OFFERABLE_APPLICATION_STATUS,
  OfferAmendField,
  OfferEventKind,
  OfferStatus,
  OPEN_OFFER_STATUSES,
  POSTGRES_UNIQUE_VIOLATION,
} from './constants/offer.constants';
import {
  CandidateOfferView,
  HrOfferView,
  OfferEventEntry,
  OfferEventView,
  OfferHistoryEvent,
  OfferLetterLink,
  OfferTermChange,
  OfferTerms,
} from './offer.types';

const DAY_MS = 86_400_000;
const MONTHS_PER_YEAR = 12;

/** History kind of each offer step; a later SENT is a revision. */
const HISTORY_KIND: Record<OfferEventKind, ApplicationHistoryKind> = {
  [OfferEventKind.SENT]: ApplicationHistoryKind.OFFER_SENT,
  [OfferEventKind.COUNTERED]: ApplicationHistoryKind.OFFER_COUNTERED,
  [OfferEventKind.KEPT]: ApplicationHistoryKind.OFFER_KEPT,
  [OfferEventKind.ACCEPTED]: ApplicationHistoryKind.OFFER_ACCEPTED,
  [OfferEventKind.DECLINED]: ApplicationHistoryKind.OFFER_DECLINED,
  [OfferEventKind.WITHDRAWN]: ApplicationHistoryKind.OFFER_WITHDRAWN,
  [OfferEventKind.AMENDED]: ApplicationHistoryKind.OFFER_AMENDED,
};

/** The terms HR can change after acceptance, by column. */
type AmendableTerms = Pick<
  ApplicationOfferEntity,
  (typeof OFFER_AMEND_FIELD_KEYS)[OfferAmendField]
>;

/** The terms of a version, without the answer columns. */
type OfferValues = Omit<
  ApplicationOfferEntity,
  | keyof BaseEntity
  | 'applicationId'
  | 'candidateId'
  | 'version'
  | 'status'
  | 'counter'
  | 'events'
  | 'letterKey'
>;

/**
 * Job offers. HR sends, revises, keeps (after a counter) or withdraws an offer; the candidate
 * accepts, declines or counters it. Every version is kept.
 */
@Injectable()
export class ApplicationOfferService {
  constructor(
    @InjectRepository(ApplicationOfferEntity)
    private readonly repository: Repository<ApplicationOfferEntity>,
    private readonly dataSource: DataSource,
    private readonly testService: ApplicationTestService,
    private readonly salaryService: SalaryStructureService,
    private readonly dateTimeService: DateTimeService,
    private readonly jobOpeningService: JobOpeningService,
    private readonly letterService: JoiningLetterService,
    private readonly companyPolicyService: CompanyPolicyService,
  ) {}

  // ==================== HR ====================

  /** Every version, newest first. */
  async listForApplication(applicationId: string): Promise<HrOfferView[]> {
    const application = await this.findApplication(applicationId);
    const offers = await this.repository.find({
      where: { applicationId },
      order: { version: 'DESC' },
    });
    const [names, labels] = await Promise.all([
      this.actorNames(offers, application.candidateId),
      this.jobOpeningService.getDesignationLabels(),
    ]);
    const isOpenApplication = application.status === JobApplicationStatus.OFFERED;
    return offers.map((offer) => {
      const isOpen = isOpenApplication && OPEN_OFFER_STATUSES.includes(offer.status);
      return {
        ...this.toTerms(offer, names, labels),
        events: this.toEvents(offer, names),
        canRevise: isOpen,
        canWithdraw: isOpen,
        canKeep: isOpen && offer.status === OfferStatus.COUNTERED,
        canAmend: isOpenApplication && offer.status === OfferStatus.ACCEPTED,
      };
    });
  }

  /** The first offer moves the application from Interview to Offered. */
  async send(applicationId: string, dto: SendOfferDto, userId: string) {
    const application = await this.findApplication(applicationId);
    if (
      application.status !== OFFERABLE_APPLICATION_STATUS ||
      !(await isReadyForOffer(this.dataSource, applicationId))
    ) {
      throw new BadRequestException(OFFER_ERRORS.NOT_READY);
    }
    const offers = await this.repository.find({ where: { applicationId } });
    if (offers.some((offer) => OPEN_OFFER_STATUSES.includes(offer.status))) {
      throw new ConflictException(OFFER_ERRORS.ALREADY_OPEN);
    }
    if (offers.some((offer) => offer.status === OfferStatus.ACCEPTED)) {
      throw new ConflictException(OFFER_ERRORS.ALREADY_ACCEPTED);
    }
    const values = await this.toValues(dto);
    const version = offers.reduce((max, offer) => Math.max(max, offer.version), 0) + 1;

    try {
      await this.dataSource.transaction(async (em) => {
        await this.saveVersion(em, application, version, values, userId, null);
        await this.moveApplication(
          em,
          application,
          JobApplicationStatus.OFFERED,
          ApplicationActorType.HR,
          userId,
          null,
        );
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) throw new ConflictException(OFFER_ERRORS.ALREADY_OPEN);
      throw error;
    }
    return { message: OFFER_RESPONSES.SENT };
  }

  /** A new version replaces the open one (also after a counter, or once it expired). */
  async revise(applicationId: string, offerId: string, dto: SendOfferDto, userId: string) {
    const application = await this.findApplication(applicationId);
    const offer = await this.findOpenOffer(applicationId, offerId, application);
    const values = await this.toValues(dto);
    const note = dto.note?.trim() || null;
    await this.dataSource.transaction(async (em) => {
      await em
        .getRepository(ApplicationOfferEntity)
        .update(
          { id: offer.id, status: offer.status },
          { status: OfferStatus.REVISED, updatedBy: userId },
        );
      await this.saveVersion(em, application, offer.version + 1, values, userId, note);
    });
    return { message: OFFER_RESPONSES.REVISED };
  }

  /** Takes the offer back; the application returns to Interview so HR can decide again. */
  async withdraw(applicationId: string, offerId: string, dto: OfferReasonDto, userId: string) {
    const application = await this.findApplication(applicationId);
    const offer = await this.findOpenOffer(applicationId, offerId, application);
    const reason = this.requireText(dto.reason, OFFER_ERRORS.REASON_REQUIRED);
    await this.dataSource.transaction(async (em) => {
      await this.updateWithEvent(em, offer, OfferStatus.WITHDRAWN, {
        kind: OfferEventKind.WITHDRAWN,
        actorType: ApplicationActorType.HR,
        by: userId,
        note: reason,
      });
      await this.moveApplication(
        em,
        application,
        JobApplicationStatus.INTERVIEW,
        ApplicationActorType.HR,
        userId,
        reason,
      );
    });
    return { message: OFFER_RESPONSES.WITHDRAWN };
  }

  /** Answers a counter without changing the terms: the offer is open again. */
  async keep(applicationId: string, offerId: string, dto: OfferReasonDto, userId: string) {
    const application = await this.findApplication(applicationId);
    const offer = await this.findOpenOffer(applicationId, offerId, application);
    if (offer.status !== OfferStatus.COUNTERED) {
      throw new BadRequestException(OFFER_ERRORS.NOT_COUNTERED);
    }
    const reason = this.requireText(dto.reason, OFFER_ERRORS.REASON_REQUIRED);
    await this.dataSource.transaction(async (em) => {
      await this.updateWithEvent(em, offer, OfferStatus.SENT, {
        kind: OfferEventKind.KEPT,
        actorType: ApplicationActorType.HR,
        by: userId,
        note: reason,
      });
    });
    return { message: OFFER_RESPONSES.KEPT };
  }

  /**
   * After acceptance and before joining: change the joining date, designation, place, probation
   * or notice. The offer keeps its version; each change is recorded with before and after, who
   * and why, and the candidate sees it.
   */
  async amend(applicationId: string, offerId: string, dto: AmendOfferDto, userId: string) {
    const application = await this.findApplication(applicationId);
    const offer = await this.repository.findOne({ where: { id: offerId, applicationId } });
    if (!offer) throw new NotFoundException(OFFER_ERRORS.OFFER_NOT_FOUND);
    if (
      offer.status !== OfferStatus.ACCEPTED ||
      application.status !== JobApplicationStatus.OFFERED
    ) {
      throw new BadRequestException(OFFER_ERRORS.NOT_AMENDABLE);
    }
    const reason = this.requireText(dto.reason, OFFER_ERRORS.REASON_REQUIRED);
    const joiningDate = this.dateTimeService.toDateString(dto.joiningDate);
    if (joiningDate < this.today()) throw new BadRequestException(OFFER_ERRORS.JOINING_IN_PAST);
    if (dto.isProbation && !dto.probationMonths) {
      throw new BadRequestException(OFFER_ERRORS.PROBATION_MONTHS);
    }
    const designation = dto.designation.trim();
    const labels = await this.jobOpeningService.getDesignationLabels();
    if (labels.size && !labels.has(designation)) {
      throw new BadRequestException(OFFER_ERRORS.INVALID_DESIGNATION);
    }

    const next: AmendableTerms = {
      designation,
      workLocation: dto.workLocation?.trim() || null,
      joiningDate,
      isProbation: dto.isProbation,
      probationMonths: dto.isProbation ? dto.probationMonths ?? null : null,
      probationNoticeDays: dto.isProbation ? dto.probationNoticeDays ?? null : null,
      noticePeriodDays: dto.noticePeriodDays,
    };
    const current: AmendableTerms = {
      designation: offer.designation,
      workLocation: offer.workLocation,
      joiningDate: this.toDay(offer.joiningDate),
      isProbation: offer.isProbation,
      probationMonths: offer.probationMonths,
      probationNoticeDays: offer.probationNoticeDays,
      noticePeriodDays: offer.noticePeriodDays,
    };
    const shown = (field: OfferAmendField, value: OfferTermChange['from']) =>
      field === OfferAmendField.DESIGNATION && typeof value === 'string'
        ? labels.get(value) ?? value
        : value;
    const changes: OfferTermChange[] = Object.values(OfferAmendField)
      .filter(
        (field) => current[OFFER_AMEND_FIELD_KEYS[field]] !== next[OFFER_AMEND_FIELD_KEYS[field]],
      )
      .map((field) => ({
        field,
        from: shown(field, current[OFFER_AMEND_FIELD_KEYS[field]]),
        to: shown(field, next[OFFER_AMEND_FIELD_KEYS[field]]),
      }));
    if (!changes.length) throw new BadRequestException(OFFER_ERRORS.NO_CHANGES);

    await this.dataSource.transaction(async (em) => {
      await this.updateWithEvent(
        em,
        offer,
        OfferStatus.ACCEPTED,
        {
          kind: OfferEventKind.AMENDED,
          actorType: ApplicationActorType.HR,
          by: userId,
          note: reason,
          changes,
        },
        next,
      );
      // A joining letter already sent shows the old terms: a new issue goes to the candidate.
      await reissueJoiningLetter(em, applicationId, userId, reason);
    });
    return { message: OFFER_RESPONSES.AMENDED };
  }

  /** The offer letter PDF of one version. */
  async letterForHr(applicationId: string, offerId: string): Promise<OfferLetterLink> {
    const offer = await this.repository.findOne({ where: { id: offerId, applicationId } });
    if (!offer) throw new NotFoundException(OFFER_ERRORS.OFFER_NOT_FOUND);
    return await this.letterService.link(await this.ensureLetter(offer));
  }

  // ==================== Candidate ====================

  async letterForCandidate(candidateId: string, offerId: string): Promise<OfferLetterLink> {
    const offer = await this.findCandidateOffer(candidateId, offerId);
    return await this.letterService.link(await this.ensureLetter(offer));
  }

  async getForCandidate(candidateId: string, offerId: string): Promise<CandidateOfferView> {
    const offer = await this.findCandidateOffer(candidateId, offerId);
    const application = await this.findApplication(offer.applicationId);
    const job = await this.dataSource
      .getRepository(JobOpeningEntity)
      .findOne({ where: { id: application.jobOpeningId }, withDeleted: true });
    const [names, labels] = await Promise.all([
      this.actorNames([offer], candidateId),
      this.jobOpeningService.getDesignationLabels(),
    ]);
    return {
      ...this.toTerms(offer, names, labels),
      jobTitle: job?.title ?? '',
      events: this.toEvents(offer, names),
      canRespond: this.canRespond(offer, application),
    };
  }

  /**
   * The candidate accepts the offer letter and confirms they read the company policies. The
   * letter is stamped with their name and the time, and that copy is kept.
   */
  async accept(candidateId: string, offerId: string, dto: AcceptLetterDto) {
    if (dto.policyAccepted !== true) throw new BadRequestException(JOINING_ERRORS.POLICY_REQUIRED);
    const offer = await this.findCandidateOffer(candidateId, offerId);
    const application = await this.findApplication(offer.applicationId);
    this.assertCanRespond(offer, application, [OfferStatus.SENT]);
    const letterKey = await this.buildLetter(offer, new Date());
    await this.dataSource.transaction(async (em) => {
      await this.updateWithEvent(
        em,
        offer,
        OfferStatus.ACCEPTED,
        {
          kind: OfferEventKind.ACCEPTED,
          actorType: ApplicationActorType.CANDIDATE,
          by: candidateId,
          note: null,
        },
        { letterKey },
      );
    });
    return { message: OFFER_RESPONSES.ACCEPTED };
  }

  /** Declining closes the application as withdrawn by the candidate. */
  async decline(candidateId: string, offerId: string, dto: OfferReasonDto) {
    const offer = await this.findCandidateOffer(candidateId, offerId);
    const application = await this.findApplication(offer.applicationId);
    if (
      application.status !== JobApplicationStatus.OFFERED ||
      !OPEN_OFFER_STATUSES.includes(offer.status)
    ) {
      throw new BadRequestException(OFFER_ERRORS.NOT_OPEN);
    }
    const reason = this.requireText(dto.reason, OFFER_ERRORS.REASON_REQUIRED);
    await this.dataSource.transaction(async (em) => {
      await this.updateWithEvent(em, offer, OfferStatus.DECLINED, {
        kind: OfferEventKind.DECLINED,
        actorType: ApplicationActorType.CANDIDATE,
        by: candidateId,
        note: reason,
      });
      await this.moveApplication(
        em,
        application,
        JobApplicationStatus.WITHDRAWN,
        ApplicationActorType.CANDIDATE,
        candidateId,
        reason,
      );
    });
    return { message: OFFER_RESPONSES.DECLINED };
  }

  /** Asks HR for changes: salary, joining date, notice period, or anything else in the message. */
  async counter(candidateId: string, offerId: string, dto: CounterOfferDto) {
    const offer = await this.findCandidateOffer(candidateId, offerId);
    const application = await this.findApplication(offer.applicationId);
    this.assertCanRespond(offer, application, [OfferStatus.SENT]);
    const message = this.requireText(dto.message, OFFER_ERRORS.MESSAGE_REQUIRED);
    const joiningDate = dto.joiningDate ? this.dateTimeService.toDateString(dto.joiningDate) : null;
    if (joiningDate && joiningDate < this.today()) {
      throw new BadRequestException(OFFER_ERRORS.JOINING_IN_PAST);
    }
    const at = new Date();
    await this.dataSource.transaction(async (em) => {
      await this.updateWithEvent(
        em,
        offer,
        OfferStatus.COUNTERED,
        {
          kind: OfferEventKind.COUNTERED,
          actorType: ApplicationActorType.CANDIDATE,
          by: candidateId,
          note: message,
        },
        {
          counter: {
            expectedGross: dto.expectedGross ?? null,
            joiningDate,
            noticePeriodDays: dto.noticePeriodDays ?? null,
            message,
            at,
          },
        },
      );
    });
    return { message: OFFER_RESPONSES.COUNTERED };
  }

  // ==================== For the application services ====================

  /** The newest version of each application's offer, for My applications. */
  async candidateSummariesFor(
    applications: JobApplicationEntity[],
  ): Promise<Map<string, CandidateOfferSummary>> {
    const result = new Map<string, CandidateOfferSummary>();
    if (!applications.length) return result;
    const offers = await this.repository.find({
      where: { applicationId: In(applications.map((application) => application.id)) },
      order: { version: 'DESC' },
    });
    const [labels, joinings] = await Promise.all([
      this.jobOpeningService.getDesignationLabels(),
      liveJoinings(
        this.dataSource.manager,
        applications.map((application) => application.id),
      ),
    ]);
    const names = await this.findUserNames([
      ...offers.flatMap((offer) => [offer.createdBy, ...(offer.events ?? []).map((e) => e.by)]),
      ...[...joinings.values()].flatMap((joining) => (joining.events ?? []).map((e) => e.by)),
    ]);
    const byId = new Map(applications.map((application) => [application.id, application]));
    offers.forEach((offer) => {
      const application = byId.get(offer.applicationId);
      if (result.has(offer.applicationId) || !application) return;
      const joining =
        offer.status === OfferStatus.ACCEPTED ? joinings.get(offer.applicationId) : undefined;
      result.set(offer.applicationId, {
        ...this.toTerms(offer, names, labels),
        canRespond: this.canRespond(offer, application),
        joiningStatus: joining?.status ?? null,
        events: this.toEvents(offer, names),
        joiningEvents: (joining?.events ?? []).map((event) => ({
          kind: event.kind,
          at: new Date(event.at),
          actorType: event.actorType,
          actorName: (event.by && names.get(event.by)) || '—',
          note: event.note,
        })),
      });
    });
    return result;
  }

  /** Called when an application is rejected: an open offer is closed with it. */
  async cancelOpenForApplication(applicationId: string, em: EntityManager): Promise<void> {
    const repo = em.getRepository(ApplicationOfferEntity);
    const open = await repo.find({
      where: { applicationId, status: In([...OPEN_OFFER_STATUSES]) },
    });
    for (const offer of open) {
      await this.updateWithEvent(em, offer, OfferStatus.WITHDRAWN, {
        kind: OfferEventKind.WITHDRAWN,
        actorType: ApplicationActorType.SYSTEM,
        by: null,
        note: null,
      });
    }
  }

  /** Every step of every version, for the history. Candidate steps carry no name. */
  async historyFor(applicationId: string): Promise<OfferHistoryEvent[]> {
    const offers = await this.repository.find({
      where: { applicationId },
      order: { version: 'ASC' },
    });
    const names = await this.findUserNames(
      offers.flatMap((offer) =>
        (offer.events ?? [])
          .filter((event) => event.actorType === ApplicationActorType.HR)
          .map((event) => event.by),
      ),
    );
    return offers.flatMap((offer) =>
      (offer.events ?? []).map((event, index) => ({
        id: `${offer.id}-${index}`,
        kind:
          event.kind === OfferEventKind.SENT && offer.version > 1
            ? ApplicationHistoryKind.OFFER_REVISED
            : HISTORY_KIND[event.kind],
        at: new Date(event.at),
        actorType: event.actorType,
        actorName:
          event.actorType === ApplicationActorType.HR && event.by
            ? names.get(event.by) ?? '—'
            : null,
        note: event.note,
        offer: {
          version: offer.version,
          grossSalary: Number(offer.grossSalary),
          annualCtc: Number(offer.ctc) * MONTHS_PER_YEAR,
          joiningDate: offer.joiningDate,
          counterGross:
            event.kind === OfferEventKind.COUNTERED ? offer.counter?.expectedGross ?? null : null,
          counterJoiningDate:
            event.kind === OfferEventKind.COUNTERED ? offer.counter?.joiningDate ?? null : null,
          counterNoticePeriodDays:
            event.kind === OfferEventKind.COUNTERED
              ? offer.counter?.noticePeriodDays ?? null
              : null,
          changes: event.changes ?? [],
        },
      })),
    );
  }

  /** An accepted offer: the joining step starts from it. */
  async hasAcceptedOffer(applicationId: string): Promise<boolean> {
    return (
      (await this.repository.count({
        where: { applicationId, status: OfferStatus.ACCEPTED },
      })) > 0
    );
  }

  // ==================== Helpers ====================

  /** Checks the dates and probation, and works out PF, ESIC, take-home and CTC. */
  private async toValues(dto: SendOfferDto): Promise<OfferValues> {
    const today = this.today();
    const joiningDate = this.dateTimeService.toDateString(dto.joiningDate);
    const validUntil = this.dateTimeService.toDateString(dto.validUntil);
    if (joiningDate < today) throw new BadRequestException(OFFER_ERRORS.JOINING_IN_PAST);
    const validDays = (Date.parse(validUntil) - Date.parse(today)) / DAY_MS;
    if (validDays < 0 || validDays > OFFER_LIMITS.MAX_VALID_DAYS || validUntil > joiningDate) {
      throw new BadRequestException(OFFER_ERRORS.VALID_UNTIL_RANGE);
    }
    if (dto.isProbation && !dto.probationMonths) {
      throw new BadRequestException(OFFER_ERRORS.PROBATION_MONTHS);
    }
    const designation = dto.designation.trim();
    const labels = await this.jobOpeningService.getDesignationLabels();
    if (labels.size && !labels.has(designation)) {
      throw new BadRequestException(OFFER_ERRORS.INVALID_DESIGNATION);
    }
    const components = {
      basic: dto.basicSalary,
      hra: dto.hra,
      conveyanceAllowance: 0,
      medicalAllowance: 0,
      specialAllowance: dto.specialAllowance,
    };
    const estimate = await this.salaryService.estimateFor(
      components,
      dto.pfApplicable,
      joiningDate,
    );
    if (estimate.grossSalary <= 0) throw new BadRequestException(OFFER_ERRORS.GROSS_REQUIRED);
    return {
      designation,
      workLocation: dto.workLocation?.trim() || null,
      joiningDate,
      validUntil,
      isProbation: dto.isProbation,
      probationMonths: dto.isProbation ? dto.probationMonths ?? null : null,
      probationNoticeDays: dto.isProbation ? dto.probationNoticeDays ?? null : null,
      noticePeriodDays: dto.noticePeriodDays,
      terms: dto.terms?.trim() || null,
      basicSalary: dto.basicSalary,
      hra: dto.hra,
      conveyanceAllowance: 0,
      medicalAllowance: 0,
      specialAllowance: dto.specialAllowance,
      pfApplicable: dto.pfApplicable,
      ...estimate,
    };
  }

  private async saveVersion(
    em: EntityManager,
    application: JobApplicationEntity,
    version: number,
    values: OfferValues,
    userId: string,
    note: string | null,
  ): Promise<void> {
    const repo = em.getRepository(ApplicationOfferEntity);
    await repo.save(
      repo.create({
        ...values,
        applicationId: application.id,
        candidateId: application.candidateId,
        version,
        status: OfferStatus.SENT,
        counter: null,
        events: [
          {
            kind: OfferEventKind.SENT,
            at: new Date(),
            actorType: ApplicationActorType.HR,
            by: userId,
            note,
          },
        ],
        createdBy: userId,
      }),
    );
  }

  /** Changes the status only if nobody changed it meanwhile, and adds the step. */
  private async updateWithEvent(
    em: EntityManager,
    offer: ApplicationOfferEntity,
    status: OfferStatus,
    event: Omit<OfferEventEntry, 'at'>,
    extra: Partial<ApplicationOfferEntity> = {},
  ): Promise<void> {
    const result = await em.getRepository(ApplicationOfferEntity).update(
      { id: offer.id, status: offer.status },
      {
        status,
        events: [...(offer.events ?? []), { ...event, at: new Date() }],
        ...(event.actorType === ApplicationActorType.HR && event.by ? { updatedBy: event.by } : {}),
        ...extra,
      },
    );
    if (!result.affected) throw new ConflictException(OFFER_ERRORS.NOT_OPEN);
  }

  private async moveApplication(
    em: EntityManager,
    application: JobApplicationEntity,
    toStatus: JobApplicationStatus,
    actorType: ApplicationActorType,
    actorId: string,
    note: string | null,
  ): Promise<void> {
    const now = new Date();
    const isHr = actorType === ApplicationActorType.HR;
    await em.getRepository(JobApplicationEntity).update(
      { id: application.id },
      {
        status: toStatus,
        statusChangedAt: now,
        ...(toStatus === JobApplicationStatus.WITHDRAWN ? { withdrawnAt: now } : {}),
        ...(isHr ? { updatedBy: actorId } : {}),
      },
    );
    const events = em.getRepository(JobApplicationEventEntity);
    await events.save(
      events.create({
        applicationId: application.id,
        fromStatus: application.status,
        toStatus,
        note,
        actorType,
        actorId,
        ...(isHr ? { createdBy: actorId } : {}),
      }),
    );
  }

  private canRespond(offer: ApplicationOfferEntity, application: JobApplicationEntity): boolean {
    return (
      application.status === JobApplicationStatus.OFFERED &&
      offer.status === OfferStatus.SENT &&
      !this.isExpired(offer)
    );
  }

  private assertCanRespond(
    offer: ApplicationOfferEntity,
    application: JobApplicationEntity,
    statuses: OfferStatus[],
  ): void {
    if (application.status !== JobApplicationStatus.OFFERED || !statuses.includes(offer.status)) {
      throw new BadRequestException(OFFER_ERRORS.NOT_OPEN);
    }
    if (this.isExpired(offer)) throw new BadRequestException(OFFER_ERRORS.EXPIRED);
  }

  private isExpired(offer: ApplicationOfferEntity): boolean {
    return offer.status === OfferStatus.SENT && this.toDay(offer.validUntil) < this.today();
  }

  private toTerms(
    offer: ApplicationOfferEntity,
    names: Map<string, string>,
    designationLabels: Map<string, string>,
  ): OfferTerms {
    const ctc = Number(offer.ctc);
    return {
      id: offer.id,
      version: offer.version,
      status: offer.status,
      isExpired: this.isExpired(offer),
      designation: designationLabels.get(offer.designation) ?? offer.designation,
      designationCode: offer.designation,
      workLocation: offer.workLocation,
      joiningDate: this.toDay(offer.joiningDate),
      validUntil: this.toDay(offer.validUntil),
      isProbation: offer.isProbation,
      probationMonths: offer.probationMonths,
      probationNoticeDays: offer.probationNoticeDays,
      noticePeriodDays: offer.noticePeriodDays,
      terms: offer.terms,
      salary: {
        basicSalary: Number(offer.basicSalary),
        hra: Number(offer.hra),
        conveyanceAllowance: Number(offer.conveyanceAllowance),
        medicalAllowance: Number(offer.medicalAllowance),
        specialAllowance: Number(offer.specialAllowance),
        pfApplicable: offer.pfApplicable,
        grossSalary: Number(offer.grossSalary),
        employeePf: Number(offer.employeePf),
        employeeEsic: Number(offer.employeeEsic),
        totalDeductions: Number(offer.totalDeductions),
        netSalary: Number(offer.netSalary),
        employerPf: Number(offer.employerPf),
        employerEsic: Number(offer.employerEsic),
        ctc,
        annualCtc: ctc * MONTHS_PER_YEAR,
      },
      counter: offer.counter
        ? {
            ...offer.counter,
            expectedGross:
              offer.counter.expectedGross === null ? null : Number(offer.counter.expectedGross),
            noticePeriodDays: offer.counter.noticePeriodDays ?? null,
          }
        : null,
      sentAt: offer.createdAt,
      sentByName: (offer.createdBy && names.get(offer.createdBy)) || '—',
    };
  }

  private toEvents(offer: ApplicationOfferEntity, names: Map<string, string>): OfferEventView[] {
    return (offer.events ?? []).map((event) => ({
      kind: event.kind,
      at: new Date(event.at),
      actorType: event.actorType,
      actorName: (event.by && names.get(event.by)) || '—',
      note: event.note,
      changes: event.changes ?? [],
    }));
  }

  /** The stored letter of a version, built the first time it is opened. */
  private async ensureLetter(offer: ApplicationOfferEntity): Promise<string> {
    if (offer.letterKey) return offer.letterKey;
    const acceptedAt =
      offer.status === OfferStatus.ACCEPTED
        ? (offer.events ?? []).reduce<Date | null>(
            (last, event) => (event.kind === OfferEventKind.ACCEPTED ? new Date(event.at) : last),
            null,
          )
        : null;
    const key = await this.buildLetter(offer, acceptedAt);
    await this.repository.update({ id: offer.id }, { letterKey: key });
    return key;
  }

  /** Renders the offer letter of a version, with the policies as they stand now. */
  private async buildLetter(
    offer: ApplicationOfferEntity,
    acceptedAt: Date | null,
  ): Promise<string> {
    const [candidate, profile, labels, policies] = await Promise.all([
      this.dataSource
        .getRepository(CandidateEntity)
        .findOneOrFail({ where: { id: offer.candidateId }, withDeleted: true }),
      this.dataSource
        .getRepository(CandidateProfileEntity)
        .findOne({ where: { candidateId: offer.candidateId } }),
      this.jobOpeningService.getDesignationLabels(),
      this.companyPolicyService.sectionsForLetter(),
    ]);
    return await this.letterService.create(
      {
        kind: LetterKind.OFFER,
        policies,
        offer,
        candidate,
        profile,
        designationLabel: labels.get(offer.designation) ?? offer.designation,
        refNumber: this.letterService.offerRefNumber(
          offer.applicationId,
          offer.createdAt,
          offer.version,
        ),
        letterDate: offer.createdAt,
        isDraft: false,
        acceptedAt,
      },
      offer.applicationId,
    );
  }

  /** HR users and the candidate, by id. */
  private async actorNames(
    offers: ApplicationOfferEntity[],
    candidateId: string,
  ): Promise<Map<string, string>> {
    const names = await this.findUserNames(
      offers.flatMap((offer) => [offer.createdBy, ...(offer.events ?? []).map((e) => e.by)]),
    );
    const candidate = await this.dataSource
      .getRepository(CandidateEntity)
      .findOne({ where: { id: candidateId }, withDeleted: true });
    if (candidate) {
      names.set(candidateId, `${candidate.firstName} ${candidate.lastName}`.trim());
    }
    return names;
  }

  private async findUserNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    return await this.testService.findUserNames(ids);
  }

  private async findApplication(id: string): Promise<JobApplicationEntity> {
    const application = await this.dataSource
      .getRepository(JobApplicationEntity)
      .findOne({ where: { id } });
    if (!application) throw new NotFoundException(OFFER_ERRORS.APPLICATION_NOT_FOUND);
    return application;
  }

  private async findOpenOffer(
    applicationId: string,
    offerId: string,
    application: JobApplicationEntity,
  ): Promise<ApplicationOfferEntity> {
    const offer = await this.repository.findOne({ where: { id: offerId, applicationId } });
    if (!offer) throw new NotFoundException(OFFER_ERRORS.OFFER_NOT_FOUND);
    if (
      application.status !== JobApplicationStatus.OFFERED ||
      !OPEN_OFFER_STATUSES.includes(offer.status)
    ) {
      throw new BadRequestException(OFFER_ERRORS.NOT_OPEN);
    }
    return offer;
  }

  private async findCandidateOffer(
    candidateId: string,
    offerId: string,
  ): Promise<ApplicationOfferEntity> {
    const offer = await this.repository.findOne({ where: { id: offerId, candidateId } });
    if (!offer) throw new NotFoundException(OFFER_ERRORS.OFFER_NOT_FOUND);
    return offer;
  }

  private requireText(value: string | undefined, error: string): string {
    const text = value?.trim();
    if (!text) throw new BadRequestException(error);
    return text;
  }

  private today(): string {
    return this.dateTimeService.getTodayString();
  }

  /** A date column comes back as "YYYY-MM-DD" (or a Date with some drivers). */
  private toDay(value: string | Date): string {
    return typeof value === 'string'
      ? value.slice(0, 10)
      : this.dateTimeService.toDateString(value);
  }

  private isUniqueViolation(error: unknown): boolean {
    const { code, driverError } = (error ?? {}) as {
      code?: string;
      driverError?: { code?: string };
    };
    return code === POSTGRES_UNIQUE_VIOLATION || driverError?.code === POSTGRES_UNIQUE_VIOLATION;
  }
}
