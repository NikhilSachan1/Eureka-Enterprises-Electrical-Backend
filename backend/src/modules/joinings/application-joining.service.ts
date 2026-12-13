import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { DateTimeService } from 'src/utils/datetime/datetime.service';
import { JobApplicationEntity } from '../job-applications/entities/job-application.entity';
import { JobOpeningEntity } from '../job-openings/entities/job-opening.entity';
import { JobEmploymentType } from '../job-openings/constants/job-opening.constants';
import { JobApplicationEventEntity } from '../job-applications/entities/job-application-event.entity';
import {
  ApplicationActorType,
  JobApplicationStatus,
} from '../job-applications/constants/job-application.constants';
import { ApplicationOfferEntity } from '../offers/entities/application-offer.entity';
import { OfferStatus } from '../offers/constants/offer.constants';
import { CandidateEntity } from '../candidates/entities/candidate.entity';
import { CandidateProfileEntity } from '../candidates/entities/candidate-profile.entity';
import { CandidateDocumentEntity } from '../candidates/entities/candidate-document.entity';
import { CandidateDocumentType } from '../candidates/constants/candidate-profile.constants';
import { ApplicationTestService } from '../mcq/application-test.service';
import { JobOpeningService } from '../job-openings/job-opening.service';
import { UserService } from '../users/user.service';
import { UserEntity } from '../users/entities/user.entity';
import { CreateEmployeeWithSalaryDto } from '../users/dto/create-employee-with-salary.dto';
import { ApplicationJoiningEntity } from './entities/application-joining.entity';
import { JoiningLetterService } from './joining-letter.service';
import { CompanyPolicyService } from '../company-policies/company-policy.service';
import { AcceptLetterDto, MarkJoinedDto, SendJoiningLetterDto } from './dto';
import {
  CANDIDATE_TO_EMPLOYEE_FILES,
  EMPLOYEE_TYPES_CONFIG_KEY,
  JOINING_DEFAULT_ROLES,
  JOINING_EMPLOYEE_TYPES,
  JOINING_PROBATION_TYPE,
  JoiningEmployeeKind,
  JOINING_ERRORS,
  JOINING_LETTER_EMPLOYEE_FILE,
  JOINING_MAX_EXPERIENCE_YEARS,
  JOINING_RESPONSES,
  JOINING_ROLES_BY_DESIGNATION,
  JoiningEventKind,
  JoiningStatus,
  LetterKind,
  LIVE_JOINING_STATUSES,
  POSTGRES_UNIQUE_VIOLATION,
} from './constants/joining.constants';
import {
  CandidateJoiningView,
  HrJoiningPanel,
  JoiningEmployeeType,
  JoiningEventEntry,
  JoiningHistoryEvent,
  JoiningLetterLink,
  JoiningView,
} from './joining.types';

/**
 * Joining: on the joining day HR releases the appointment letter of the accepted offer, the
 * candidate accepts it (and the company policies), and HR marks the joining, which makes the
 * candidate an employee with the offer's salary. The table keeps its old name, application_joinings.
 */
@Injectable()
export class ApplicationJoiningService {
  constructor(
    @InjectRepository(ApplicationJoiningEntity)
    private readonly repository: Repository<ApplicationJoiningEntity>,
    private readonly dataSource: DataSource,
    private readonly letterService: JoiningLetterService,
    private readonly userService: UserService,
    private readonly testService: ApplicationTestService,
    private readonly jobOpeningService: JobOpeningService,
    private readonly dateTimeService: DateTimeService,
    private readonly companyPolicyService: CompanyPolicyService,
  ) {}

  // ==================== HR ====================

  /** The letter, if sent, and what HR can do now. */
  async panelFor(applicationId: string): Promise<HrJoiningPanel> {
    const application = await this.findApplication(applicationId);
    const [offer, joining] = await Promise.all([
      this.findAcceptedOffer(applicationId),
      this.findLive(applicationId),
    ]);
    const isOffered = application.status === JobApplicationStatus.OFFERED;
    const joiningDate = offer ? this.toDay(offer.joiningDate) : null;
    const isBeforeJoiningDate = !!joiningDate && joiningDate > this.today();
    const isAccepted = isOffered && joining?.status === JoiningStatus.ACCEPTED;
    return {
      joining: joining ? await this.toView(joining, offer, application.candidateId) : null,
      offerId: offer?.id ?? null,
      joiningDate,
      // Released on the joining day or later.
      canSend: isOffered && !!offer && !joining && !isBeforeJoiningDate,
      canMarkJoined: isAccepted && !isBeforeJoiningDate,
      isBeforeJoiningDate,
      nextEmployeeId: isAccepted ? (await this.userService.getNextEmployeeId()).employeeId : null,
      employeeType: offer ? await this.employeeTypeFor(application, offer) : null,
    };
  }

