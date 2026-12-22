import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, DeepPartial, EntityManager, In, Not, Repository } from 'typeorm';
import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
import { DateTimeService } from 'src/utils/datetime/datetime.service';
import { UtilityService } from 'src/utils/utility/utility.service';
import { UserEntity } from '../users/entities/user.entity';
import { UserStatus } from '../users/constants/user.constants';
import { ApplicationJoiningEntity } from '../joinings/entities/application-joining.entity';
import { ApplicationOfferEntity } from '../offers/entities/application-offer.entity';
import { FinalSettlementService } from '../final-settlements/final-settlement.service';
import { FinalSettlementStatus } from '../final-settlements/constants/final-settlement.constants';
import { FinalSettlementEntity } from '../final-settlements/entities/final-settlement.entity';
import { JobOpeningService } from '../job-openings/job-opening.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationRecipientsService } from '../notifications/recipients.service';
import { NotificationContent, NotificationEvents } from '../notifications/notification.events';
import { ResignationEntity } from './entities/resignation.entity';
import { ResignationLetterService } from './resignation-letter.service';
import {
  AcceptResignationDto,
  ChangeResignationDto,
  GetResignationDto,
  RecordResignationDto,
  ResignationReasonDto,
  SubmitResignationDto,
  TerminateEmployeeDto,
  WithdrawResignationDto,
} from './dto';
import {
  ExitType,
  LIVE_RESIGNATION_STATUSES,
  POSTGRES_UNIQUE_VIOLATION,
  RESIGNATION_ERRORS,
  RESIGNATION_LIMITS,
  RESIGNATION_PERMISSIONS,
  RESIGNATION_RESPONSES,
  RESIGNATION_SORT_COLUMNS,
  ResignationEventKind,
  ResignationStatus,
} from './constants/resignation.constants';
import {
  addDays,
  clearedExitFields,
  defaultNoticeTerms,
  exitFieldsFor,
  isCalendarDay,
  offerNoticeTerms,
  shortNoticeDays,
} from './resignation.rules';
import { validateNoticePolicy } from './notice-policy';
import { buildExitCandidatesQuery } from './queries/resignation.queries';
import {
  ExitCandidate,
  HrResignationView,
  MyResignationPanel,
  NoticePolicy,
  NoticeTerms,
  ResignationEmployee,
  ResignationEventEntry,
  ResignationLetterLink,
  ResignationSaved,
  ResignationTerms,
  ResignationView,
} from './resignation.types';

/**
 * Resignation: the employee sends it, HR accepts (fixing the last working day) or does not.
 * Accepting copies the last working day to the employee record, which payroll and the dashboard read,
 * and starts the full and final settlement as a draft, which follows every later change here.
 */
@Injectable()
export class ResignationService {
  constructor(
    @InjectRepository(ResignationEntity)
    private readonly repository: Repository<ResignationEntity>,
    private readonly dataSource: DataSource,
    private readonly letterService: ResignationLetterService,
    private readonly jobOpeningService: JobOpeningService,
    private readonly finalSettlementService: FinalSettlementService,
    private readonly notificationService: NotificationService,
    private readonly recipientsService: NotificationRecipientsService,
    private readonly dateTimeService: DateTimeService,
    private readonly utilityService: UtilityService,
  ) {}

  // ==================== Employee ====================

  /** The employee's own resignation, and what they can do now. */
  async panelFor(userId: string): Promise<MyResignationPanel> {
    const user = await this.findEmployee(userId);
    const [resignations, notice, settlement] = await Promise.all([
      this.repository.find({ where: { userId }, order: { createdAt: 'DESC' } }),
      this.noticeFor(user),
      this.finalSettlementService.ownOf(userId),
    ]);
    const names = await this.actorNames(resignations);
    const views = resignations.map((item) => this.toView(item, names));
    const current = views.find((item) => LIVE_RESIGNATION_STATUSES.includes(item.status)) ?? null;
    // A closed settlement of an exit that ended (the employee rejoined) is not theirs to act on now.
    const ownSettlement = current ? settlement : null;
    const today = this.today();
    return {
      current,
      past: views.filter((item) => item !== current),
      canSubmit: !current && user.status === UserStatus.ACTIVE && !user.lastWorkingDate,
      canWithdraw: current?.status === ResignationStatus.SUBMITTED,
      notice,
      today,
      noticeEndDate: addDays(today, notice.days),
      settlement: ownSettlement,
    };
  }

