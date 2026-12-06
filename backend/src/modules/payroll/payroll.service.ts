import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, Not } from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import { DateTimeService } from 'src/utils/datetime';
import { UtilityService } from 'src/utils/utility/utility.service';
import { Roles } from 'src/modules/roles/constants/role.constants';
import { PayrollRepository } from './payroll.repository';
import { PayslipService } from './payslip/payslip.service';
import { PayrollCalculationService } from './payroll-calculation.service';
import { BulkEditPayrollDto, GenerateBulkPayrollDto, GetPayrollDto, PatchPayrollDto } from './dto';
import { PayrollEntity } from './entities/payroll.entity';
import {
  PayrollLogAction,
  PayrollStatus,
  PAYROLL_ERRORS,
  PAYROLL_RESPONSES,
} from './constants/payroll.constants';
import { PayrollLogChanges } from './entities/payroll-status-log.entity';
import {
  buildPayrollEligibleUsersQuery,
  buildPayrollMonthActiveUsersQuery,
  buildPayrollMonthStatusQuery,
  buildSalaryDebitAccountQuery,
} from './queries/payroll.queries';
import { daysInMonth, monthEnd, monthStart } from './engine/payroll-dates';
import { PayrollWorkResult } from './types/payroll-snapshot.types';
import { PayrollRulesVersion } from './types/payroll-engine.types';
import {
  BulkPayrollResult,
  FnfSalaryBreakdown,
  FnfSalaryCalculationInput,
  PAYROLL_STATUS_TRANSITIONS,
  PayrollMonthSummary,
} from './payroll.types';