  /**
   * The appointment letter goes to the candidate on the joining day or later; it is built from
   * the accepted offer when first opened.
   */
  async send(applicationId: string, dto: SendJoiningLetterDto, userId: string) {
    const application = await this.findApplication(applicationId);
    const offer = await this.findAcceptedOffer(applicationId);
    if (application.status !== JobApplicationStatus.OFFERED || !offer) {
      throw new BadRequestException(JOINING_ERRORS.NO_ACCEPTED_OFFER);
    }
    const joiningDate = this.toDay(offer.joiningDate);
    if (joiningDate > this.today()) {
      throw new BadRequestException(
        JOINING_ERRORS.SEND_BEFORE_JOINING_DATE(this.formatDay(joiningDate)),
      );
    }
    if (await this.findLive(applicationId)) {
      throw new ConflictException(JOINING_ERRORS.ALREADY_SENT);
    }
    const now = new Date();
    try {
      await this.repository.save(
        this.repository.create({
          applicationId,
          candidateId: application.candidateId,
          offerId: offer.id,
          status: JoiningStatus.SENT,
          issueNumber: 1,
          issuedAt: now,
          letterKey: null,
          createdBy: userId,
          events: [
            {
              kind: JoiningEventKind.SENT,
              at: now,
              actorType: ApplicationActorType.HR,
              by: userId,
              note: dto.note?.trim() || null,
              issueNumber: 1,
            },
          ],
        }),
      );
    } catch (error) {
      if (this.isUniqueViolation(error)) throw new ConflictException(JOINING_ERRORS.ALREADY_SENT);
      throw error;
    }
    return { message: JOINING_RESPONSES.SENT };
  }

  /** The letter as sent (or accepted); before it is sent, a draft for HR to check. */
  async letterForHr(applicationId: string): Promise<JoiningLetterLink> {
    const application = await this.findApplication(applicationId);
    const joining = await this.findLive(applicationId);
    if (joining) return await this.letterLink(joining);
    const offer = await this.findAcceptedOffer(applicationId);
    if (!offer) throw new BadRequestException(JOINING_ERRORS.NO_ACCEPTED_OFFER);
    const key = await this.letterService.create(
      await this.letterSource(offer, application.candidateId, {
        refNumber: '',
        letterDate: new Date(),
        isDraft: true,
        acceptedAt: null,
      }),
      applicationId,
    );
    return await this.letterService.link(key);
  }