  async submit(userId: string, dto: SubmitResignationDto) {
    const user = await this.findEmployee(userId);
    if (user.status !== UserStatus.ACTIVE) {
      throw new BadRequestException(RESIGNATION_ERRORS.NOT_EMPLOYEE);
    }
    const today = this.today();
    this.assertRequestedDay(dto.requestedLastDate, today);
    const live = await this.repository.count({
      where: { userId, status: In([...LIVE_RESIGNATION_STATUSES]) },
    });
    if (live) throw new ConflictException(RESIGNATION_ERRORS.ALREADY_LIVE);
    // Another exit, e.g. a termination, is already running.
    if (user.lastWorkingDate) {
      throw new ConflictException(RESIGNATION_ERRORS.ALREADY_LEAVING);
    }
    const notice = await this.noticeFor(user);
    const noticeEnd = addDays(today, notice.days);
    if (dto.requestedLastDate > noticeEnd) {
      throw new BadRequestException(
        RESIGNATION_ERRORS.LAST_DAY_AFTER_NOTICE.replace(
          '{day}',
          this.letterService.formatDay(noticeEnd),
        ),
      );
    }
    const saved = await this.create({
      userId,
      status: ResignationStatus.SUBMITTED,
      reason: dto.reason,
      note: dto.note,
      submittedOn: today,
      requestedLastDate: dto.requestedLastDate,
      noticeDays: notice.days,
      createdBy: userId,
      events: [this.event(ResignationEventKind.SUBMITTED, userId, dto.note, dto.requestedLastDate)],
    });
    await this.notifyHr(
      userId,
      NotificationEvents.resignationSubmitted({
        resignationId: saved.id,
        employeeName: this.fullName(user),
        lastDay: this.letterService.formatDay(dto.requestedLastDate),
      }),
    );
    return { message: RESIGNATION_RESPONSES.SUBMITTED };
  }

  async withdraw(userId: string, id: string, dto: WithdrawResignationDto) {
    await this.dataSource.transaction(async (em) => {
      const resignation = await this.lock(em, id);
      if (resignation.userId !== userId) {
        throw new NotFoundException(RESIGNATION_ERRORS.NOT_FOUND);
      }
      this.assertWaiting(resignation);
      await this.close(
        em,
        resignation,
        ResignationStatus.WITHDRAWN,
        this.event(ResignationEventKind.WITHDRAWN, userId, dto.note || null),
      );
    });
    await this.notifyHr(
      userId,
      NotificationEvents.resignationWithdrawn({
        resignationId: id,
        employeeName: await this.nameOf(userId),
      }),
    );
    return { message: RESIGNATION_RESPONSES.WITHDRAWN };
  }

  async letterForEmployee(userId: string, id: string): Promise<ResignationLetterLink> {
    return await this.letterLink(await this.repository.findOne({ where: { id, userId } }));
  }

  // ==================== HR ====================

