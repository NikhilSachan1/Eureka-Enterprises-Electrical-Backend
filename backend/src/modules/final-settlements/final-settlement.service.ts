import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import { DateTimeService } from 'src/utils/datetime/datetime.service';
import { UtilityService } from 'src/utils/utility/utility.service';
import { EntrySourceType } from 'src/utils/master-constants/master-constants';
import { UserEntity } from '../users/entities/user.entity';
import { UserStatus } from '../users/constants/user.constants';
import { ResignationEntity } from '../resignations/entities/resignation.entity';
import { ResignationStatus } from '../resignations/constants/resignation.constants';
import { isCalendarDay, shortNoticeDays } from '../resignations/resignation.rules';
import { JobOpeningService } from '../job-openings/job-opening.service';
import { PayrollService } from '../payroll/payroll.service';
import { LeaveAccrualService } from '../leave-balances/leave-accrual.service';
import { LeaveLedgerService } from '../leave-balances/leave-ledger.service';
import {
  LEAVE_LEDGER_REASONS,
  LeaveLedgerEntryType,
} from '../leave-balances/constants/leave-ledger.constants';
import { ExpenseTrackerEntity } from '../expense-tracker/entities/expense-tracker.entity';
import { FuelExpenseEntity } from '../fuel-expense/entities/fuel-expense.entity';
import {
  ApprovalStatus,
  ExpenseEntryType,
  TransactionType,
} from '../expense-tracker/constants/expense-tracker.constants';
import { FinalSettlementEntity } from './entities/final-settlement.entity';
import { FinalSettlementCalculatorService } from './final-settlement-calculator.service';
import { FinalSettlementDocumentService } from './final-settlement-document.service';
import {
  CancelFinalSettlementDto,
  FinalSettlementNoteDto,
  GetFinalSettlementDto,
  SettleLedgerDto,
  StartFinalSettlementDto,
} from './dto';
import {
  ExitType,
  FINAL_SETTLEMENT_ERRORS,
  FINAL_SETTLEMENT_RESPONSES,
  FINAL_SETTLEMENT_SORT_COLUMNS,
  FinalSettlementEventKind,
  FinalSettlementStatus,
  POSTGRES_UNIQUE_VIOLATION,
  SETTLEMENT_ENTRY_CATEGORY,
  SETTLEMENT_ENTRY_EFFECT,
  SETTLEMENT_ENTRY_FOR_EMPLOYEE,
  SETTLEMENT_LEDGER_ENTRY,
  ClearanceItem,
  SettlementEntryKind,
  SettlementLedger,
  SettlementLineKind,
  SettlementPayslipState,
} from './constants/final-settlement.constants';
import {
  buildBankAccountQuery,
  buildSettlementCandidatesQuery,
} from './queries/final-settlement.queries';
import {
  ClearanceCheck,
  FinalSettlementDetails,
  FinalSettlementEventEntry,
  FinalSettlementView,
  OwnSettlementView,
  SettlementCalculation,
  SettlementCandidate,
  SettlementDocumentLink,
  SettlementEntry,
  SettlementLeave,
  SettlementReadiness,
} from './final-settlement.types';
import { formatMoney } from './final-settlement.rules';
import { NotificationService } from '../notifications/notification.service';
import { NotificationEvents } from '../notifications/notification.events';

/**
 * Full and final settlement: a draft starts by itself when a resignation is accepted or an employee
 * is terminated, and follows changes to the exit. Every amount is settled where it belongs: the last
 * salary through payroll, leave and notice as entries on the expense ledger, and the expense and
 * fuel ledgers with a payment each. Once all of that is done HR closes it: the employee is archived
 * and the letters are issued.
 */
@Injectable()
export class FinalSettlementService {
  private readonly logger = new Logger(FinalSettlementService.name);

  constructor(
    @InjectRepository(FinalSettlementEntity)
    private readonly repository: Repository<FinalSettlementEntity>,
    private readonly dataSource: DataSource,
    private readonly calculator: FinalSettlementCalculatorService,
    private readonly documentService: FinalSettlementDocumentService,
    private readonly payrollService: PayrollService,
    private readonly leaveAccrualService: LeaveAccrualService,
    private readonly leaveLedgerService: LeaveLedgerService,
    private readonly jobOpeningService: JobOpeningService,
    private readonly dateTimeService: DateTimeService,
    private readonly utilityService: UtilityService,
    private readonly notificationService: NotificationService,
  ) {}

  // ==================== Reading ====================