  /**
   * The candidate reported for work: they become an employee with the offer's designation,
   * joining date and salary, their own password and the next employee code. Their identity
   * files and the accepted letter are filed on the employee; the application becomes Hired.
   */
  async markJoined(applicationId: string, dto: MarkJoinedDto, userId: string) {
    const application = await this.findApplication(applicationId);
    const joining = await this.findLive(applicationId);
    if (application.status !== JobApplicationStatus.OFFERED || !joining) {
      throw new BadRequestException(JOINING_ERRORS.NOT_FOUND);
    }
    if (joining.status !== JoiningStatus.ACCEPTED) {
      throw new BadRequestException(JOINING_ERRORS.NOT_ACCEPTED);
    }
    const offer = await this.findOffer(joining.offerId);
    const joiningDate = this.toDay(offer.joiningDate);
    if (joiningDate > this.today()) {
      throw new BadRequestException(
        JOINING_ERRORS.BEFORE_JOINING_DATE(this.formatDay(joiningDate)),
      );
    }
    const candidate = await this.findCandidate(application.candidateId);
    // Deleted users count too: the email column is unique across them.
    const sameEmail = await this.dataSource
      .getRepository(UserEntity)
      .findOne({ where: { email: candidate.email }, withDeleted: true });
    if (sameEmail) {
      throw new ConflictException(
        sameEmail.deletedAt
          ? JOINING_ERRORS.EMAIL_ON_DELETED_USER(candidate.email)
          : JOINING_ERRORS.ALREADY_EMPLOYEE,
      );
    }
    const [profile, files, letterKey, employeeType] = await Promise.all([
      this.dataSource
        .getRepository(CandidateProfileEntity)
        .findOne({ where: { candidateId: candidate.id } }),
      this.candidateFiles(candidate.id),
      this.ensureLetter(joining),
      this.employeeTypeFor(application, offer),
    ]);
    const note = dto.note?.trim() || null;

    const employee = await this.dataSource.transaction(async (em) => {
      const created = await this.userService.createEmployee(
        this.toEmployee(candidate, profile, offer, employeeType.value, joiningDate),
        undefined,
        userId,
        {
          passwordHash: candidate.password,
          existingFileKeys: { ...files, [JOINING_LETTER_EMPLOYEE_FILE]: letterKey },
          entityManager: em,
        },
      );
      const now = new Date();
      await em.getRepository(ApplicationJoiningEntity).update(
        { id: joining.id },
        {
          status: JoiningStatus.JOINED,
          joinedAt: now,
          userId: created.id,
          employeeId: created.employeeId,
          updatedBy: userId,
          events: this.withEvent(joining, {
            kind: JoiningEventKind.JOINED,
            actorType: ApplicationActorType.HR,
            by: userId,
            note,
            employeeId: created.employeeId,
          }),
        },
      );
      await this.moveToHired(em, application, userId, note);
      return created;
    });
    return {
      message: JOINING_RESPONSES.JOINED(employee.employeeId),
      userId: employee.id,
      employeeId: employee.employeeId,
    };
  }

  // ==================== Candidate ====================

  /** The joining letter of the candidate's offer, if one was sent. */
  async getForCandidate(
    candidateId: string,
    offerId: string,
  ): Promise<{ joining: CandidateJoiningView | null }> {
    const offer = await this.findCandidateOffer(candidateId, offerId);
    const joining = await this.findLiveForOffer(offer);
    if (!joining) return { joining: null };
    const application = await this.findApplication(offer.applicationId);
    return {
      joining: {
        ...(await this.toView(joining, offer, candidateId)),
        canAccept:
          application.status === JobApplicationStatus.OFFERED &&
          joining.status === JoiningStatus.SENT,
      },
    };
  }

  async letterForCandidate(candidateId: string, offerId: string): Promise<JoiningLetterLink> {
    const offer = await this.findCandidateOffer(candidateId, offerId);
    const joining = await this.findLiveForOffer(offer);
    if (!joining) throw new NotFoundException(JOINING_ERRORS.NOT_FOUND);
    return await this.letterLink(joining);
  }

  /**
   * The accepted copy carries the candidate's name and the time they accepted. The candidate
   * confirms they read the company policies printed in it.
   */
  async accept(candidateId: string, offerId: string, dto: AcceptLetterDto) {
    if (dto.policyAccepted !== true) throw new BadRequestException(JOINING_ERRORS.POLICY_REQUIRED);
    const offer = await this.findCandidateOffer(candidateId, offerId);
    const application = await this.findApplication(offer.applicationId);
    const joining = await this.findLiveForOffer(offer);
    if (
      !joining ||
      joining.status !== JoiningStatus.SENT ||
      application.status !== JobApplicationStatus.OFFERED
    ) {
      throw new BadRequestException(JOINING_ERRORS.NOT_SENT);
    }
    const acceptedAt = new Date();
    const letterKey = await this.letterService.create(
      await this.letterSource(offer, candidateId, {
        refNumber: this.refNumber(joining),
        letterDate: joining.issuedAt,
        isDraft: false,
        acceptedAt,
      }),
      offer.applicationId,
    );
    const result = await this.repository.update(
      { id: joining.id, status: JoiningStatus.SENT, issueNumber: joining.issueNumber },
      {
        status: JoiningStatus.ACCEPTED,
        acceptedAt,
        letterKey,
        events: this.withEvent(joining, {
          kind: JoiningEventKind.ACCEPTED,
          actorType: ApplicationActorType.CANDIDATE,
          by: candidateId,
          note: null,
        }),
      },
    );
    // The terms changed while the candidate was reading: they accept the new issue instead.
    if (!result.affected) throw new BadRequestException(JOINING_ERRORS.NOT_SENT);
    return { message: JOINING_RESPONSES.ACCEPTED };
  }

  // ==================== For the application services ====================