  async findAll(query: GetResignationDto, viewerId: string) {
    const { page, pageSize, sortField, sortOrder, search, status, type } = query;
    const builder = this.repository
      .createQueryBuilder('resignation')
      .innerJoinAndSelect('resignation.user', 'user');
    if (status) builder.andWhere('resignation.status = :status', { status });
    if (type) builder.andWhere('resignation.type = :type', { type });
    if (search?.trim()) {
      builder.andWhere(
        `(CONCAT(user.firstName, ' ', user.lastName) ILIKE :search OR user.employeeId ILIKE :search)`,
        { search: `%${search.trim()}%` },
      );
    }
    const [records, total] = await builder
      .orderBy(
        RESIGNATION_SORT_COLUMNS[sortField] ?? RESIGNATION_SORT_COLUMNS.createdAt,
        sortOrder === 'ASC' ? 'ASC' : 'DESC',
      )
      .addOrderBy('resignation.id', 'ASC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();
    return this.utilityService.listResponse(await this.toHrViews(records, viewerId), total);
  }

  async findOne(id: string, viewerId: string): Promise<HrResignationView> {
    const resignation = await this.repository.findOne({ where: { id }, relations: ['user'] });
    if (!resignation) throw new NotFoundException(RESIGNATION_ERRORS.NOT_FOUND);
    return (await this.toHrViews([resignation], viewerId))[0];
  }

  async letterForHr(id: string): Promise<ResignationLetterLink> {
    return await this.letterLink(await this.repository.findOne({ where: { id } }));
  }

  async candidates(viewerId: string): Promise<ExitCandidate[]> {
    const { query, params } = buildExitCandidatesQuery(viewerId);
    return (await this.dataSource.query(query, params)) as ExitCandidate[];
  }

  /**
   * HR enters a resignation given on paper, by email or in person. It then waits for a decision
   * like any other; the employee is told, and can withdraw it.
   */
  async record(dto: RecordResignationDto, actorId: string) {
    const user = await this.findStaying(dto.userId, actorId);
    const { submittedOn } = dto;
    this.assertDay(submittedOn);
    if (submittedOn > this.today()) {
      throw new BadRequestException(RESIGNATION_ERRORS.RESIGNED_IN_FUTURE);
    }
    this.assertNotTooEarly(submittedOn, this.today(), user);
    const notice = await this.noticeFor(user, submittedOn);
    const requestedLastDate = dto.requestedLastDate ?? addDays(submittedOn, notice.days);
    this.assertDay(requestedLastDate);
    if (requestedLastDate < submittedOn) {
      throw new BadRequestException(RESIGNATION_ERRORS.LAST_DAY_BEFORE_RESIGNATION);
    }
    const saved = await this.create({
      userId: user.id,
      status: ResignationStatus.SUBMITTED,
      reason: dto.reason,
      note: dto.note,
      submittedOn,
      requestedLastDate,
      noticeDays: notice.days,
      createdBy: actorId,
      events: [this.event(ResignationEventKind.RECORDED, actorId, dto.note, requestedLastDate)],
    });
    await this.notifyEmployee(
      user.id,
      actorId,
      NotificationEvents.resignationRecorded({
        resignationId: saved.id,
        byName: await this.nameOf(actorId),
      }),
    );
    return { message: RESIGNATION_RESPONSES.RECORDED };
  }

  /**
   * HR ends the employment: accepted from the start, and the settlement draft starts. Sends no
   * notification: HR tells the employee, who sees it on My Resignation.
   */
  async terminate(dto: TerminateEmployeeDto, actorId: string): Promise<ResignationSaved> {
    const user = await this.findStaying(dto.userId, actorId);
    const { lastWorkingDate, reason } = dto;
    this.assertDay(lastWorkingDate);
    this.assertNotTooEarly(lastWorkingDate, this.today(), user);
    const now = new Date();
    await this.dataSource.transaction(async (em) => {
      await this.create(
        {
          userId: user.id,
          type: ExitType.TERMINATION,
          status: ResignationStatus.ACCEPTED,
          reason: null,
          note: reason,
          submittedOn: this.today(),
          requestedLastDate: lastWorkingDate,
          noticeDays: 0,
          lastWorkingDate,
          acceptedAt: now,
          issuedAt: now,
          createdBy: actorId,
          events: [this.event(ResignationEventKind.TERMINATED, actorId, reason, lastWorkingDate)],
        },
        em,
      );
      await em
        .getRepository(UserEntity)
        .update({ id: user.id }, { ...exitFieldsFor({ lastWorkingDate }), updatedBy: actorId });
    });
    return await this.savedWithDraft(RESIGNATION_RESPONSES.TERMINATED, user.id, actorId);
  }

  /** HR agrees: the last working day is fixed and goes to the employee record. */
  async accept(id: string, dto: AcceptResignationDto, actorId: string) {
    const userId = await this.dataSource.transaction(async (em) => {
      const item = await this.lock(em, id);
      this.assertNotOwn(item, actorId);
      this.assertWaiting(item);
      const now = new Date();
      await this.applyTerms(em, item, this.termsFrom(dto, item), actorId, {
        status: ResignationStatus.ACCEPTED,
        acceptedAt: now,
        issuedAt: now,
        events: this.withEvent(
          item,
          this.event(ResignationEventKind.ACCEPTED, actorId, dto.note || null, dto.lastWorkingDate),
        ),
      });
      return item.userId;
    });
    await this.notifyEmployee(
      userId,
      actorId,
      NotificationEvents.resignationAccepted({
        resignationId: id,
        lastDay: this.letterService.formatDay(dto.lastWorkingDate),
        byName: await this.nameOf(actorId),
      }),
    );
    return await this.savedWithDraft(RESIGNATION_RESPONSES.ACCEPTED, userId, actorId);
  }

  async reject(id: string, dto: ResignationReasonDto, actorId: string) {
    const userId = await this.dataSource.transaction(async (em) => {
      const item = await this.lock(em, id);
      this.assertNotOwn(item, actorId);
      this.assertWaiting(item);
      await this.close(
        em,
        item,
        ResignationStatus.REJECTED,
        this.event(ResignationEventKind.REJECTED, actorId, dto.reason),
      );
      return item.userId;
    });
    await this.notifyEmployee(
      userId,
      actorId,
      NotificationEvents.resignationRejected({
        resignationId: id,
        byName: await this.nameOf(actorId),
      }),
    );
    return { message: RESIGNATION_RESPONSES.REJECTED };
  }

  /** New terms after acceptance, e.g. a later last working day: the letter is issued again. */
  async change(id: string, dto: ChangeResignationDto, actorId: string) {
    const { userId, type } = await this.dataSource.transaction(async (em) => {
      const item = await this.lock(em, id);
      this.assertNotOwn(item, actorId);
      const user = await this.assertChangeable(em, item);
      const terms =
        item.type === ExitType.TERMINATION
          ? this.terminationTermsFrom(dto, item, user)
          : this.termsFrom(dto, item);
      await this.applyTerms(em, item, terms, actorId, {
        issueNumber: item.issueNumber + 1,
        issuedAt: new Date(),
        events: this.withEvent(
          item,
          this.event(ResignationEventKind.CHANGED, actorId, dto.note, dto.lastWorkingDate),
        ),
      });
      return item;
    });
    if (type === ExitType.TERMINATION) {
      return await this.savedWithDraft(RESIGNATION_RESPONSES.TERMINATION_CHANGED, userId, actorId);
    }
    await this.notifyEmployee(
      userId,
      actorId,
      NotificationEvents.resignationChanged({
        resignationId: id,
        lastDay: this.letterService.formatDay(dto.lastWorkingDate),
        byName: await this.nameOf(actorId),
      }),
    );
    return await this.savedWithDraft(RESIGNATION_RESPONSES.CHANGED, userId, actorId);
  }

  /** The employee stays after all: the exit details leave the employee record. */
  async cancel(id: string, dto: ResignationReasonDto, actorId: string) {
    const { userId, type } = await this.dataSource.transaction(async (em) => {
      const item = await this.lock(em, id);
      this.assertNotOwn(item, actorId);
      await this.assertChangeable(em, item);
      await this.close(
        em,
        item,
        ResignationStatus.CANCELLED,
        this.event(ResignationEventKind.CANCELLED, actorId, dto.reason),
      );
      await em
        .getRepository(UserEntity)
        .update({ id: item.userId }, { ...clearedExitFields(), updatedBy: actorId });
      await this.finalSettlementService.cancelDraftOf(em, item.userId, actorId, dto.reason);
      return item;
    });
    // A termination sends no notifications: HR tells the employee, who sees it on My Resignation.
    if (type === ExitType.TERMINATION) return { message: RESIGNATION_RESPONSES.CANCELLED };
    await this.notifyEmployee(
      userId,
      actorId,
      NotificationEvents.resignationCancelled({
        resignationId: id,
        byName: await this.nameOf(actorId),
      }),
    );
    return { message: RESIGNATION_RESPONSES.CANCELLED };
  }

  // ==================== Saving ====================

  /** The settlement draft follows the saved terms; `warning` tells HR when it could not. */
  private async savedWithDraft(
    message: string,
    userId: string,
    actorId: string,
  ): Promise<ResignationSaved> {
    const problem = await this.finalSettlementService.syncWithResignation(userId, actorId);
    return {
      message,
      warning: problem ? RESIGNATION_RESPONSES.NO_DRAFT.replace('{problem}', () => problem) : null,
    };
  }

  private async create(
    fields: DeepPartial<ResignationEntity>,
    em: EntityManager = this.dataSource.manager,
  ): Promise<ResignationEntity> {
    const repository = em.getRepository(ResignationEntity);
    try {
      return await repository.save(repository.create(fields));
    } catch (error) {
      // Two clicks at the same moment: the unique index lets only one in.
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          fields.createdBy === fields.userId
            ? RESIGNATION_ERRORS.ALREADY_LIVE
            : RESIGNATION_ERRORS.EMPLOYEE_LEAVING,
        );
      }
      throw error;
    }
  }

  /** Saves the terms on the resignation and on the employee record together. */
  private async applyTerms(
    em: EntityManager,
    resignation: ResignationEntity,
    terms: ResignationTerms,
    actorId: string,
    changes: Partial<ResignationEntity>,
  ): Promise<void> {
    await em
      .getRepository(ResignationEntity)
      .update(
        { id: resignation.id },
        { ...terms, ...changes, letterKey: null, updatedBy: actorId },
      );
    await em
      .getRepository(UserEntity)
      .update({ id: resignation.userId }, { ...exitFieldsFor(terms), updatedBy: actorId });
  }

  private async close(
    em: EntityManager,
    resignation: ResignationEntity,
    status: ResignationStatus,
    event: ResignationEventEntry,
  ): Promise<void> {
    await em
      .getRepository(ResignationEntity)
      .update(
        { id: resignation.id },
        { status, updatedBy: event.by, events: this.withEvent(resignation, event) },
      );
  }

  /** Row lock: a withdrawal and an acceptance at the same moment cannot both win. */
  private async lock(em: EntityManager, id: string): Promise<ResignationEntity> {
    const resignation = await em
      .getRepository(ResignationEntity)
      .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!resignation) throw new NotFoundException(RESIGNATION_ERRORS.NOT_FOUND);
    return resignation;
  }

  // ==================== Rules ====================

  /** Checks the terms HR chose; the short-notice decision is kept only when days are unserved. */
  private termsFrom(dto: AcceptResignationDto, resignation: ResignationEntity): ResignationTerms {
    const { lastWorkingDate, noticeDays, shortNoticeAction } = dto;
    this.assertDay(lastWorkingDate);
    const submittedOn = this.toDay(resignation.submittedOn);
    // The past is allowed: HR may decide after the employee has already stopped coming.
    if (lastWorkingDate < submittedOn) {
      throw new BadRequestException(RESIGNATION_ERRORS.LAST_DAY_BEFORE_RESIGNATION);
    }
    const isShort = shortNoticeDays(submittedOn, lastWorkingDate, noticeDays) > 0;
    if (isShort && !shortNoticeAction) {
      throw new BadRequestException(RESIGNATION_ERRORS.SHORT_NOTICE_DECISION);
    }
    return { lastWorkingDate, noticeDays, shortNoticeAction: isShort ? shortNoticeAction : null };
  }

  /** A termination has no notice; its last working day may be some days back. */
  private terminationTermsFrom(
    { lastWorkingDate }: ChangeResignationDto,
    termination: ResignationEntity,
    user: UserEntity,
  ): ResignationTerms {
    this.assertDay(lastWorkingDate);
    this.assertNotTooEarly(lastWorkingDate, this.toDay(termination.submittedOn), user);
    return { lastWorkingDate, noticeDays: 0, shortNoticeAction: null };
  }

  private assertNotTooEarly(day: string, from: string, user: UserEntity): void {
    if (day < addDays(from, -RESIGNATION_LIMITS.MAX_DAYS_BACK)) {
      throw new BadRequestException(RESIGNATION_ERRORS.TOO_OLD);
    }
    if (user.dateOfJoining && day < this.toDay(user.dateOfJoining)) {
      throw new BadRequestException(RESIGNATION_ERRORS.BEFORE_JOINING);
    }
  }

  private assertWaiting(resignation: ResignationEntity): void {
    if (resignation.status !== ResignationStatus.SUBMITTED) {
      throw new ConflictException(RESIGNATION_ERRORS.NOT_WAITING);
    }
  }

  private async assertChangeable(
    em: EntityManager,
    resignation: ResignationEntity,
  ): Promise<UserEntity> {
    const user = await em.getRepository(UserEntity).findOne({ where: { id: resignation.userId } });
    if (resignation.status !== ResignationStatus.ACCEPTED || user?.status !== UserStatus.ACTIVE) {
      throw new ConflictException(RESIGNATION_ERRORS.NOT_ACCEPTED);
    }
    // A draft follows the change; a closed one is final. Locked: a closing at the same
    // moment either finishes first and is seen here, or waits and sees the new terms.
    const settlement = await em.getRepository(FinalSettlementEntity).findOne({
      where: { resignationId: resignation.id, status: Not(FinalSettlementStatus.CANCELLED) },
      lock: { mode: 'pessimistic_write' },
    });
    if (settlement && settlement.status !== FinalSettlementStatus.DRAFT) {
      throw new ConflictException(RESIGNATION_ERRORS.SETTLEMENT_CLOSED);
    }
    return user;
  }

  private assertNotOwn(resignation: ResignationEntity, actorId: string): void {
    if (resignation.userId === actorId) {
      throw new ForbiddenException(RESIGNATION_ERRORS.OWN_RESIGNATION);
    }
  }

  /** What an employee can ask for: today or later. */
  private assertRequestedDay(day: string, today: string): void {
    this.assertDay(day);
    if (day < today) throw new BadRequestException(RESIGNATION_ERRORS.LAST_DAY_IN_PAST);
  }

  private assertDay(day: string): void {
    if (!isCalendarDay(day)) throw new BadRequestException(RESIGNATION_ERRORS.INVALID_DATE);
    if (day > addDays(this.today(), RESIGNATION_LIMITS.MAX_DAYS_AHEAD)) {
      throw new BadRequestException(RESIGNATION_ERRORS.LAST_DAY_TOO_FAR);
    }
  }

  // ==================== Notice ====================

  /** From the accepted offer of a recruited employee, else the configured company notice. */
  private async noticeFor(user: UserEntity, on: string = this.today()): Promise<NoticeTerms> {
    const joining = await this.dataSource
      .getRepository(ApplicationJoiningEntity)
      .findOne({ where: { userId: user.id }, order: { createdAt: 'DESC' } });
    const offer = joining
      ? await this.dataSource
          .getRepository(ApplicationOfferEntity)
          .findOne({ where: { id: joining.offerId } })
      : null;
    return offer
      ? offerNoticeTerms({ ...offer, joiningDate: this.toDay(offer.joiningDate) }, on)
      : defaultNoticeTerms(await this.noticePolicy(), user.employeeType);
  }

  private async noticePolicy(): Promise<NoticePolicy> {
    const value = await this.jobOpeningService.getConfigValue(
      CONFIGURATION_KEYS.NOTICE_AND_PROBATION,
    );
    if (validateNoticePolicy(value).length) {
      throw new BadRequestException(RESIGNATION_ERRORS.NOTICE_NOT_SET);
    }
    return value as NoticePolicy;
  }

  // ==================== Letter ====================

  private async letterLink(resignation: ResignationEntity | null): Promise<ResignationLetterLink> {
    if (!resignation) throw new NotFoundException(RESIGNATION_ERRORS.NOT_FOUND);
    if (!this.hasLetter(resignation)) {
      throw new BadRequestException(RESIGNATION_ERRORS.NO_LETTER);
    }
    return await this.letterService.link(await this.ensureLetter(resignation));
  }

  private hasLetter({ type, status }: ResignationEntity): boolean {
    return type !== ExitType.TERMINATION && status === ResignationStatus.ACCEPTED;
  }

  /** The stored PDF of this issue, built the first time it is opened. */
  private async ensureLetter(resignation: ResignationEntity): Promise<string> {
    if (resignation.letterKey) return resignation.letterKey;
    const [user, labels] = await Promise.all([
      this.findEmployee(resignation.userId),
      this.jobOpeningService.getDesignationLabels(),
    ]);
    const key = await this.letterService.create(
      resignation,
      user,
      labels.get(user.designation) ?? user.designation ?? null,
    );
    // Only if HR changed nothing meanwhile; otherwise the next view builds the new one.
    await this.repository.update(
      { id: resignation.id, issueNumber: resignation.issueNumber },
      { letterKey: key },
    );
    return key;
  }

  // ==================== Views ====================

  private async toHrViews(
    resignations: ResignationEntity[],
    viewerId: string,
  ): Promise<HrResignationView[]> {
    if (!resignations.length) return [];
    const [names, labels, settled] = await Promise.all([
      this.actorNames(resignations),
      this.jobOpeningService.getDesignationLabels(),
      this.settledResignationIds(resignations),
    ]);
    return resignations.map((item) => {
      const employee = this.toEmployee(item.user, labels);
      const isOpen = item.userId !== viewerId;
      const isAccepted = item.status === ResignationStatus.ACCEPTED;
      const isSettled = isAccepted && settled.has(item.id);
      return {
        ...this.toView(item, names),
        employee,
        canDecide: isOpen && item.status === ResignationStatus.SUBMITTED,
        canChange: isOpen && employee.isActive && isAccepted && !isSettled,
        isSettled,
      };
    });
  }

  /** Exits whose settlement is closed. */
  private async settledResignationIds(resignations: ResignationEntity[]): Promise<Set<string>> {
    const settlements = await this.dataSource.getRepository(FinalSettlementEntity).find({
      select: ['id', 'resignationId'],
      where: {
        resignationId: In(resignations.map((item) => item.id)),
        status: FinalSettlementStatus.CLOSED,
      },
    });
    return new Set(settlements.map((settlement) => settlement.resignationId as string));
  }

  private toView(item: ResignationEntity, names: Map<string, string>): ResignationView {
    const submittedOn = this.toDay(item.submittedOn);
    const requestedLastDate = this.toDay(item.requestedLastDate);
    const lastWorkingDate = item.lastWorkingDate ? this.toDay(item.lastWorkingDate) : null;
    const lastDay = lastWorkingDate ?? requestedLastDate;
    return {
      id: item.id,
      type: item.type,
      status: item.status,
      reason: item.reason,
      note: item.note,
      submittedOn,
      requestedLastDate,
      noticeDays: item.noticeDays,
      noticeEndDate: addDays(submittedOn, item.noticeDays),
      lastWorkingDate,
      shortNoticeDays: shortNoticeDays(submittedOn, lastDay, item.noticeDays),
      shortNoticeAction: item.shortNoticeAction,
      hasLetter: this.hasLetter(item),
      events: (item.events ?? []).map(({ by, ...event }) => ({
        ...event,
        at: new Date(event.at),
        actorName: names.get(by) ?? '—',
        isEmployee: by === item.userId,
      })),
    };
  }

  private toEmployee(user: UserEntity, labels: Map<string, string>): ResignationEmployee {
    return {
      id: user.id,
      name: this.fullName(user),
      employeeCode: user.employeeId ?? null,
      designation: labels.get(user.designation) ?? user.designation ?? null,
      dateOfJoining: user.dateOfJoining ? this.toDay(user.dateOfJoining) : null,
      contactNumber: user.contactNumber ?? null,
      email: user.email,
      isActive: user.status === UserStatus.ACTIVE,
    };
  }

  private async actorNames(resignations: ResignationEntity[]): Promise<Map<string, string>> {
    const ids = [
      ...new Set(resignations.flatMap((item) => (item.events ?? []).map((event) => event.by))),
    ];
    if (!ids.length) return new Map();
    const users = await this.dataSource
      .getRepository(UserEntity)
      .find({ select: ['id', 'firstName', 'lastName'], where: { id: In(ids) }, withDeleted: true });
    return new Map(users.map((user) => [user.id, this.fullName(user)]));
  }

  // ==================== Notifications ====================

  private async notifyHr(employeeId: string, content: NotificationContent): Promise<void> {
    const recipients = await this.recipientsService.usersWithPermission(
      RESIGNATION_PERMISSIONS.MANAGE,
    );
    await this.notificationService.notify({
      userIds: recipients.filter((id) => id !== employeeId),
      createdBy: employeeId,
      ...content,
    });
  }

  private async notifyEmployee(
    userId: string,
    actorId: string,
    content: NotificationContent,
  ): Promise<void> {
    await this.notificationService.notify({ userIds: [userId], createdBy: actorId, ...content });
  }

  // ==================== Helpers ====================

  private event(
    kind: ResignationEventKind,
    by: string,
    note: string | null,
    lastWorkingDate: string | null = null,
  ): ResignationEventEntry {
    return { kind, at: new Date(), by, note, lastWorkingDate };
  }

  private withEvent(
    resignation: ResignationEntity,
    event: ResignationEventEntry,
  ): ResignationEventEntry[] {
    return [...(resignation.events ?? []), event];
  }

  /** Login-only accounts are not employees, so they cannot resign. */
  private async findEmployee(id: string): Promise<UserEntity> {
    const user = await this.dataSource
      .getRepository(UserEntity)
      .findOne({ where: { id, isSystemUser: false } });
    if (!user) throw new BadRequestException(RESIGNATION_ERRORS.NOT_EMPLOYEE);
    return user;
  }

  /** An active employee, not the actor, with no exit open. */
  private async findStaying(userId: string, actorId: string): Promise<UserEntity> {
    if (userId === actorId) throw new ForbiddenException(RESIGNATION_ERRORS.OWN_EXIT);
    const user = await this.findEmployee(userId);
    if (user.status !== UserStatus.ACTIVE) {
      throw new BadRequestException(RESIGNATION_ERRORS.NOT_EMPLOYEE);
    }
    const live = await this.repository.count({
      where: { userId, status: In([...LIVE_RESIGNATION_STATUSES]) },
    });
    if (live || user.lastWorkingDate) {
      throw new ConflictException(RESIGNATION_ERRORS.EMPLOYEE_LEAVING);
    }
    return user;
  }

  private async nameOf(userId: string): Promise<string> {
    const user = await this.dataSource.getRepository(UserEntity).findOne({ where: { id: userId } });
    return user ? this.fullName(user) : '—';
  }

  private fullName(user: Pick<UserEntity, 'firstName' | 'lastName'>): string {
    return `${user.firstName} ${user.lastName ?? ''}`.trim();
  }

  private today(): string {
    return this.dateTimeService.getTodayString();
  }

  /** A date column comes back as "YYYY-MM-DD" (or a Date with some drivers). */
  private toDay(value: string | Date): string {
    return this.dateTimeService.toDateString(value);
  }

  private isUniqueViolation(error: unknown): boolean {
    const { code, driverError } = (error ?? {}) as {
      code?: string;
      driverError?: { code?: string };
    };
    return code === POSTGRES_UNIQUE_VIOLATION || driverError?.code === POSTGRES_UNIQUE_VIOLATION;
  }
}
