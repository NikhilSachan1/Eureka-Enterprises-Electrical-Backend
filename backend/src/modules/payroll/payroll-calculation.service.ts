import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UtilityService } from 'src/utils/utility/utility.service';
import {
  CONFIGURATION_KEYS,
  CONFIGURATION_MODULES,
} from 'src/utils/master-constants/master-constants';
import { ConfigurationService } from '../configurations/configuration.service';
import { ConfigSettingService } from '../config-settings/config-setting.service';
import { calculatePayroll } from './engine/payroll-calculator';
import { countDays, holidaysWorkedOn, resolveAttendanceDays } from './engine/attendance-days';
import {
  addDays,
  dateKeyOf,
  daysInMonth,
  esicPeriodStart,
  maxDate,
  minDate,
  monthEnd,
  monthStart,
} from './engine/payroll-dates';
import { validatePayrollRules } from './engine/payroll-rules.validator';
import {
  ESIC_PERIOD_START_MONTHS,
  PAYROLL_RULES_CONFIG_KEY,
  SALARY_COMPONENT_KEYS,
} from './constants/payroll-rules.constants';
import { HolidayWorkCompensationType, PAYROLL_ERRORS } from './constants/payroll.constants';
import {
  buildAttendanceDaysQuery,
  buildLeaveSummaryForPayrollQuery,
  buildPayrollEmployeeQuery,
  buildPendingLeaveQuery,
  buildSalaryStructuresInPeriodQuery,
} from './queries/payroll.queries';
import { buildConfigVersionOnDateQuery } from '../config-settings/queries/config-version.queries';
import {
  AttendanceDayRow,
  PayrollDayStatus,
  PayrollRules,
  PayrollRulesVersion,
  PayrollSegment,
} from './types/payroll-engine.types';
import {
  PayrollEmployeeRow,
  PayrollStructureRow,
  PayrollWorkOptions,
  PayrollWorkResult,
} from './types/payroll-snapshot.types';
import { HolidayWorkCompensationConfig } from './payroll.types';

/**
 * Gathers everything one employee's month depends on — the rules version in force, the salary
 * structure(s), final attendance, ESIC coverage, holiday work — and runs the pure calculator.
 * Reads only; saving is PayrollService's job.
 */
@Injectable()
export class PayrollCalculationService {
  private readonly logger = new Logger(PayrollCalculationService.name);