  /** Every step of every letter, for the history. Candidate steps carry no name. */
  async historyFor(applicationId: string): Promise<JoiningHistoryEvent[]> {
    const joinings = await this.repository.find({
      where: { applicationId },
      order: { createdAt: 'ASC' },
    });
    const names = await this.testService.findUserNames(
      joinings.flatMap((joining) =>
        (joining.events ?? [])
          .filter((event) => event.actorType === ApplicationActorType.HR)
          .map((event) => event.by),
      ),
    );
    return joinings.flatMap((joining) =>
      (joining.events ?? []).map((event, index) => ({
        id: `${joining.id}-${index}`,
        kind: event.kind,
        at: new Date(event.at),
        actorType: event.actorType,
        actorName:
          event.actorType === ApplicationActorType.HR && event.by
            ? names.get(event.by) ?? '—'
            : null,
        note: event.note,
        joining: {
          issueNumber: event.issueNumber,
          refNumber: this.letterService.refNumber(
            joining.applicationId,
            new Date(joining.issuedAt),
            event.issueNumber,
          ),
          employeeId: event.employeeId ?? null,
        },
      })),
    );
  }

  // ==================== Helpers ====================

  private async toView(
    joining: ApplicationJoiningEntity,
    offer: ApplicationOfferEntity | null,
    candidateId: string,
  ): Promise<JoiningView> {
    const names = await this.testService.findUserNames([
      joining.createdBy,
      ...(joining.events ?? []).map((event) => event.by),
    ]);
    const candidate = await this.dataSource
      .getRepository(CandidateEntity)
      .findOne({ where: { id: candidateId }, withDeleted: true });
    if (candidate) names.set(candidateId, `${candidate.firstName} ${candidate.lastName}`.trim());
    const letterOffer =
      offer?.id === joining.offerId ? offer : await this.findOffer(joining.offerId);
    return {
      id: joining.id,
      offerId: joining.offerId,
      status: joining.status,
      issueNumber: joining.issueNumber,
      refNumber: this.refNumber(joining),
      issuedAt: joining.issuedAt,
      sentByName: (joining.createdBy && names.get(joining.createdBy)) || '—',
      acceptedAt: joining.acceptedAt,
      joinedAt: joining.joinedAt,
      joiningDate: this.toDay(letterOffer.joiningDate),
      employeeId: joining.employeeId,
      events: (joining.events ?? []).map((event) => ({
        kind: event.kind,
        at: new Date(event.at),
        actorType: event.actorType,
        actorName: (event.by && names.get(event.by)) || '—',
        note: event.note,
        issueNumber: event.issueNumber,
        employeeId: event.employeeId ?? null,
      })),
    };
  }

  /** The stored PDF of this issue, built the first time it is opened. */
  private async ensureLetter(joining: ApplicationJoiningEntity): Promise<string> {
    if (joining.letterKey) return joining.letterKey;
    const offer = await this.findOffer(joining.offerId);
    const key = await this.letterService.create(
      await this.letterSource(offer, joining.candidateId, {
        refNumber: this.refNumber(joining),
        letterDate: joining.issuedAt,
        isDraft: false,
        acceptedAt: joining.acceptedAt,
      }),
      joining.applicationId,
    );
    // Only if no re-issue happened meanwhile; otherwise the next view builds the new one.
    await this.repository.update(
      { id: joining.id, issueNumber: joining.issueNumber },
      { letterKey: key },
    );
    return key;
  }

  private async letterLink(joining: ApplicationJoiningEntity): Promise<JoiningLetterLink> {
    return await this.letterService.link(await this.ensureLetter(joining));
  }

  private async letterSource(
    offer: ApplicationOfferEntity,
    candidateId: string,
    letter: { refNumber: string; letterDate: Date; isDraft: boolean; acceptedAt: Date | null },
  ) {
    const [candidate, profile, labels, policies] = await Promise.all([
      this.findCandidate(candidateId),
      this.dataSource.getRepository(CandidateProfileEntity).findOne({ where: { candidateId } }),
      this.jobOpeningService.getDesignationLabels(),
      this.companyPolicyService.sectionsForLetter(),
    ]);
    return {
      kind: LetterKind.APPOINTMENT,
      policies,
      offer,
      candidate,
      profile,
      designationLabel: labels.get(offer.designation) ?? offer.designation,
      ...letter,
    };
  }