  async findAll(query: GetFinalSettlementDto, viewerId: string) {
    const { page, pageSize, sortField, sortOrder, search, status, exitType } = query;
    const builder = this.repository
      .createQueryBuilder('settlement')
      .innerJoinAndSelect('settlement.user', 'user')
      .leftJoinAndSelect('settlement.resignation', 'resignation');
    if (status) builder.andWhere('settlement.status = :status', { status });
    if (exitType) builder.andWhere('settlement.exitType = :exitType', { exitType });
    if (search?.trim()) {
      builder.andWhere(
        `(CONCAT(user.firstName, ' ', user.lastName) ILIKE :search OR user.employeeId ILIKE :search)`,
        { search: `%${search.trim()}%` },
      );
    }
    const [records, total] = await builder
      .orderBy(
        FINAL_SETTLEMENT_SORT_COLUMNS[sortField] ?? FINAL_SETTLEMENT_SORT_COLUMNS.createdAt,
        sortOrder === 'ASC' ? 'ASC' : 'DESC',
      )
      .addOrderBy('settlement.id', 'ASC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();
    return this.utilityService.listResponse(await this.toViews(records, viewerId), total);
  }

  async findOne(id: string, viewerId: string): Promise<FinalSettlementView> {
    return (await this.toViews([await this.findWithRelations(id)], viewerId))[0];
  }

  /** What is behind the settlement: the items still open, one by one, and the exit month's days. */
  async details(id: string): Promise<FinalSettlementDetails> {
    const { userId, user, status, lastWorkingDate } = await this.findWithRelations(id);
    const lastDay = this.toDay(lastWorkingDate);
    if (status !== FinalSettlementStatus.DRAFT) return { openItems: null, attendance: [] };
    const [openItems, attendance, isPaid] = await Promise.all([
      this.calculator.openItems(userId, lastDay),
      this.calculator.attendance(
        userId,
        user.dateOfJoining ? this.toDay(user.dateOfJoining) : null,
        lastDay,
        this.today(),
      ),
      this.calculator.isExitMonthPaid(userId, lastDay),
    ]);
    return { openItems, attendance: isPaid ? [] : attendance };
  }

  /** The employee's own settlement, live while it is open; null when there is none. */
  async ownOf(userId: string): Promise<OwnSettlementView | null> {
    // The latest: one who rejoined and left again has the closed one of the first exit too.
    const settlement = await this.repository.findOne({
      where: { userId, status: Not(FinalSettlementStatus.CANCELLED) },
      order: { createdAt: 'DESC' },
    });
    if (!settlement) return null;
    const { status } = settlement;
    const lastWorkingDate = this.toDay(settlement.lastWorkingDate);
    const [calculation, openItems] =
      status === FinalSettlementStatus.DRAFT
        ? await Promise.all([
            this.liveCalculation(settlement, lastWorkingDate),
            this.calculator.openItems(userId, lastWorkingDate),
          ])
        : [settlement.calculation, null];
    const names = await this.actorNames([settlement]);
    const added = (settlement.events ?? []).filter(
      ({ kind }) => kind === FinalSettlementEventKind.ADDED_TO_EXPENSE,
    );
    return {
      status,
      // What is on their expenses already, with who added it and when; a rejected one is gone.
      entries: (calculation.work?.entries ?? [])
        .filter(({ isAdded }) => isAdded)
        .map(({ kind, label, detail, amount }) => {
          const event = [...added]
            .reverse()
            .find(({ note }) => note?.split('\n').includes(`${label}: ${detail}`));
          return {
            kind,
            label,
            detail,
            amount,
            addedAt: event?.at ? new Date(event.at).toISOString() : null,
            addedBy: event?.by ? names.get(event.by) ?? null : null,
          };
        }),
      assets: (openItems?.ASSETS ?? []).map(({ id, name, assetCode }) => ({ id, name, assetCode })),
      vehicles: (openItems?.VEHICLES ?? []).map(({ id, registrationNo }) => ({
        id,
        registrationNo,
      })),
    };
  }

  /** Employees who are leaving and have no settlement yet. */
  async candidates(): Promise<SettlementCandidate[]> {
    const { query, params } = buildSettlementCandidatesQuery();
    return (await this.dataSource.query(query, params)) as SettlementCandidate[];
  }

  // ==================== Starting ====================

  /**
   * For an employee whose exit is recorded. Runs by itself after an acceptance or a termination;
   * HR uses it when that was not possible, or after cancelling the draft.
   */
  async start(dto: StartFinalSettlementDto, actorId: string) {
    this.assertNotOwn(dto.userId, actorId);
    const user = await this.findEmployee(dto.userId);
    if (!user.lastWorkingDate) throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.NO_LAST_DAY);
    const resignation = await this.acceptedResignation(user.id);
    const lastWorkingDate = this.toDay(user.lastWorkingDate);
    const calculation = await this.calculator.calculate(
      null,
      user.id,
      lastWorkingDate,
      resignation,
      false,
    );
    const exitType = resignation?.type ?? ExitType.TERMINATION;
    const exitNote = exitType === ExitType.TERMINATION ? resignation?.note ?? null : null;
    await this.create({
      userId: user.id,
      exitType,
      resignationId: resignation?.id ?? null,
      exitNote,
      lastWorkingDate,
      calculation,
      actorId,
      note: exitNote,
    });
    return { message: FINAL_SETTLEMENT_RESPONSES.STARTED };
  }