  constructor(
    private readonly configurationService: ConfigurationService,
    private readonly configSettingService: ConfigSettingService,
    private readonly utilityService: UtilityService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async calculate(
    userId: string,
    month: number,
    year: number,
    options: PayrollWorkOptions,
  ): Promise<PayrollWorkResult> {
    const start = monthStart(month, year);
    const end = monthEnd(month, year);

    const [employee] = await this.query<PayrollEmployeeRow>(buildPayrollEmployeeQuery(userId));
    if (!employee) throw new BadRequestException(PAYROLL_ERRORS.USER_NOT_FOUND);

    // Days of the month the person was employed.
    const from = maxDate(start, dateKeyOf(employee.dateOfJoining) ?? start);
    let to = end;
    const exit = dateKeyOf(employee.lastWorkingDate);
    if (exit) to = minDate(to, exit);
    if (options.until) to = minDate(to, options.until);
    if (from > to) throw new BadRequestException(PAYROLL_ERRORS.NOT_EMPLOYED_IN_MONTH);

    const rulesVersion = await this.getRulesVersion(start);
    const structures = await this.query<PayrollStructureRow>(
      buildSalaryStructuresInPeriodQuery(userId, from, to),
    );
    const ranges = this.structureRanges(structures, from, to);

    // Attendance, one status per day.
    const rows = await this.query<AttendanceDayRow>(buildAttendanceDaysQuery(userId, from, to));
    const resolved = resolveAttendanceDays(rows, from, to);
    const unsettledDates = [...resolved.missingDates, ...resolved.pendingDates].sort();
    if (options.strict) {
      await this.assertMonthSettled(userId, from, to, resolved.missingDates, resolved.pendingDates);
    } else {
      // Estimate: an open or missing day is counted as worked, and listed.
      for (const date of unsettledDates) resolved.days.set(date, 'present' as PayrollDayStatus);
    }

    const segments: PayrollSegment[] = ranges.map(({ structure, from: f, to: t }) => ({
      salaryStructureId: structure.id,
      from: f,
      to: t,
      pfApplicable: structure.pfApplicable,
      components: {
        basic: Number(structure.basic),
        hra: Number(structure.hra),
        conveyanceAllowance: Number(structure.conveyanceAllowance),
        medicalAllowance: Number(structure.medicalAllowance),
        specialAllowance: Number(structure.specialAllowance),
      },
      counts: countDays(resolved.days, f, t),
    }));
    const lastStructure = ranges[ranges.length - 1].structure;

    // Holiday work: paid as money only when the company pays it that way (otherwise the
    // monthly leave settlement credits leave for it).
    const holidayDates = (await this.getHolidayDates(month, year)).filter(
      (d) => d >= from && d <= to,
    );
    const holidaysWorked = holidaysWorkedOn(resolved.days, holidayDates);
    const compensation = await this.getHolidayWorkCompensation();
    const days = daysInMonth(month, year);
    const monthlyGross = SALARY_COMPONENT_KEYS.reduce(
      (sum, key) => sum + Number(lastStructure[key] || 0),
      0,
    );
    const dailyRate = Math.round((monthlyGross / days) * 100) / 100;
    const holidayBonus =
      compensation === HolidayWorkCompensationType.MONEY ? dailyRate * holidaysWorked : 0;

    const esicApplicable = await this.isEsicCovered(userId, rulesVersion.rules, month, year, to);

    const result = calculatePayroll({
      daysInMonth: days,
      segments,
      rules: rulesVersion.rules,
      esicApplicable,
      tds: Number(lastStructure.tds || 0),
      holidayBonus,
    });

    const leaveDetails = (
      await this.query<{ leaveCategory: string; leaveType: string; count: number }>(
        buildLeaveSummaryForPayrollQuery(userId, from, to),
      )
    ).map((r) => ({ ...r, count: Number(r.count) }));

    return {
      userId,
      month,
      year,
      salaryStructureId: lastStructure.id,
      holidaysWorked,
      leaveDetails,
      unsettledDates: options.strict ? [] : unsettledDates,
      snapshot: {
        rulesVersion: { id: rulesVersion.id, effectiveFrom: rulesVersion.effectiveFrom },
        rules: rulesVersion.rules,
        employedFrom: from,
        employedTo: to,
        segments,
        esicApplicable,
        holidayWork: { type: compensation, days: holidaysWorked, dailyRate },
        result,
      },
    };
  }

  /** The payroll_rules version in force on a date. */
  async getRulesVersion(date: string): Promise<PayrollRulesVersion> {
    const [row] = await this.query<{ id: string; effectiveFrom: string | null; value: unknown }>(
      buildConfigVersionOnDateQuery(PAYROLL_RULES_CONFIG_KEY, date),
    );
    if (!row) {
      throw new BadRequestException(PAYROLL_ERRORS.NO_PAYROLL_RULES.replace('{date}', date));
    }
    const problems = validatePayrollRules(row.value);
    if (problems.length) {
      throw new BadRequestException(
        PAYROLL_ERRORS.INVALID_PAYROLL_RULES.replace('{problems}', problems.join('; ')),
      );
    }
    return { id: row.id, effectiveFrom: row.effectiveFrom, rules: row.value as PayrollRules };
  }

  /** Splits [from, to] by salary structure; every day must be covered by one. */
  private structureRanges(structures: PayrollStructureRow[], from: string, to: string) {
    const ranges: { structure: PayrollStructureRow; from: string; to: string }[] = [];
    let cursor = from;
    structures.forEach((structure, i) => {
      const next = structures[i + 1];
      const ownEnd = dateKeyOf(structure.effectiveTo) ?? to;
      // A later structure takes over from its own start even if this one was not closed.
      const segmentEnd = minDate(minDate(ownEnd, to), next ? addDays(next.effectiveFrom, -1) : to);
      const segmentStart = maxDate(cursor, structure.effectiveFrom);
      if (segmentStart > segmentEnd) return;
      if (segmentStart > cursor) {
        throw new BadRequestException(
          PAYROLL_ERRORS.NO_SALARY_STRUCTURE_FOR_DAYS.replace('{from}', cursor).replace(
            '{to}',
            addDays(segmentStart, -1),
          ),
        );
      }
      ranges.push({ structure, from: segmentStart, to: segmentEnd });
      cursor = addDays(segmentEnd, 1);
    });
    if (!ranges.length) throw new BadRequestException(PAYROLL_ERRORS.NO_SALARY_STRUCTURE);
    if (cursor <= to) {
      throw new BadRequestException(
        PAYROLL_ERRORS.NO_SALARY_STRUCTURE_FOR_DAYS.replace('{from}', cursor).replace('{to}', to),
      );
    }
    return ranges;
  }

  private async assertMonthSettled(
    userId: string,
    from: string,
    to: string,
    missingDates: string[],
    pendingDates: string[],
  ): Promise<void> {
    const problems: string[] = [];
    if (missingDates.length) {
      problems.push(
        PAYROLL_ERRORS.ATTENDANCE_MISSING.replace('{dates}', this.formatDates(missingDates)),
      );
    }
    if (pendingDates.length) {
      problems.push(
        PAYROLL_ERRORS.ATTENDANCE_PENDING.replace('{dates}', this.formatDates(pendingDates)),
      );
    }
    const pendingLeaves = await this.query<{ fromDate: string; toDate: string }>(
      buildPendingLeaveQuery(userId, from, to),
    );
    if (pendingLeaves.length) {
      problems.push(
        PAYROLL_ERRORS.LEAVE_PENDING.replace(
          '{dates}',
          pendingLeaves
            .map((l) => (l.fromDate === l.toDate ? l.fromDate : `${l.fromDate} to ${l.toDate}`))
            .join(', '),
        ),
      );
    }
    if (problems.length) throw new BadRequestException(problems.join(' '));
  }

  /**
   * ESIC coverage is fixed for a contribution period (Apr–Sep, Oct–Mar): covered when the gross
   * salary at the start of the period (or at joining, if later) is within the threshold, and it
   * stays so for the whole period even after an increment.
   */
  private async isEsicCovered(
    userId: string,
    rules: PayrollRules,
    month: number,
    year: number,
    to: string,
  ): Promise<boolean> {
    if (!rules.esic.enabled) return false;
    const periodStart = esicPeriodStart(month, year, ESIC_PERIOD_START_MONTHS);
    const structures = await this.query<PayrollStructureRow>(
      buildSalaryStructuresInPeriodQuery(userId, periodStart, to),
    );
    const first = structures.find((s) => (dateKeyOf(s.effectiveTo) ?? to) >= periodStart);
    const wage = Number(first?.grossSalary ?? 0);
    return wage > 0 && wage <= rules.esic.grossThreshold;
  }

  private async getHolidayDates(month: number, year: number): Promise<string[]> {
    try {
      const configuration = await this.configurationService.findOne({
        where: { module: CONFIGURATION_MODULES.LEAVE, key: CONFIGURATION_KEYS.HOLIDAY_CALENDAR },
      });
      if (!configuration) return [];
      const setting = await this.configSettingService.findOne({
        where: {
          configId: configuration.id,
          contextKey: this.utilityService.getFinancialYear(new Date(year, month - 1, 1)),
          isActive: true,
        },
      });
      const holidays: { date: string }[] = setting?.value?.holidays ?? [];
      const prefix = `${year}-${String(month).padStart(2, '0')}-`;
      return holidays.map((h) => h.date).filter((d) => d?.startsWith(prefix));
    } catch (error) {
      this.logger.warn(`Holiday calendar not readable for ${month}/${year}`, error);
      return [];
    }
  }

  private async getHolidayWorkCompensation(): Promise<HolidayWorkCompensationType> {
    const configuration = await this.configurationService.findOne({
      where: {
        key: CONFIGURATION_KEYS.HOLIDAY_WORK_COMPENSATION,
        module: CONFIGURATION_MODULES.PAYROLL,
      },
    });
    if (!configuration) return HolidayWorkCompensationType.MONEY;
    const setting = await this.configSettingService.findOne({
      where: { configId: configuration.id, isActive: true },
    });
    return (
      (setting?.value as HolidayWorkCompensationConfig | null)?.type ??
      HolidayWorkCompensationType.MONEY
    );
  }

  private formatDates(dates: string[]): string {
    const shown = dates.slice(0, 10).join(', ');
    return dates.length > 10 ? `${shown} and ${dates.length - 10} more` : shown;
  }

  private query<T>({ query, params }: { query: string; params: unknown[] }): Promise<T[]> {
    return this.dataSource.query(query, params);
  }
}