  /** The candidate's details, as the Add Employee form would send them. */
  private toEmployee(
    candidate: CandidateEntity,
    profile: CandidateProfileEntity | null,
    offer: ApplicationOfferEntity,
    employeeType: string,
    joiningDate: string,
  ): CreateEmployeeWithSalaryDto {
    const education = [...(profile?.education ?? [])].sort(
      (a, b) => (b.passingYear ?? 0) - (a.passingYear ?? 0),
    )[0];
    // Whole years as digits, like the Add Employee form; a fresher has 0.
    const experience = String(
      Math.min(
        Math.max(Math.floor(Number(profile?.totalExperienceYears) || 0), 0),
        JOINING_MAX_EXPERIENCE_YEARS,
      ),
    );
    const optional = (value: string | null | undefined): string | undefined => value || undefined;
    return {
      firstName: candidate.firstName,
      lastName: candidate.lastName,
      email: candidate.email,
      contactNumber: candidate.phone,
      whatsappNumber: candidate.phone,
      whatsappOptIn: true,
      roles: [...this.rolesFor(offer.designation)],
      fatherName: optional(profile?.fatherName),
      emergencyContactNumber: optional(profile?.emergencyContactNumber),
      gender: optional(profile?.gender),
      dateOfBirth: optional(profile?.dateOfBirth),
      bloodGroup: optional(profile?.bloodGroup),
      houseNumber: optional(profile?.houseNumber),
      streetName: optional(profile?.streetName),
      landmark: optional(profile?.landmark),
      city: optional(profile?.city),
      state: optional(profile?.state),
      pincode: optional(profile?.pincode),
      dateOfJoining: joiningDate,
      previousExperience: experience,
      employeeType,
      designation: offer.designation,
      degree: optional(education?.degree),
      branch: optional(education?.branch),
      passoutYear: education?.passingYear,
      bankHolderName: optional(profile?.accountHolderName),
      accountNumber: optional(profile?.accountNumber),
      bankName: optional(profile?.bankName),
      ifscCode: optional(profile?.ifscCode),
      esicNumber: optional(profile?.esicNumber),
      aadharNumber: optional(profile?.aadharNumber),
      panNumber: optional(profile?.panNumber),
      dlNumber: optional(profile?.drivingLicenseNumber),
      uanNumber: optional(profile?.uanNumber),
      passportNumber: optional(profile?.passportNumber),
      salary: {
        basic: Number(offer.basicSalary),
        hra: Number(offer.hra),
        conveyanceAllowance: Number(offer.conveyanceAllowance),
        medicalAllowance: Number(offer.medicalAllowance),
        specialAllowance: Number(offer.specialAllowance),
        pfApplicable: offer.pfApplicable,
      },
    } as CreateEmployeeWithSalaryDto;
  }

  /** The same rule as Add Employee: some designations carry their own role. */
  private rolesFor(designation: string): readonly string[] {
    return JOINING_ROLES_BY_DESIGNATION[designation.toLowerCase()] ?? JOINING_DEFAULT_ROLES;
  }

  /** The newest file of each kind that carries over to the employee record. */
  private async candidateFiles(candidateId: string): Promise<Record<string, string>> {
    const types = Object.keys(CANDIDATE_TO_EMPLOYEE_FILES) as CandidateDocumentType[];
    const documents = await this.dataSource.getRepository(CandidateDocumentEntity).find({
      where: { candidateId, type: In(types) },
      order: { createdAt: 'DESC' },
    });
    const files: Record<string, string> = {};
    documents.forEach((document) => {
      const field = CANDIDATE_TO_EMPLOYEE_FILES[document.type];
      if (field && !files[field]) files[field] = document.fileKey;
    });
    return files;
  }

  private async moveToHired(
    em: EntityManager,
    application: JobApplicationEntity,
    userId: string,
    note: string | null,
  ): Promise<void> {
    await em
      .getRepository(JobApplicationEntity)
      .update(
        { id: application.id },
        { status: JobApplicationStatus.HIRED, statusChangedAt: new Date(), updatedBy: userId },
      );
    const events = em.getRepository(JobApplicationEventEntity);
    await events.save(
      events.create({
        applicationId: application.id,
        fromStatus: application.status,
        toStatus: JobApplicationStatus.HIRED,
        note,
        actorType: ApplicationActorType.HR,
        actorId: userId,
        createdBy: userId,
      }),
    );
  }

