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
import { GenerateBulkPayrollDto, GetPayrollDto, PatchPayrollDto } from './dto';
import { PayrollEntity } from './entities/payroll.entity';
import { PayrollStatus, PAYROLL_ERRORS, PAYROLL_RESPONSES } from './constants/payroll.constants';
import { buildPayrollEligibleUsersQuery } from './queries/payroll.queries';
import { daysInMonth, monthEnd, monthStart } from './engine/payroll-dates';
import { PayrollWorkResult } from './types/payroll-snapshot.types';
import { PayrollRulesVersion } from './types/payroll-engine.types';
import {
  BulkPayrollResult,
  FnfSalaryBreakdown,
  FnfSalaryCalculationInput,
  PAYROLL_STATUS_TRANSITIONS,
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
   */
  async generateForUser(
    userId: string,
    month: number,
    year: number,
    generatedBy: string,
    initialStatus: PayrollStatus = PayrollStatus.GENERATED,
  ): Promise<PayrollEntity> {
    this.assertMonthOver(month, year);

    const existing = await this.findActive(userId, month, year);
    if (existing) throw new BadRequestException(PAYROLL_ERRORS.ALREADY_EXISTS);

    const work = await this.payrollCalculationService.calculate(userId, month, year, {
      strict: true,
    });
    return this.payrollRepository.create(this.toEntity(work, generatedBy, initialStatus));
  }

  async generateBulkPayroll(
    dto: GenerateBulkPayrollDto,
    generatedBy: string,
    initialStatus: PayrollStatus = PayrollStatus.GENERATED,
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
   * Re-calculates grossEarnings, totalDeductions and netPayable from the new values.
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
      'holidayBonus',
      'employeePf',
      'esic',
      'professionalTax',
      'tds',
      'lopAmount',
    ] as const;

    const now = new Date().toISOString();
    const overrides: Record<
      string,
      { original: number; value: number; editedBy: string; editedAt: string }
    > = { ...(payroll.manualOverrides ?? {}) };

    const updates: Partial<PayrollEntity> = { updatedBy: editedBy };

    for (const field of EDITABLE_FIELDS) {
      if (dto[field] === undefined) continue;
      const incoming = dto[field] as number;
      const current = Number(payroll[field as keyof PayrollEntity]);

      // Record the very first original value (not a previous manual edit)
      const originalValue = overrides[field]?.original ?? current;
      overrides[field] = { original: originalValue, value: incoming, editedBy, editedAt: now };
      (updates as Record<string, unknown>)[field] = incoming;
    }

    updates.manualOverrides = overrides;
    if (dto.remarks !== undefined) updates.remarks = dto.remarks;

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
      val('holidayBonus');

    const totalDeductions =
      val('employeePf') + val('esic') + val('professionalTax') + val('tds') + val('lopAmount');

    updates.grossEarnings = grossEarnings;
    updates.totalDeductions = totalDeductions;
    updates.netPayable = grossEarnings - totalDeductions;

    await this.payrollRepository.update({ id }, updates);
    return this.findOne(id);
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
        },
      );
      results.success++;
    }
    return results;
  }

  async bulkUpdateStatus(
    payrollIds: string[],
    targetStatus: PayrollStatus,
    updatedBy: string,
  ): Promise<{ success: number; failed: number; errors: { id: string; error: string }[] }> {
    if (!payrollIds?.length) throw new BadRequestException(PAYROLL_ERRORS.NO_PAYROLL_IDS_PROVIDED);
    if (targetStatus === PayrollStatus.CANCELLED) {
      throw new BadRequestException(PAYROLL_ERRORS.CANNOT_UPDATE_TO_CANCELLED);
    }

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
          update.paidAt = new Date();
        }
        await this.payrollRepository.update({ id }, update);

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
      holidayBonus: result.earnings.holidayBonus,
      employeePf: result.deductions.employeePf,
      tds: result.deductions.tds,
      esic: result.deductions.esic,
      professionalTax: result.deductions.professionalTax,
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
      holidayBonus: result.earnings.holidayBonus,
      pfWage: result.pfWage,
      employeePf: result.deductions.employeePf,
      employerPf: result.employer.pfEps + result.employer.pfEpf,
      esicWage: result.esicWage,
      esic: result.deductions.esic,
      employerEsic: result.employer.esic,
      professionalTax: result.deductions.professionalTax,
      tds: result.deductions.tds,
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

  private findActive(userId: string, month: number, year: number) {
    return this.payrollRepository.findOne({
      where: { userId, month, year, status: Not(PayrollStatus.CANCELLED) },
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