  // ==================== Draft ====================

  /**
   * After a resignation is accepted or its terms change: the draft follows it, or one starts.
   * The resignation is already saved, so a problem (e.g. no salary structure) is returned as text
   * instead of thrown; null when the draft is ready.
   */
  async syncWithResignation(userId: string, actorId: string): Promise<string | null> {
    try {
      // Only an open draft follows; a closed one belongs to an exit that already ended.
      const live = await this.repository.findOne({
        where: { userId, status: FinalSettlementStatus.DRAFT },
      });
      if (live) await this.followExit(live, actorId);
      else await this.start({ userId }, actorId);
      return null;
    } catch (error) {
      this.logger.warn(`Settlement draft of ${userId} not updated: ${(error as Error)?.message}`);
      return error instanceof HttpException
        ? error.message
        : FINAL_SETTLEMENT_ERRORS.CALCULATION_FAILED;
    }
  }

  /** The resignation was cancelled: its draft goes with it, in the same transaction. */
  async cancelDraftOf(
    em: EntityManager,
    userId: string,
    actorId: string,
    reason: string,
  ): Promise<void> {
    const draft = await em
      .getRepository(FinalSettlementEntity)
      .findOne({ where: { userId, status: FinalSettlementStatus.DRAFT } });
    if (draft) await this.markCancelled(em, draft, actorId, reason);
  }