  private withEvent(
    joining: ApplicationJoiningEntity,
    event: Omit<JoiningEventEntry, 'at' | 'issueNumber'>,
  ): JoiningEventEntry[] {
    return [
      ...(joining.events ?? []),
      { ...event, at: new Date(), issueNumber: joining.issueNumber },
    ];
  }

  private refNumber(joining: ApplicationJoiningEntity): string {
    return this.letterService.refNumber(
      joining.applicationId,
      new Date(joining.issuedAt),
      joining.issueNumber,
    );
  }

  private async findLive(applicationId: string): Promise<ApplicationJoiningEntity | null> {
    return await this.repository.findOne({
      where: { applicationId, status: In([...LIVE_JOINING_STATUSES]) },
    });
  }

  /** The live letter written from this very offer (not from another version). */
  private async findLiveForOffer(
    offer: ApplicationOfferEntity,
  ): Promise<ApplicationJoiningEntity | null> {
    const joining = await this.findLive(offer.applicationId);
    return joining?.offerId === offer.id ? joining : null;
  }

  private async findAcceptedOffer(applicationId: string): Promise<ApplicationOfferEntity | null> {
    return await this.dataSource.getRepository(ApplicationOfferEntity).findOne({
      where: { applicationId, status: OfferStatus.ACCEPTED },
      order: { version: 'DESC' },
    });
  }

  private async findOffer(id: string): Promise<ApplicationOfferEntity> {
    const offer = await this.dataSource
      .getRepository(ApplicationOfferEntity)
      .findOne({ where: { id } });
    if (!offer) throw new NotFoundException(JOINING_ERRORS.OFFER_NOT_FOUND);
    return offer;
  }

  private async findCandidateOffer(
    candidateId: string,
    offerId: string,
  ): Promise<ApplicationOfferEntity> {
    const offer = await this.dataSource
      .getRepository(ApplicationOfferEntity)
      .findOne({ where: { id: offerId, candidateId } });
    if (!offer) throw new NotFoundException(JOINING_ERRORS.OFFER_NOT_FOUND);
    return offer;
  }

  private async findCandidate(id: string): Promise<CandidateEntity> {
    const candidate = await this.dataSource
      .getRepository(CandidateEntity)
      .findOne({ where: { id }, withDeleted: true });
    if (!candidate) throw new NotFoundException(JOINING_ERRORS.APPLICATION_NOT_FOUND);
    return candidate;
  }

  /**
   * Contract, internship and apprenticeship jobs keep their type; a full-time job joins on
   * probation when the offer has one, else full time. Matched against the employment types list.
   */
  private async employeeTypeFor(
    application: JobApplicationEntity,
    offer: ApplicationOfferEntity,
  ): Promise<JoiningEmployeeType> {
    const [job, options] = await Promise.all([
      this.dataSource
        .getRepository(JobOpeningEntity)
        .findOne({ where: { id: application.jobOpeningId }, withDeleted: true }),
      this.jobOpeningService.getConfigOptions(EMPLOYEE_TYPES_CONFIG_KEY),
    ]);
    const jobType = job?.employmentType as JobEmploymentType | undefined;
    const kind: JoiningEmployeeKind =
      jobType && jobType !== JobEmploymentType.FULL_TIME && jobType in JOINING_EMPLOYEE_TYPES
        ? jobType
        : offer.isProbation
        ? JOINING_PROBATION_TYPE
        : JobEmploymentType.FULL_TIME;
    const { aliases, label } = JOINING_EMPLOYEE_TYPES[kind];
    const option = options.find((item) => aliases.includes(String(item.value).toLowerCase()));
    return option ? { value: option.value, label: option.label } : { value: aliases[0], label };
  }

  private async findApplication(id: string): Promise<JobApplicationEntity> {
    const application = await this.dataSource
      .getRepository(JobApplicationEntity)
      .findOne({ where: { id } });
    if (!application) throw new NotFoundException(JOINING_ERRORS.APPLICATION_NOT_FOUND);
    return application;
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

  /** "5 Jan 2027" */
  private formatDay(day: string): string {
    return new Date(`${day}T00:00:00`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  private isUniqueViolation(error: unknown): boolean {
    const { code, driverError } = (error ?? {}) as {
      code?: string;
      driverError?: { code?: string };
    };
    return code === POSTGRES_UNIQUE_VIOLATION || driverError?.code === POSTGRES_UNIQUE_VIOLATION;
  }
}