@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);

  constructor(
    private readonly payrollRepository: PayrollRepository,
    private readonly payrollCalculationService: PayrollCalculationService,
    private readonly payslipService: PayslipService,
    private readonly utilityService: UtilityService,
    private readonly dateTimeService: DateTimeService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  // ==================== Generation ====================

  /**
   * Payroll of one employee for a month that is over. Everything it was worked out from (rules
   * version, structures, attendance counts) is stored with it; it is never recalculated in place.
   * A cancelled payroll of the same month is generated over (same row, new figures, approval /
   * payment / cancellation cleared) so a month never shows two payslips; the log keeps history.
   */
  async generateForUser(
    userId: string,
    month: number,
    year: number,
    generatedBy: string,
    initialStatus: PayrollStatus = PayrollStatus.DRAFT,
  ): Promise<PayrollEntity> {
    this.assertMonthOver(month, year);

    const existing = await this.findActive(userId, month, year);
    if (existing) throw new BadRequestException(PAYROLL_ERRORS.ALREADY_EXISTS);

    const work = await this.payrollCalculationService.calculate(userId, month, year, {
      strict: true,
    });
    const fresh = this.toEntity(work, generatedBy, initialStatus);

    const cancelled = await this.findLatestCancelled(userId, month, year);
    if (cancelled) {
      await this.payrollRepository.update(
        { id: cancelled.id },
        {
          ...fresh,
          approvedBy: null,
          approvedAt: null,
          paidBy: null,
          paidAt: null,
          cancelledBy: null,
          cancelledAt: null,
          remarks: null,
          manualOverrides: null,
          updatedBy: generatedBy,
        },
      );
      await this.logActivity(cancelled.id, PayrollLogAction.REGENERATED, generatedBy, {
        fromStatus: PayrollStatus.CANCELLED,
        toStatus: initialStatus,
      });
      return this.findOne(cancelled.id);
    }

    const payroll = await this.payrollRepository.create(fresh);
    await this.logActivity(payroll.id, PayrollLogAction.GENERATED, generatedBy, {
      toStatus: initialStatus,
    });
    return payroll;
  }

  async generateBulkPayroll(
    dto: GenerateBulkPayrollDto,
    generatedBy: string,
    initialStatus: PayrollStatus = PayrollStatus.DRAFT,
  ): Promise<BulkPayrollResult> {
    const { month, year, userIds } = dto;
    this.assertMonthOver(month, year);

    const eligible = new Set(
      (await this.eligibleUsers(month, year)).map((u: { userId: string }) => u.userId),
    );
    const errors: { userId: string; error: string }[] = [];
    let skipped = 0;

    const targets = userIds?.length ? userIds : [...eligible];
    let success = 0;
    let failed = 0;

    for (const userId of targets) {
      if (!eligible.has(userId)) {
        skipped++;
        errors.push({ userId, error: PAYROLL_ERRORS.USER_NOT_ELIGIBLE_FOR_PAYROLL });
        continue;
      }
      try {
        await this.generateForUser(userId, month, year, generatedBy, initialStatus);
        success++;
      } catch (error) {
        failed++;
        errors.push({ userId, error: error.message });
        this.logger.warn(`Payroll ${month}/${year} not generated for ${userId}: ${error.message}`);
      }
    }

    return {
      message: PAYROLL_RESPONSES.BULK_GENERATED.replace('{success}', String(success)).replace(
        '{failed}',
        String(failed),
      ),
      success,
      failed,
      skipped,
      errors,
    };
  }

  /** Employees payroll runs for in the month (same rule for the screen and the cron). */
  async eligibleUsers(
    month: number,
    year: number,
  ): Promise<{ userId: string; userStatus: string }[]> {
    const { query, params } = buildPayrollEligibleUsersQuery(
      monthStart(month, year),
      monthEnd(month, year),
    );
    return this.dataSource.query(query, params);
  }

  // ==================== Reads ====================

  /** Rules version in force on a date (default today). */
  async getRules(date?: string): Promise<PayrollRulesVersion> {
    return this.payrollCalculationService.getRulesVersion(
      date ?? this.dateTimeService.getTodayString(),
    );
  }

  /** Where the payroll of a month stands, for the payslip screen's month workflow. */
  async getMonthSummary(month: number, year: number): Promise<PayrollMonthSummary> {
    const status = buildPayrollMonthStatusQuery(month, year);
    const active = buildPayrollMonthActiveUsersQuery(month, year);
    const [eligibleUsers, statusRows, activeRows] = await Promise.all([
      this.eligibleUsers(month, year),
      this.dataSource.query(status.query, status.params),
      this.dataSource.query(active.query, active.params),
    ]);

    const counts = Object.fromEntries(
      Object.values(PayrollStatus).map((key) => [key, 0]),
    ) as Record<PayrollStatus, number>;
    let editedDrafts = 0;
    let netPayable = 0;
    let paidNet = 0;
    for (const row of statusRows as {
      status: PayrollStatus;
      count: number;
      edited: number;
      netPayable: number;
    }[]) {
      counts[row.status] = row.count;
      if (row.status === PayrollStatus.DRAFT) editedDrafts = row.edited;
      if (row.status !== PayrollStatus.CANCELLED) netPayable += row.netPayable;
      if (row.status === PayrollStatus.PAID) paidNet = row.netPayable;
    }

    const withPayroll = new Set((activeRows as { userId: string }[]).map((r) => r.userId));
    return {
      month,
      year,
      monthOver: monthEnd(month, year) < this.dateTimeService.getTodayString(),
      eligible: eligibleUsers.length,
      pendingUserIds: eligibleUsers.map((u) => u.userId).filter((id) => !withPayroll.has(id)),
      counts,
      editedDrafts,
      netPayable: Math.round(netPayable * 100) / 100,
      paidNet: Math.round(paidNet * 100) / 100,
    };
  }

  async findAll(options: GetPayrollDto) {
    return await this.payrollRepository.findAll(options);
  }

  async findOne(id: string): Promise<PayrollEntity> {
    const payroll = await this.payrollRepository.findOne({
      where: { id },
      relations: ['user', 'salaryStructure', 'approver'],
    });
    if (!payroll) throw new NotFoundException(PAYROLL_ERRORS.NOT_FOUND);
    return payroll;
  }

  /** Activity timeline of a payroll (same access as opening it). */
  async getTimeline(id: string, user: { id: string; role?: string }) {
    await this.findOneFor(id, user);
    return this.payrollRepository.findLogs(id);
  }

  /** Employees and drivers may open only their own payroll. */
  async findOneFor(id: string, user: { id: string; role?: string }): Promise<PayrollEntity> {
    const payroll = await this.findOne(id);
    const selfOnly = user?.role === Roles.EMPLOYEE || user?.role === Roles.DRIVER;
    if (selfOnly && payroll.userId !== user.id) {
      throw new NotFoundException(PAYROLL_ERRORS.NOT_FOUND);
    }
    return payroll;
  }

  /**
   * Manually override individual salary components of a DRAFT payslip.
   * Re-calculates grossEarnings, totalDeductions and netPayable from the new values. LOP is not
   * a deduction (absent days are already left out of the earned components), so it is not edited.
   * Every changed field is recorded in manualOverrides with its pre-edit value.
   */
  async patchPayroll(id: string, dto: PatchPayrollDto, editedBy: string): Promise<PayrollEntity> {
    const payroll = await this.findOne(id);

    if (payroll.status !== PayrollStatus.DRAFT) {
      throw new ForbiddenException(
        `Only DRAFT payslips can be edited. This one is ${payroll.status}.`,
      );
    }

    const EDITABLE_FIELDS = [
      'basicProrated',
      'hraProrated',
      'conveyanceAllowanceProrated',
      'medicalAllowanceProrated',
      'specialAllowanceProrated',
      'employeePf',
      'esic',
    ] as const;

    const now = new Date().toISOString();
    const overrides: Record<
      string,
      { original: number; value: number; editedBy: string; editedAt: string }
    > = { ...(payroll.manualOverrides ?? {}) };

    const updates: Partial<PayrollEntity> = { updatedBy: editedBy };
    const changes: PayrollLogChanges = {};

    for (const field of EDITABLE_FIELDS) {
      if (dto[field] === undefined) continue;
      const incoming = dto[field] as number;
      const current = Number(payroll[field as keyof PayrollEntity]);

      // Record the very first original value (not a previous manual edit)
      const originalValue = overrides[field]?.original ?? current;
      overrides[field] = { original: originalValue, value: incoming, editedBy, editedAt: now };
      (updates as Record<string, unknown>)[field] = incoming;
      if (incoming !== current) changes[field] = { from: current, to: incoming };
    }

    updates.manualOverrides = overrides;
    // The reason lives on the EDITED log (payroll.remarks is the cancellation reason).

    // Recompute from the values that will be persisted (some may come from the DTO, rest from payroll)
    const val = (f: string) =>
      (updates as Record<string, unknown>)[f] !== undefined
        ? Number((updates as Record<string, unknown>)[f])
        : Number(payroll[f as keyof PayrollEntity]);

    const grossEarnings =
      val('basicProrated') +
      val('hraProrated') +
      val('conveyanceAllowanceProrated') +
      val('medicalAllowanceProrated') +
      val('specialAllowanceProrated') +
      // Only payroll generated before holiday work moved to leave can carry a bonus.
      val('holidayBonus');

    const totalDeductions = val('employeePf') + val('esic');

    updates.grossEarnings = grossEarnings;
    updates.totalDeductions = totalDeductions;
    updates.netPayable = grossEarnings - totalDeductions;

    await this.payrollRepository.update({ id }, updates);
    await this.logActivity(id, PayrollLogAction.EDITED, editedBy, {
      fromStatus: payroll.status,
      toStatus: payroll.status,
      remarks: dto.remarks ?? null,
      changes: Object.keys(changes).length ? changes : null,
    });
    return this.findOne(id);
  }

  /** PATCH of many DRAFT payslips with one reason; each one succeeds or fails on its own. */
  async bulkEdit(
    dto: BulkEditPayrollDto,
    editedBy: string,
  ): Promise<{ success: number; failed: number; errors: { id: string; error: string }[] }> {
    const results = { success: 0, failed: 0, errors: [] as { id: string; error: string }[] };
    for (const { id, ...amounts } of dto.items) {
      try {
        await this.patchPayroll(id, { ...amounts, remarks: dto.remarks }, editedBy);
        results.success++;
      } catch (error) {
        results.failed++;
        results.errors.push({ id, error: error.message });
      }
    }
    return results;
  }

  async generatePayslipPdf(payrollId: string): Promise<{ pdfBuffer: Buffer; filename: string }> {
    const payroll = await this.findOne(payrollId);
    const pdfBuffer = await this.payslipService.generatePayslipPDF(payrollId);
    const monthName = this.utilityService.getMonthName(payroll.month, true);
    const filename = `Payslip_${monthName}_${payroll.year}_${
      payroll.user?.employeeId || payroll.userId
    }.pdf`;
    return { pdfBuffer, filename };
  }

  // ==================== Status ====================

  async bulkCancel(
    payrollIds: string[],
    cancelledBy: string,
    reason?: string,
  ): Promise<{ success: number; failed: number; errors: { id: string; error: string }[] }> {
    if (!payrollIds?.length) throw new BadRequestException(PAYROLL_ERRORS.NO_PAYROLL_IDS_PROVIDED);

    const results = { success: 0, failed: 0, errors: [] as { id: string; error: string }[] };
    for (const id of payrollIds) {
      const payroll = await this.payrollRepository.findOne({ where: { id } });
      const error = !payroll
        ? PAYROLL_ERRORS.NOT_FOUND
        : payroll.status === PayrollStatus.CANCELLED
        ? PAYROLL_ERRORS.ALREADY_CANCELLED
        : payroll.status === PayrollStatus.PAID
        ? PAYROLL_ERRORS.ALREADY_PAID
        : null;
      if (error) {
        results.failed++;
        results.errors.push({ id, error });
        continue;
      }
      await this.payrollRepository.update(
        { id },
        {
          status: PayrollStatus.CANCELLED,
          remarks: reason || payroll.remarks,
          updatedBy: cancelledBy,
          cancelledBy,
          cancelledAt: new Date(),
        },
      );
      await this.logActivity(id, PayrollLogAction.CANCELLED, cancelledBy, {
        fromStatus: payroll.status,
        toStatus: PayrollStatus.CANCELLED,
        remarks: reason || null,
      });
      results.success++;
    }
    return results;
  }

  async bulkUpdateStatus(
    payrollIds: string[],
    targetStatus: PayrollStatus,
    updatedBy: string,
    payment: { paidFromAccountId?: string; paidOn?: string } = {},
  ): Promise<{ success: number; failed: number; errors: { id: string; error: string }[] }> {
    if (!payrollIds?.length) throw new BadRequestException(PAYROLL_ERRORS.NO_PAYROLL_IDS_PROVIDED);
    if (targetStatus === PayrollStatus.CANCELLED) {
      throw new BadRequestException(PAYROLL_ERRORS.CANNOT_UPDATE_TO_CANCELLED);
    }
    const paidNote = targetStatus === PayrollStatus.PAID ? await this.paymentNote(payment) : null;

    const results = { success: 0, failed: 0, errors: [] as { id: string; error: string }[] };
    for (const id of payrollIds) {
      try {
        const payroll = await this.payrollRepository.findOne({ where: { id } });
        if (!payroll) throw new BadRequestException(PAYROLL_ERRORS.NOT_FOUND);
        this.validateStatusTransition(payroll.status as PayrollStatus, targetStatus);

        const update: Partial<PayrollEntity> = { status: targetStatus, updatedBy };
        if (targetStatus === PayrollStatus.APPROVED) {
          update.approvedBy = updatedBy;
          update.approvedAt = new Date();
        } else if (targetStatus === PayrollStatus.PAID) {
          update.paidBy = updatedBy;
          update.paidAt = new Date();
          update.paidFromAccountId = payment.paidFromAccountId;
          update.paidOn = payment.paidOn;
        }
        await this.payrollRepository.update({ id }, update);
        if (payroll.status !== targetStatus) {
          await this.logActivity(id, this.statusLogAction(targetStatus), updatedBy, {
            fromStatus: payroll.status,
            toStatus: targetStatus,
            remarks: paidNote,
          });
        }

        if (targetStatus === PayrollStatus.PAID) {
          this.payslipService
            .generateAndSendPayslip({ payrollId: id, sendEmail: true })
            .catch((e) => this.logger.error(`Payslip for payroll ${id} not sent`, e));
        }
        results.success++;
      } catch (error) {
        results.failed++;
        results.errors.push({ id, error: error.message });
      }
    }
    return results;
  }

  /**
   * Checks the payment details of a PAID move and words them for the activity log:
   * "Paid from HDFC Current A/c (A/c ••1234) on 05 Dec 2026".
   */
  private async paymentNote(payment: { paidFromAccountId?: string; paidOn?: string }) {
    const { account, paidOn } = await this.checkPayment(payment);
    return `Paid from ${account} on ${this.dateLabel(paidOn)}`;
  }

  /**
   * Corrects the bank account and paid-on date of payslips that are already paid (a wrong
   * bank or date picked at Mark as Paid). Amounts and status stay as they are; each change is
   * logged with the old and new values and the reason.
   */
  async editPaymentDetails(
    payrollIds: string[],
    payment: { paidFromAccountId: string; paidOn: string },
    reason: string,
    updatedBy: string,
  ): Promise<{ success: number; failed: number; errors: { id: string; error: string }[] }> {
    if (!payrollIds?.length) throw new BadRequestException(PAYROLL_ERRORS.NO_PAYROLL_IDS_PROVIDED);
    const why = reason?.trim();
    if (!why) throw new BadRequestException(PAYROLL_ERRORS.REASON_REQUIRED);
    const { account, paidOn } = await this.checkPayment(payment);

    const labels = new Map<string, string>([[payment.paidFromAccountId, account]]);
    const results = { success: 0, failed: 0, errors: [] as { id: string; error: string }[] };
    for (const id of payrollIds) {
      try {
        const payroll = await this.payrollRepository.findOne({ where: { id } });
        if (!payroll) throw new BadRequestException(PAYROLL_ERRORS.NOT_FOUND);
        if (payroll.status !== PayrollStatus.PAID) {
          throw new BadRequestException(PAYROLL_ERRORS.NOT_PAID);
        }

        const changes: PayrollLogChanges = {};
        if (payroll.paidFromAccountId !== payment.paidFromAccountId) {
          changes.paidFrom = {
            from: await this.accountLabel(payroll.paidFromAccountId, labels),
            to: account,
          };
        }
        const oldPaidOn = payroll.paidOn ? String(payroll.paidOn).slice(0, 10) : null;
        if (oldPaidOn !== paidOn) {
          changes.paidOn = {
            from: oldPaidOn ? this.dateLabel(oldPaidOn) : null,
            to: this.dateLabel(paidOn),
          };
        }
        if (Object.keys(changes).length) {
          await this.payrollRepository.update(
            { id },
            { paidFromAccountId: payment.paidFromAccountId, paidOn, updatedBy },
          );
          await this.logActivity(id, PayrollLogAction.PAYMENT_EDITED, updatedBy, {
            remarks: why,
            changes,
          });
        }
        results.success++;
      } catch (error) {
        results.failed++;
        results.errors.push({ id, error: error.message });
      }
    }
    return results;
  }

  /** Checks the bank account and paid-on date of a payment; gives the account's label. */
  private async checkPayment(payment: { paidFromAccountId?: string; paidOn?: string }) {
    const { paidFromAccountId } = payment;
    const paidOn = payment.paidOn?.slice(0, 10);
    if (!paidFromAccountId || !paidOn) {
      throw new BadRequestException(PAYROLL_ERRORS.PAYMENT_DETAILS_REQUIRED);
    }
    if (paidOn > this.dateTimeService.getTodayString()) {
      throw new BadRequestException(PAYROLL_ERRORS.PAID_ON_IN_FUTURE);
    }
    const account = await this.accountLabel(paidFromAccountId);
    if (!account) throw new BadRequestException(PAYROLL_ERRORS.PAID_FROM_ACCOUNT_NOT_FOUND);
    return { account, paidOn };
  }

  /** "HDFC Current A/c (A/c ••1234)"; null when the account is unknown. */
  private async accountLabel(
    accountId: string | null,
    cache?: Map<string, string>,
  ): Promise<string | null> {
    if (!accountId) return null;
    const known = cache?.get(accountId);
    if (known) return known;
    const { query, params } = buildSalaryDebitAccountQuery(accountId);
    const [account] = (await this.dataSource.query(query, params)) as {
      id: string;
      accountName: string;
      accountNumber: string;
    }[];
    if (!account || account.id !== accountId) return null;
    const label = `${account.accountName} (A/c ••${account.accountNumber.slice(-4)})`;
    cache?.set(accountId, label);
    return label;
  }

  /** "05 Dec 2026" from "2026-12-05". */
  private dateLabel(isoDate: string): string {
    const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
    return `${String(d).padStart(2, '0')} ${this.utilityService.getMonthName(m, true)} ${y}`;
  }

  // ==================== Full & final ====================

  /**
   * Salary of the exit month up to the last working date, worked out by the same engine. Days
   * not yet final are counted as worked and listed (it is an estimate until the exit is closed).
   */
  async calculateFnfSalary(input: FnfSalaryCalculationInput): Promise<FnfSalaryBreakdown> {
    const until = this.dateTimeService.toDateString(input.lastWorkingDate);
    const [year, month] = until.split('-').map(Number);
    const work = await this.payrollCalculationService.calculate(input.userId, month, year, {
      until,
      strict: false,
    });
    const { result } = work.snapshot;
    const days = daysInMonth(month, year);

    return {
      totalDaysInMonth: days,
      daysWorked: result.payDays,
      payDays: result.payDays,
      lopDays: result.lopDays,
      lopAmount: result.lopAmount,
      basicProrated: result.earnings.basic,
      hraProrated: result.earnings.hra,
      conveyanceAllowanceProrated: result.earnings.conveyanceAllowance,
      medicalAllowanceProrated: result.earnings.medicalAllowance,
      specialAllowanceProrated: result.earnings.specialAllowance,
      grossEarnings: result.earnings.gross,
      holidaysWorked: work.holidaysWorked,
      employeePf: result.deductions.employeePf,
      esic: result.deductions.esic,
      totalDeductions: result.deductions.total,
      presentDays: result.counts.present,
      absentDays: result.counts.absent,
      halfDays: result.counts.halfDay,
      paidLeaveDays: result.counts.paidLeave,
      unpaidLeaveDays: result.counts.unpaidLeave,
      holidays: result.counts.holiday,
      netSalary: result.netPayable,
      dailySalary: Math.round((result.monthlyGross / days) * 100) / 100,
      unsettledDates: work.unsettledDates,
    };
  }

  // ==================== Helpers ====================

  private toEntity(
    work: PayrollWorkResult,
    generatedBy: string,
    status: PayrollStatus,
  ): Partial<PayrollEntity> {
    const { result } = work.snapshot;
    return {
      userId: work.userId,
      salaryStructureId: work.salaryStructureId,
      month: work.month,
      year: work.year,
      totalDays: daysInMonth(work.month, work.year),
      presentDays: result.counts.present,
      halfDays: result.counts.halfDay,
      paidLeaveDays: result.counts.paidLeave,
      holidays: result.counts.holiday,
      absentDays: result.counts.absent,
      unpaidLeaveDays: result.counts.unpaidLeave,
      holidaysWorked: work.holidaysWorked,
      payDays: result.payDays,
      lopDays: result.lopDays,
      lopAmount: result.lopAmount,
      leaveDetails: work.leaveDetails,
      basicProrated: result.earnings.basic,
      hraProrated: result.earnings.hra,
      conveyanceAllowanceProrated: result.earnings.conveyanceAllowance,
      medicalAllowanceProrated: result.earnings.medicalAllowance,
      specialAllowanceProrated: result.earnings.specialAllowance,
      holidayBonus: 0,
      pfWage: result.pfWage,
      employeePf: result.deductions.employeePf,
      employerPf: result.employer.pfEps + result.employer.pfEpf,
      esicWage: result.esicWage,
      esic: result.deductions.esic,
      employerEsic: result.employer.esic,
      grossEarnings: result.earnings.gross,
      totalDeductions: result.deductions.total,
      netPayable: result.netPayable,
      rulesVersionId: work.snapshot.rulesVersion.id,
      calculation: work.snapshot,
      status,
      generatedAt: new Date(),
      createdBy: generatedBy,
    };
  }

  private logActivity(
    payrollId: string,
    action: PayrollLogAction,
    actedBy: string,
    details: {
      fromStatus?: string | null;
      toStatus?: string | null;
      remarks?: string | null;
      changes?: PayrollLogChanges | null;
    } = {},
  ) {
    return this.payrollRepository.createLog({
      payrollId,
      action,
      fromStatus: details.fromStatus ?? null,
      toStatus: details.toStatus ?? null,
      remarks: details.remarks ?? null,
      changes: details.changes ?? null,
      createdBy: actedBy,
    });
  }

  private statusLogAction(status: PayrollStatus): PayrollLogAction {
    if (status === PayrollStatus.APPROVED) return PayrollLogAction.APPROVED;
    if (status === PayrollStatus.PAID) return PayrollLogAction.PAID;
    return PayrollLogAction.STATUS_CHANGED;
  }

  private findActive(userId: string, month: number, year: number) {
    return this.payrollRepository.findOne({
      where: { userId, month, year, status: Not(PayrollStatus.CANCELLED) },
    });
  }

  private findLatestCancelled(userId: string, month: number, year: number) {
    return this.payrollRepository.findOne({
      where: { userId, month, year, status: PayrollStatus.CANCELLED },
      order: { cancelledAt: { direction: 'DESC', nulls: 'LAST' }, updatedAt: 'DESC' },
    });
  }

  /** Only a month that is over can be paid: its attendance must be complete. */
  private assertMonthOver(month: number, year: number): void {
    if (monthEnd(month, year) >= this.dateTimeService.getTodayString()) {
      throw new BadRequestException(PAYROLL_ERRORS.MONTH_NOT_OVER);
    }
  }

  private validateStatusTransition(current: PayrollStatus, next: PayrollStatus): void {
    if (current === next) return;
    if (PAYROLL_STATUS_TRANSITIONS[current]?.includes(next)) return;
    if (current === PayrollStatus.PAID) throw new BadRequestException(PAYROLL_ERRORS.ALREADY_PAID);
    if (current === PayrollStatus.CANCELLED) {
      throw new BadRequestException(PAYROLL_ERRORS.ALREADY_CANCELLED);
    }
    if (next === PayrollStatus.PAID) {
      throw new BadRequestException(PAYROLL_ERRORS.MUST_BE_APPROVED_BEFORE_PAID);
    }
    throw new BadRequestException(PAYROLL_ERRORS.INVALID_STATUS_TRANSITION);
  }
}