  private async followExit(settlement: FinalSettlementEntity, actorId: string): Promise<void> {
    const { id } = settlement;
    this.assertDraft(settlement);
    const user = await this.findEmployee(settlement.userId);
    if (!user.lastWorkingDate) throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.NO_LAST_DAY);
    const lastWorkingDate = this.toDay(user.lastWorkingDate);
    const resignation = await this.acceptedResignation(user.id);
    const calculation = await this.calculator.calculate(
      id,
      user.id,
      lastWorkingDate,
      resignation,
      false,
    );
    await this.dataSource.transaction(async (em) => {
      const item = await this.lockDraft(em, settlement);
      const event = this.event(
        FinalSettlementEventKind.RECALCULATED,
        actorId,
        null,
        calculation.netAmount,
      );
      await em.getRepository(FinalSettlementEntity).update(
        { id },
        {
          lastWorkingDate,
          resignationId: resignation?.id ?? item.resignationId,
          calculation,
          netAmount: calculation.netAmount,
          updatedBy: actorId,
          events: this.withEvent(item, event),
        },
      );
    });
  }

  /** Only this draft goes; the exit itself is cancelled on the resignation record. */
  async cancel(id: string, dto: CancelFinalSettlementDto, actorId: string) {
    await this.dataSource.transaction(async (em) => {
      const item = await this.lock(em, id);
      this.assertNotOwn(item.userId, actorId);
      this.assertDraft(item);
      await this.markCancelled(em, item, actorId, dto.reason);
    });
    return { message: FINAL_SETTLEMENT_RESPONSES.CANCELLED };
  }

  private async markCancelled(
    em: EntityManager,
    settlement: FinalSettlementEntity,
    actorId: string,
    reason: string,
  ): Promise<void> {
    const rows = await this.calculator.settlementRows(settlement.userId, settlement.id, em);
    if (rows.length) throw new ConflictException(FINAL_SETTLEMENT_ERRORS.HAS_ENTRIES);
    await em.getRepository(FinalSettlementEntity).update(
      { id: settlement.id },
      {
        status: FinalSettlementStatus.CANCELLED,
        updatedBy: actorId,
        events: this.withEvent(
          settlement,
          this.event(FinalSettlementEventKind.CANCELLED, actorId, reason, null),
        ),
      },
    );
  }

  // ==================== Settling ====================

  /** The exit month's payslip, up to the last working day. It is approved and paid in payroll. */
  async makePayslip(id: string, actorId: string) {
    const { settlement, user, lastWorkingDate, resignation } = await this.readyToSettle(
      id,
      actorId,
    );
    // Decided now, so the payslip does not have to be made again.
    await this.assertClear(user.id, lastWorkingDate, [
      ClearanceItem.PENDING_LEAVES,
      ClearanceItem.PENDING_ATTENDANCE,
    ]);
    const { work } = await this.calculator.calculate(
      id,
      user.id,
      lastWorkingDate,
      resignation,
      false,
    );
    if (work.payslip.state !== SettlementPayslipState.NOT_MADE) {
      throw new ConflictException(FINAL_SETTLEMENT_ERRORS.PAYSLIP_EXISTS);
    }
    const payslip = await this.payrollService.generateForUser(
      user.id,
      Number(lastWorkingDate.slice(5, 7)),
      Number(lastWorkingDate.slice(0, 4)),
      actorId,
    );
    await this.dataSource.transaction(async (em) => {
      const item = await this.lock(em, settlement.id);
      await this.addEvent(
        em,
        item,
        this.event(
          FinalSettlementEventKind.PAYSLIP_MADE,
          actorId,
          null,
          Number(payslip.netPayable),
        ),
      );
    });
    return { message: FINAL_SETTLEMENT_RESPONSES.PAYSLIP_MADE };
  }

  /**
   * The leave left, the notice to recover or a salary correction, each on its own, becomes an
   * approved entry on the expense ledger. Leave also goes out of the balance, so it can never be
   * taken or paid again.
   */
  async addToExpense(id: string, kind: SettlementEntryKind, actorId: string) {
    const { settlement, user, lastWorkingDate, resignation } = await this.readyToSettle(
      id,
      actorId,
    );
    await this.assertClear(user.id, lastWorkingDate, [
      ClearanceItem.PENDING_LEAVES,
      ClearanceItem.PENDING_ATTENDANCE,
    ]);
    // Refuses attendance that is not final before the leave balance is touched.
    await this.calculator.calculate(id, user.id, lastWorkingDate, resignation, true);
    // The exit month's leave is settled now, as the month-end run would, so the balance is final.
    // It can change the pay days too, but never the notice.
    if (kind !== SettlementLineKind.NOTICE) {
      await this.leaveAccrualService.settleForExit(user.id, lastWorkingDate);
    }
    const calculation = await this.calculator.calculate(
      id,
      user.id,
      lastWorkingDate,
      resignation,
      true,
    );
    const entries = calculation.work.entries.filter(
      (entry) => entry.kind === kind && !entry.isAdded,
    );
    if (!entries.length) throw new ConflictException(FINAL_SETTLEMENT_ERRORS.NOTHING_TO_ADD);

    await this.dataSource.transaction(async (em) => {
      const item = await this.lockDraft(em, settlement);
      if (resignation) await this.assertSameTerms(em, resignation);
      for (const entry of entries) {
        const expenseId = await this.saveEntry(em, item, entry, actorId);
        if (entry.leave) await this.payOutLeave(em, item, entry.leave, expenseId, actorId);
      }
      await this.addEvent(
        em,
        item,
        this.event(
          FinalSettlementEventKind.ADDED_TO_EXPENSE,
          actorId,
          entries.map(({ label, detail }) => `${label}: ${detail}`).join('\n'),
          entries.reduce((sum, { amount }) => sum + amount, 0),
        ),
      );
    });
    await this.notifyEntryAdded(settlement, kind, entries, actorId);
    return { message: FINAL_SETTLEMENT_RESPONSES.ADDED_TO_EXPENSE };
  }

  /** The employee learns what went on their expenses. A failure here does not undo the entry. */
  private async notifyEntryAdded(
    settlement: FinalSettlementEntity,
    kind: SettlementEntryKind,
    entries: SettlementEntry[],
    actorId: string,
  ): Promise<void> {
    try {
      const amount = entries.reduce((sum, item) => sum + item.amount, 0);
      const names = await this.actorNames([{ events: [{ by: actorId }] } as FinalSettlementEntity]);
      await this.notificationService.notify({
        userIds: [settlement.userId],
        createdBy: actorId,
        ...NotificationEvents.settlementEntryAdded({
          settlementId: settlement.id,
          byName: names.get(actorId) ?? 'HR',
          what: SETTLEMENT_ENTRY_FOR_EMPLOYEE[kind](formatMoney(Math.abs(amount))),
          effect: amount > 0 ? SETTLEMENT_ENTRY_EFFECT.PAY : SETTLEMENT_ENTRY_EFFECT.RECOVER,
        }),
      });
    } catch (error) {
      this.logger.warn(
        `Employee of settlement ${settlement.id} not told: ${(error as Error)?.message}`,
      );
    }
  }

  /** Linked to its expense entry, so rejecting that one gives exactly this leave back. */
  private async payOutLeave(
    em: EntityManager,
    settlement: FinalSettlementEntity,
    leave: SettlementLeave,
    expenseId: string,
    actorId: string,
  ): Promise<void> {
    await this.leaveLedgerService.post(
      {
        userId: settlement.userId,
        leaveCategory: leave.leaveCategory,
        financialYear: leave.financialYear,
        entryType: LeaveLedgerEntryType.EXIT_ENCASHMENT,
        days: -leave.days,
        reason: LEAVE_LEDGER_REASONS.EXIT_ENCASHMENT,
        metadata: { finalSettlementId: settlement.id, expenseId },
        createdBy: actorId,
      },
      em,
    );
  }

  private async saveEntry(
    em: EntityManager,
    settlement: FinalSettlementEntity,
    { kind, detail, amount }: SettlementEntry,
    actorId: string,
  ): Promise<string> {
    const { id } = await em.getRepository(ExpenseTrackerEntity).save({
      ...this.ledgerRow(settlement, actorId),
      category: SETTLEMENT_ENTRY_CATEGORY[kind],
      description: detail,
      amount: Math.abs(amount),
      expenseDate: this.startOf(this.today()),
      // The company owes a debit; a credit is a charge on the employee.
      transactionType: amount > 0 ? TransactionType.DEBIT : TransactionType.CREDIT,
      expenseEntryType: amount > 0 ? ExpenseEntryType.FORCED : ExpenseEntryType.PENALTY,
    });
    return id;
  }

  /**
   * Brings the expense or fuel ledger to 0 with one row: a credit when the company pays what it
   * owes, a debit when the employee gives money back.
   */
  async settleLedger(id: string, ledger: SettlementLedger, dto: SettleLedgerDto, actorId: string) {
    const settlement = await this.findWithRelations(id);
    this.assertNotOwn(settlement.userId, actorId);
    this.assertDraft(settlement);
    const user = await this.findEmployee(settlement.userId);
    const lastWorkingDate = this.toDay(settlement.lastWorkingDate);
    const accountLabel = await this.accountLabel(dto.paidFromAccountId);
    if (!accountLabel) throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.ACCOUNT_NOT_FOUND);
    if (!isCalendarDay(dto.paidOn)) {
      throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.INVALID_DATE);
    }
    if (dto.paidOn > this.today()) {
      throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.PAID_ON_IN_FUTURE);
    }

    const isExpense = ledger === SettlementLedger.EXPENSE;
    await this.assertClear(user.id, lastWorkingDate, [
      isExpense ? ClearanceItem.PENDING_EXPENSES : ClearanceItem.PENDING_FUEL,
    ]);
    if (isExpense) {
      const resignation = await this.acceptedResignation(user.id);
      const { work } = await this.calculator.calculate(
        id,
        user.id,
        lastWorkingDate,
        resignation,
        false,
      );
      this.assertEntriesAdded(work.entries);
    }

    await this.dataSource.transaction(async (em) => {
      const item = await this.lockDraft(em, settlement);
      const balances = await this.calculator.ledgerBalances(user.id, id, em);
      const due = isExpense ? balances.expenseBalance : balances.fuelBalance;
      if (!due) throw new ConflictException(FINAL_SETTLEMENT_ERRORS.NOTHING_DUE);
      if (due !== dto.amount) {
        throw new ConflictException(FINAL_SETTLEMENT_ERRORS.BALANCE_CHANGED);
      }
      const row = {
        ...this.ledgerRow(item, actorId),
        description: SETTLEMENT_LEDGER_ENTRY.DESCRIPTION,
        transactionType: due > 0 ? TransactionType.CREDIT : TransactionType.DEBIT,
        expenseEntryType: ExpenseEntryType.FORCED,
        paidFromAccountId: dto.paidFromAccountId,
      };
      if (isExpense) {
        await em.getRepository(ExpenseTrackerEntity).save({
          ...row,
          category: SETTLEMENT_LEDGER_ENTRY.EXPENSE_CATEGORY,
          amount: Math.abs(due),
          expenseDate: this.startOf(dto.paidOn),
        });
      } else {
        await em.getRepository(FuelExpenseEntity).save({
          ...row,
          fuelAmount: Math.abs(due),
          fillDate: this.startOf(dto.paidOn),
          versionNumber: 1,
        });
      }
      const payment = `${accountLabel}, ${this.documentService.formatDay(dto.paidOn)}`;
      await this.addEvent(
        em,
        item,
        this.event(
          isExpense
            ? FinalSettlementEventKind.EXPENSE_SETTLED
            : FinalSettlementEventKind.FUEL_SETTLED,
          actorId,
          dto.note ? `${payment}\n${dto.note}` : payment,
          due,
        ),
      );
    });
    return { message: FINAL_SETTLEMENT_RESPONSES.LEDGER_SETTLED };
  }

  /** What every row a settlement makes on a ledger has in common. */
  private ledgerRow(settlement: FinalSettlementEntity, actorId: string) {
    return {
      userId: settlement.userId,
      isActive: true,
      approvalStatus: ApprovalStatus.APPROVED,
      approvalAt: new Date(),
      approvalBy: actorId,
      approvalReason: SETTLEMENT_LEDGER_ENTRY.APPROVAL_REASON,
      entrySourceType: EntrySourceType.WEB,
      paymentMode: SETTLEMENT_LEDGER_ENTRY.PAYMENT_MODE,
      transactionId: settlement.id,
      createdBy: actorId,
    };
  }

  // ==================== Closing ====================

  /** Everything is returned, decided and settled: the employee is archived. */
  async close(id: string, dto: FinalSettlementNoteDto, actorId: string) {
    const { settlement, user, lastWorkingDate, resignation } = await this.readyToSettle(
      id,
      actorId,
    );
    const clearance = await this.assertClear(user.id, lastWorkingDate);
    const calculation = await this.calculator.calculate(
      id,
      user.id,
      lastWorkingDate,
      resignation,
      true,
    );
    this.assertSettled(calculation);

    await this.dataSource.transaction(async (em) => {
      const item = await this.lockDraft(em, settlement);
      if (resignation) await this.assertSameTerms(em, resignation);
      const event = this.event(
        FinalSettlementEventKind.CLOSED,
        actorId,
        dto.note || null,
        calculation.netAmount,
      );
      await em.getRepository(FinalSettlementEntity).update(
        { id },
        {
          status: FinalSettlementStatus.CLOSED,
          calculation,
          netAmount: calculation.netAmount,
          clearance,
          closedAt: event.at,
          closedBy: actorId,
          updatedBy: actorId,
          events: this.withEvent(item, event),
        },
      );
      await em
        .getRepository(UserEntity)
        .update({ id: user.id }, { status: UserStatus.ARCHIVED, updatedBy: actorId });
    });
    return { message: FINAL_SETTLEMENT_RESPONSES.CLOSED };
  }

  private assertEntriesAdded(entries: SettlementEntry[]): void {
    const labels = entries.filter(({ isAdded }) => !isAdded).map(({ label }) => label);
    if (!labels.length) return;
    throw new BadRequestException(
      FINAL_SETTLEMENT_ERRORS.ADD_ENTRIES_FIRST.replace('{items}', labels.join(', ')),
    );
  }

  private assertSettled({ work }: SettlementCalculation): void {
    if (work.payslip.state !== SettlementPayslipState.PAID) {
      throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.PAYSLIP_NOT_PAID);
    }
    this.assertEntriesAdded(work.entries);
    const [ledger, amount] = work.expenseBalance
      ? [SettlementLedger.EXPENSE, work.expenseBalance]
      : [SettlementLedger.FUEL, work.fuelBalance];
    if (amount) {
      throw new BadRequestException(
        FINAL_SETTLEMENT_ERRORS.LEDGER_NOT_SETTLED.replace('{ledger}', ledger).replace(
          '{amount}',
          () => formatMoney(amount),
        ),
      );
    }
  }

  // ==================== Documents ====================

  /** The relieving letter, built the first time it is opened. */
  async relievingLetter(id: string): Promise<SettlementDocumentLink> {
    const settlement = await this.findWithRelations(id);
    if (settlement.status !== FinalSettlementStatus.CLOSED) {
      throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.NOT_CLOSED);
    }
    let key = settlement.relievingLetterKey;
    if (!key) {
      const labels = await this.jobOpeningService.getDesignationLabels();
      const { user } = settlement;
      key = await this.documentService.create(
        settlement,
        user,
        labels.get(user.designation) ?? user.designation ?? null,
      );
      await this.repository.update({ id }, { relievingLetterKey: key });
    }
    return await this.documentService.link(key);
  }

  // ==================== Saving ====================

  private async create(
    input: {
      userId: string;
      exitType: ExitType;
      resignationId: string | null;
      exitNote: string | null;
      lastWorkingDate: string;
      calculation: SettlementCalculation;
      actorId: string;
      note: string | null;
    },
    em: EntityManager = this.dataSource.manager,
  ): Promise<FinalSettlementEntity> {
    const repository = em.getRepository(FinalSettlementEntity);
    try {
      return await repository.save(
        repository.create({
          userId: input.userId,
          status: FinalSettlementStatus.DRAFT,
          exitType: input.exitType,
          resignationId: input.resignationId,
          exitNote: input.exitNote,
          lastWorkingDate: input.lastWorkingDate,
          calculation: input.calculation,
          netAmount: input.calculation.netAmount,
          createdBy: input.actorId,
          events: [
            this.event(
              FinalSettlementEventKind.STARTED,
              input.actorId,
              input.note,
              input.calculation.netAmount,
            ),
          ],
        }),
      );
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(FINAL_SETTLEMENT_ERRORS.ALREADY_STARTED);
      }
      throw error;
    }
  }

  private async lock(em: EntityManager, id: string): Promise<FinalSettlementEntity> {
    const settlement = await em
      .getRepository(FinalSettlementEntity)
      .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!settlement) throw new NotFoundException(FINAL_SETTLEMENT_ERRORS.NOT_FOUND);
    return settlement;
  }

  /** Still a draft, and nothing was done on it since `seen` was read. */
  private async lockDraft(
    em: EntityManager,
    seen: FinalSettlementEntity,
  ): Promise<FinalSettlementEntity> {
    const item = await this.lock(em, seen.id);
    this.assertDraft(item);
    if ((item.events ?? []).length !== (seen.events ?? []).length) {
      throw new ConflictException(FINAL_SETTLEMENT_ERRORS.CHANGED);
    }
    return item;
  }

  private async addEvent(
    em: EntityManager,
    settlement: FinalSettlementEntity,
    event: FinalSettlementEventEntry,
  ): Promise<void> {
    await em
      .getRepository(FinalSettlementEntity)
      .update(
        { id: settlement.id },
        { updatedBy: event.by, events: this.withEvent(settlement, event) },
      );
  }

  private async findWithRelations(id: string): Promise<FinalSettlementEntity> {
    const settlement = await this.repository.findOne({
      where: { id },
      relations: ['user', 'resignation'],
    });
    if (!settlement) throw new NotFoundException(FINAL_SETTLEMENT_ERRORS.NOT_FOUND);
    return settlement;
  }

  // ==================== Rules ====================

  private assertDraft(settlement: FinalSettlementEntity): void {
    if (settlement.status !== FinalSettlementStatus.DRAFT) {
      throw new ConflictException(FINAL_SETTLEMENT_ERRORS.NOT_DRAFT);
    }
  }

  /** An open settlement of somebody else, on or after the last working day. */
  private async readyToSettle(id: string, actorId: string): Promise<SettlementReadiness> {
    const settlement = await this.findWithRelations(id);
    this.assertNotOwn(settlement.userId, actorId);
    this.assertDraft(settlement);
    const user = await this.findEmployee(settlement.userId);
    if (!user.lastWorkingDate) throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.NO_LAST_DAY);
    const lastWorkingDate = this.toDay(user.lastWorkingDate);
    if (lastWorkingDate !== this.toDay(settlement.lastWorkingDate)) {
      throw new ConflictException(FINAL_SETTLEMENT_ERRORS.RESIGNATION_CHANGED);
    }
    if (lastWorkingDate > this.today()) {
      throw new BadRequestException(
        FINAL_SETTLEMENT_ERRORS.LAST_DAY_NOT_REACHED.replace(
          '{day}',
          this.documentService.formatDay(lastWorkingDate),
        ),
      );
    }
    const resignation = await this.acceptedResignation(user.id);
    return { settlement, user, lastWorkingDate, resignation };
  }

  /** Nothing of these items may be open; every item when none is given. */
  private async assertClear(
    userId: string,
    lastWorkingDate: string,
    items: ClearanceItem[] = Object.values(ClearanceItem),
  ): Promise<ClearanceCheck[]> {
    const clearance = await this.calculator.clearance(userId, lastWorkingDate);
    const open = clearance.filter(({ item, open: count }) => count > 0 && items.includes(item));
    if (open.length) {
      throw new BadRequestException(
        FINAL_SETTLEMENT_ERRORS.NOT_CLEARED.replace(
          '{items}',
          open.map((check) => `${check.label} (${check.open} open)`).join(', '),
        ),
      );
    }
    return clearance;
  }

  /** HR can change the exit while it is open: the amounts must not come from older terms. */
  private async assertSameTerms(em: EntityManager, used: ResignationEntity): Promise<void> {
    const current = await em
      .getRepository(ResignationEntity)
      .findOne({ where: { id: used.id, status: ResignationStatus.ACCEPTED } });
    if (current?.issueNumber !== used.issueNumber) {
      throw new ConflictException(FINAL_SETTLEMENT_ERRORS.RESIGNATION_CHANGED);
    }
  }

  private assertNotOwn(userId: string, actorId: string): void {
    if (userId === actorId) throw new ForbiddenException(FINAL_SETTLEMENT_ERRORS.OWN_SETTLEMENT);
  }

  /** Login-only accounts are not employees. */
  private async findEmployee(id: string): Promise<UserEntity> {
    const user = await this.dataSource
      .getRepository(UserEntity)
      .findOne({ where: { id, isSystemUser: false } });
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new BadRequestException(FINAL_SETTLEMENT_ERRORS.NOT_EMPLOYEE);
    }
    return user;
  }

  private async acceptedResignation(userId: string): Promise<ResignationEntity | null> {
    return await this.dataSource
      .getRepository(ResignationEntity)
      .findOne({ where: { userId, status: ResignationStatus.ACCEPTED } });
  }

  // ==================== Views ====================

  private async toViews(
    settlements: FinalSettlementEntity[],
    viewerId: string,
  ): Promise<FinalSettlementView[]> {
    if (!settlements.length) return [];
    const [names, labels] = await Promise.all([
      this.actorNames(settlements),
      this.jobOpeningService.getDesignationLabels(),
    ]);
    return await Promise.all(
      settlements.map(async (item) => {
        const isDraft = item.status === FinalSettlementStatus.DRAFT;
        const canSettle = isDraft && item.userId !== viewerId;
        const { user, resignation } = item;
        const lastWorkingDate = this.toDay(item.lastWorkingDate);
        const [clearance, calculation] = isDraft
          ? await Promise.all([
              this.calculator.clearance(item.userId, lastWorkingDate),
              this.liveCalculation(item, lastWorkingDate),
            ])
          : [item.clearance ?? [], item.calculation];
        return {
          id: item.id,
          status: item.status,
          exitType: item.exitType,
          exitNote: item.exitNote,
          lastWorkingDate,
          netAmount: calculation.netAmount,
          calculation,
          employee: {
            id: user.id,
            name: this.fullName(user),
            employeeCode: user.employeeId ?? null,
            designation: labels.get(user.designation) ?? user.designation ?? null,
            dateOfJoining: user.dateOfJoining ? this.toDay(user.dateOfJoining) : null,
            isActive: user.status === UserStatus.ACTIVE,
          },
          resignation: resignation
            ? {
                id: resignation.id,
                submittedOn: this.toDay(resignation.submittedOn),
                noticeDays: resignation.noticeDays,
                shortNoticeDays: shortNoticeDays(
                  this.toDay(resignation.submittedOn),
                  lastWorkingDate,
                  resignation.noticeDays,
                ),
                shortNoticeAction: resignation.shortNoticeAction,
              }
            : null,
          closedOn: item.closedAt ? this.toDay(item.closedAt) : null,
          clearance,
          isCleared: clearance.every((check) => check.open === 0),
          events: (item.events ?? []).map(({ by, ...event }) => ({
            ...event,
            at: new Date(event.at),
            actorName: names.get(by) ?? '—',
          })),
          canSettle,
          canCancel: canSettle && !calculation.work?.hasRows,
          hasDocuments: item.status === FinalSettlementStatus.CLOSED,
        };
      }),
    );
  }

  /** An open settlement always shows the figures of now; the last known ones if that fails. */
  private async liveCalculation(
    settlement: FinalSettlementEntity,
    lastWorkingDate: string,
  ): Promise<SettlementCalculation> {
    try {
      return await this.calculator.calculate(
        settlement.id,
        settlement.userId,
        lastWorkingDate,
        await this.acceptedResignation(settlement.userId),
        false,
      );
    } catch (error) {
      this.logger.warn(`Settlement ${settlement.id} not calculated: ${(error as Error)?.message}`);
      return settlement.calculation;
    }
  }

  private async actorNames(settlements: FinalSettlementEntity[]): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        settlements.flatMap((item) => (item.events ?? []).map((event) => event.by).filter(Boolean)),
      ),
    ];
    if (!ids.length) return new Map();
    const users = await this.dataSource
      .getRepository(UserEntity)
      .find({ select: ['id', 'firstName', 'lastName'], where: { id: In(ids) }, withDeleted: true });
    return new Map(users.map((user) => [user.id, this.fullName(user)]));
  }

  /** "HDFC Current A/c (A/c ••1234)"; null when the account is unknown or inactive. */
  private async accountLabel(accountId: string | null): Promise<string | null> {
    if (!accountId) return null;
    const { query, params } = buildBankAccountQuery(accountId);
    const [account] = (await this.dataSource.query(query, params)) as {
      accountName: string;
      accountNumber: string;
    }[];
    return account
      ? `${account.accountName} (A/c ••${String(account.accountNumber).slice(-4)})`
      : null;
  }

  // ==================== Helpers ====================

  private event(
    kind: FinalSettlementEventKind,
    by: string,
    note: string | null,
    netAmount: number | null,
  ): FinalSettlementEventEntry {
    return { kind, at: new Date(), by, note, netAmount };
  }

  private withEvent(
    settlement: FinalSettlementEntity,
    event: FinalSettlementEventEntry,
  ): FinalSettlementEventEntry[] {
    return [...(settlement.events ?? []), event];
  }

  private fullName(user: Pick<UserEntity, 'firstName' | 'lastName'>): string {
    return `${user.firstName} ${user.lastName ?? ''}`.trim();
  }

  private startOf(day: string): Date {
    return new Date(`${day}T00:00:00`);
  }

  private today(): string {
    return this.dateTimeService.getTodayString();
  }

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
