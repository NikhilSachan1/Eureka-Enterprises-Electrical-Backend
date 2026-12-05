import { Injectable, Logger } from '@nestjs/common';
// import { Cron } from '@nestjs/schedule';
import { SchedulerService } from '../scheduler.service';
import { PayrollService } from '../../payroll/payroll.service';
import { PayrollStatus, PAYROLL_ERRORS } from '../../payroll/constants/payroll.constants';
import { UserStatus } from '../../users/constants/user.constants';
import { CRON_NAMES, SYSTEM_DEFAULTS, CronProcessStatus } from '../constants/scheduler.constants';
import { CronLogService } from '../../cron-logs/cron-log.service';
import { CronJobType } from '../../cron-logs/constants/cron-log.constants';
import { MonthlyPayrollGenerationResult } from '../types/payroll.types';

/** Errors that mean "nothing to do for this employee" rather than a failure. */
const SKIP_ERRORS = new Set<string>([
  PAYROLL_ERRORS.ALREADY_EXISTS,
  PAYROLL_ERRORS.NO_SALARY_STRUCTURE,
  PAYROLL_ERRORS.NOT_EMPLOYED_IN_MONTH,
]);

@Injectable()
export class PayrollCronService {
  private readonly logger = new Logger(PayrollCronService.name);

  constructor(
    private readonly schedulerService: SchedulerService,
    private readonly payrollService: PayrollService,
    private readonly cronLogService: CronLogService,
  ) {}

  /**
   * CRON 8: Monthly Payroll Generation — DRAFT payroll for the PREVIOUS month, same engine and
   * checks as the payroll screen (employees with open attendance or pending leave are reported).
   * Workflow: DRAFT → GENERATED → APPROVED → PAID
   */
  // @Cron decorator disabled - scheduled generation is off; run via manual trigger only
  // @Cron(CRON_SCHEDULES.MONTHLY_SECOND_1AM_IST)
  async handleMonthlyPayrollGeneration(): Promise<MonthlyPayrollGenerationResult | null> {
    const { month, year } = this.getPreviousMonth(this.schedulerService.getCurrentDateIST());
    return this.cronLogService.execute(
      CRON_NAMES.MONTHLY_PAYROLL_GENERATION,
      CronJobType.PAYROLL,
      () => this.run(month, year),
    );
  }

  /** Manual trigger for a month (default previous), optionally one employee. */
  async handleMonthlyPayrollGenerationManual(
    targetMonth?: number,
    targetYear?: number,
    userId?: string,
  ): Promise<MonthlyPayrollGenerationResult> {
    const previous = this.getPreviousMonth(this.schedulerService.getCurrentDateIST());
    const month = targetMonth || previous.month;
    const year = targetYear || previous.year;
    return this.run(month, year, userId);
  }

  private async run(
    month: number,
    year: number,
    userId?: string,
  ): Promise<MonthlyPayrollGenerationResult> {
    const cronName = CRON_NAMES.MONTHLY_PAYROLL_GENERATION;
    const result: MonthlyPayrollGenerationResult = {
      month,
      year,
      totalProcessed: 0,
      activeUsersProcessed: 0,
      archivedUsersProcessed: 0,
      successCount: 0,
      skippedCount: 0,
      failedCount: 0,
      skipped: [],
      errors: [],
    };

    const eligible = await this.payrollService.eligibleUsers(month, year);
    const users = userId ? eligible.filter((u) => u.userId === userId) : eligible;
    if (userId && !users.length) {
      result.totalProcessed = 1;
      result.skippedCount = 1;
      result.skipped.push({ userId, reason: PAYROLL_ERRORS.USER_NOT_ELIGIBLE_FOR_PAYROLL });
      return result;
    }

    result.totalProcessed = users.length;
    result.activeUsersProcessed = users.filter((u) => u.userStatus === UserStatus.ACTIVE).length;
    result.archivedUsersProcessed = users.filter(
      (u) => u.userStatus === UserStatus.ARCHIVED,
    ).length;
    this.logger.log(`[${cronName}] Generating DRAFT payroll ${month}/${year} for ${users.length}`);

    for (const user of users) {
      const outcome = await this.processUser(user.userId, month, year);
      if (outcome.status === CronProcessStatus.SUCCESS) {
        result.successCount++;
      } else if (outcome.status === CronProcessStatus.SKIPPED) {
        result.skippedCount++;
        result.skipped.push({ userId: user.userId, reason: outcome.reason });
      } else {
        result.failedCount++;
        result.errors.push({ userId: user.userId, error: outcome.reason });
      }
    }

    this.logger.log(
      `[${cronName}] Completed: Success=${result.successCount}, Skipped=${result.skippedCount}, Failed=${result.failedCount}`,
    );
    return result;
  }

  private async processUser(
    userId: string,
    month: number,
    year: number,
  ): Promise<{ status: CronProcessStatus; reason?: string }> {
    try {
      await this.payrollService.generateForUser(
        userId,
        month,
        year,
        SYSTEM_DEFAULTS.SYSTEM_USER_ID,
        PayrollStatus.DRAFT,
      );
      return { status: CronProcessStatus.SUCCESS };
    } catch (error) {
      if (SKIP_ERRORS.has(error.message)) {
        return { status: CronProcessStatus.SKIPPED, reason: error.message };
      }
      return { status: CronProcessStatus.FAILED, reason: error.message };
    }
  }

  private getPreviousMonth(date: Date): { month: number; year: number } {
    const currentMonth = date.getMonth() + 1;
    const currentYear = date.getFullYear();
    return currentMonth === 1
      ? { month: 12, year: currentYear - 1 }
      : { month: currentMonth - 1, year: currentYear };
  }
}
