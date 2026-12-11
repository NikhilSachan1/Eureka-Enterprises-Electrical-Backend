import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import { SalaryStructureRepository } from './salary-structure.repository';
import { SalaryChangeLogRepository } from '../salary-change-logs/salary-change-log.repository';
import {
  CreateSalaryStructureDto,
  UpdateSalaryStructureDto,
  ApplyIncrementDto,
  GetSalaryStructureDto,
  UpdateFoodAllowanceDto,
  ApplyPayrollRulesDto,
  UpdateCompanyFoodAllowanceDto,
} from './dto';
import { SalaryStructureEntity } from './entities/salary-structure.entity';
import { SalaryChangeType } from '../salary-change-logs/constants/salary-change-log.constants';
import {
  SALARY_STRUCTURE_ERRORS,
  IncrementType,
  SALARY_FIELD_NAMES,
  SALARY_STRUCTURE_RESPONSES,
  RULE_DRIVEN_SALARY_FIELDS,
} from './constants/salary-structure.constants';
import {
  buildFoodAllowanceListQuery,
  buildFoodAllowanceOnDateQuery,
  buildFoodAllowanceHistoryQuery,
  buildSalaryHistoryQuery,
  buildLatestPayrollMonthQuery,
  buildPayrollFromMonthQuery,
  buildCompanyFoodAllowanceVersionQuery,
  buildInsertCompanyFoodAllowanceQuery,
  buildUpdateCompanyFoodAllowanceQuery,
} from './queries/salary-structure.queries';
import {
  FoodAllowanceList,
  FoodAllowanceRow,
  FoodAllowanceHistoryItem,
} from './types/food-allowance.types';
import { FoodAllowanceHistoryRow } from './dto/food-allowance.dto';
import { IsNull, LessThanOrEqual } from 'typeorm';
import { DataSuccessOperationType, SortOrder } from 'src/utils/utility/constants/utility.constants';
import { DateTimeService } from 'src/utils/datetime';
import { UtilityService } from 'src/utils/utility/utility.service';
import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
import { buildConfigVersionOnDateQuery } from '../config-settings/queries/config-version.queries';
import { estimateMonthlySalary } from '../payroll/engine/salary-estimate';
import { validatePayrollRules } from '../payroll/engine/payroll-rules.validator';
import { PayrollRules } from '../payroll/types/payroll-engine.types';
import { SalaryEstimate } from '../payroll/types/salary-estimate.types';
import { splitGross } from '../payroll/engine/salary-split';
import { PayrollRulesApplyResult } from './types/apply-payroll-rules.types';
import { IncrementWindow } from './types/increment-window.types';

@Injectable()
export class SalaryStructureService {
  constructor(
    private readonly salaryStructureRepository: SalaryStructureRepository,
    private readonly salaryChangeLogRepository: SalaryChangeLogRepository,
    @InjectDataSource() private dataSource: DataSource,
    private readonly dateTimeService: DateTimeService,
    private readonly utilityService: UtilityService,
  ) {}

  async create(
    createDto: CreateSalaryStructureDto,
    createdBy: string,
    entityManager?: EntityManager,
  ): Promise<SalaryStructureEntity> {
    // Check if active salary structure already exists
    const existingActive = await this.getActiveByUserId(createDto.userId);
    if (existingActive) {
      throw new BadRequestException(SALARY_STRUCTURE_ERRORS.ALREADY_EXISTS);
    }

    const runInTransaction = async (manager: EntityManager) => {
      // Create salary structure
      const data: Partial<SalaryStructureEntity> = {
        ...createDto,
        effectiveFrom: new Date(createDto.effectiveFrom),
        incrementType: IncrementType.INITIAL,
        createdBy,
      };
      const salaryStructure = await this.salaryStructureRepository.create(
        { ...data, ...(await this.estimate(data)) },
        manager,
      );

      // Log the creation
      await this.salaryChangeLogRepository.create(
        {
          salaryStructureId: salaryStructure.id,
          changeType: SalaryChangeType.CREATE,
          newValues: this.getSalarySnapshot(salaryStructure),
          changedBy: createdBy,
          reason: 'Initial salary structure creation',
        },
        manager,
      );

      return salaryStructure;
    };

    if (entityManager) {
      return runInTransaction(entityManager);
    }

    return this.dataSource.transaction(runInTransaction);
  }

  async update(
    id: string,
    updateDto: UpdateSalaryStructureDto,
    updatedBy: string,
  ): Promise<{ message: string } | null> {
    const existing = await this.salaryStructureRepository.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException(SALARY_STRUCTURE_ERRORS.NOT_FOUND);
    }

    // A correction rewrites the structure from its start, so no payroll may use it yet
    // (a change from a date is an increment). Payroll of a cancelled month does not count.
    const lock = buildPayrollFromMonthQuery(
      existing.userId,
      this.dateTimeService.toDateString(existing.effectiveFrom),
    );
    const [payroll] = await this.dataSource.query(lock.query, lock.params);
    if (payroll) {
      throw new BadRequestException(
        SALARY_STRUCTURE_ERRORS.SALARY_EDIT_PAYROLL_EXISTS.replace(
          '{month}',
          String(payroll.month),
        ).replace('{year}', String(payroll.year)),
      );
    }

    // Store previous values for audit
    const previousValues = this.getSalarySnapshot(existing);

    // Update and recalculate the full-month figures under the rules
    const changes: Partial<UpdateSalaryStructureDto> = { ...updateDto };
    delete changes.reason;
    const updatedData: Partial<SalaryStructureEntity> = { ...changes, updatedBy };
    Object.assign(updatedData, await this.estimate({ ...existing, ...changes }));

    await this.dataSource.transaction(async (manager) => {
      await this.salaryStructureRepository.update({ id }, updatedData, manager);

      // Fetch updated record
      const updated = await this.salaryStructureRepository.findOne({ where: { id } });

      // Log the update
      await this.salaryChangeLogRepository.create(
        {
          salaryStructureId: id,
          changeType: SalaryChangeType.UPDATE,
          previousValues,
          newValues: this.getSalarySnapshot(updated),
          changedBy: updatedBy,
          reason: updateDto.reason || 'Salary structure update',
        },
        manager,
      );

      return updated;
    });

    return this.utilityService.getSuccessMessage(
      SALARY_FIELD_NAMES.SALARY_STRUCTURE,
      DataSuccessOperationType.UPDATE,
    );
  }

  /**
   * Earliest date an increment of the employee can start: the day after the current salary
   * starts, and not inside a month that already has payroll (cancelled payroll does not count).
   * Past dates are fine as long as that month's payroll is not generated yet.
   */
  private async getIncrementWindow(userId: string): Promise<IncrementWindow> {
    const current = await this.getActiveByUserId(userId);
    if (!current) {
      throw new NotFoundException(SALARY_STRUCTURE_ERRORS.NO_ACTIVE_STRUCTURE);
    }
    const currentFrom = this.dateTimeService.toDateString(current.effectiveFrom);
    const afterCurrent = this.shiftDays(currentFrom, 1);

    const latest = buildLatestPayrollMonthQuery(userId);
    const [payroll] = await this.dataSource.query(latest.query, latest.params);
    const lastPayroll = payroll
      ? { month: Number(payroll.month), year: Number(payroll.year), status: String(payroll.status) }
      : null;
    const afterPayroll = lastPayroll
      ? this.firstOfNextMonth(lastPayroll.month, lastPayroll.year)
      : null;

    return {
      earliestEffectiveFrom:
        afterPayroll && afterPayroll > afterCurrent ? afterPayroll : afterCurrent,
      currentFrom,
      afterPayroll,
      lastPayroll,
    };
  }

  async applyIncrement(
    incrementDto: ApplyIncrementDto,
    appliedBy: string,
  ): Promise<SalaryStructureEntity> {
    const {
      userId,
      incrementType,
      effectiveFrom,
      remarks,
      incrementPercentage,
      basic,
      hra,
      conveyanceAllowance,
      medicalAllowance,
      specialAllowance,
      pfApplicable,
    } = incrementDto;

    const effectiveDateStr =
      typeof effectiveFrom === 'string'
        ? effectiveFrom.split('T')[0]
        : this.dateTimeService.toDateString(new Date(effectiveFrom));

    // A past date is fine while that month has no payroll; it must start after the current salary.
    const window = await this.getIncrementWindow(userId);
    if (effectiveDateStr < window.earliestEffectiveFrom) {
      const { lastPayroll, afterPayroll } = window;
      if (lastPayroll && afterPayroll && effectiveDateStr < afterPayroll) {
        throw new BadRequestException(
          SALARY_STRUCTURE_ERRORS.INCREMENT_PAYROLL_EXISTS.replace(
            '{month}',
            String(lastPayroll.month),
          )
            .replace('{year}', String(lastPayroll.year))
            .replace('{status}', lastPayroll.status.toLowerCase())
            .replace('{from}', window.earliestEffectiveFrom),
        );
      }
      throw new BadRequestException(
        SALARY_STRUCTURE_ERRORS.INCREMENT_BEFORE_CURRENT.replace('{date}', window.currentFrom),
      );
    }

    const effectiveDate = new Date(effectiveFrom);

    // Get current active salary structure
    const currentStructure = await this.getActiveByUserId(userId);
    if (!currentStructure) {
      throw new NotFoundException(SALARY_STRUCTURE_ERRORS.NO_ACTIVE_STRUCTURE);
    }

    return this.dataSource.transaction(async (manager) => {
      // Use values directly from DTO - no automatic calculation
      const newSalaryData: Partial<SalaryStructureEntity> = {
        userId,
        basic,
        hra,
        conveyanceAllowance,
        medicalAllowance,
        specialAllowance,
        pfApplicable: pfApplicable ?? currentStructure.pfApplicable,
        effectiveFrom: effectiveDate,
        incrementPercentage: incrementPercentage || 0,
        incrementType,
        previousStructureId: currentStructure.id,
        remarks,
        createdBy: appliedBy,
      };

      // Deactivate current structure (set effectiveTo)
      const dayBeforeEffective = new Date(effectiveDate);
      dayBeforeEffective.setDate(dayBeforeEffective.getDate() - 1);
      await this.salaryStructureRepository.update(
        { id: currentStructure.id },
        {
          effectiveTo: dayBeforeEffective,
          isActive: false,
          updatedBy: appliedBy,
        },
        manager,
      );

      // Create new salary structure
      Object.assign(newSalaryData, await this.estimate(newSalaryData));
      const newStructure = await this.salaryStructureRepository.create(newSalaryData, manager);

      // Log the increment
      const incrementInfo = incrementPercentage ? ` (${incrementPercentage}%)` : '';
      await this.salaryChangeLogRepository.create(
        {
          salaryStructureId: newStructure.id,
          changeType: SalaryChangeType.INCREMENT,
          previousValues: this.getSalarySnapshot(currentStructure),
          newValues: this.getSalarySnapshot(newStructure),
          changedBy: appliedBy,
          reason: `${incrementType} increment${incrementInfo}`,
        },
        manager,
      );

      return newStructure;
    });
  }

  /**
   * Revises every active employee's structure under the payroll rules in force on `effectiveFrom`:
   * the gross (basic + HRA + special) is split again by the salary split rule and PF / ESIC / net /
   * CTC worked out again. A structure already starting on or after that date is updated in place;
   * otherwise it is closed the day before and a new one starts. Employees whose figures already
   * match are left alone, and those with a payroll generated for that month or later are skipped.
   */
  async applyPayrollRules(
    dto: ApplyPayrollRulesDto,
    appliedBy: string,
    timezone?: string,
  ): Promise<PayrollRulesApplyResult> {
    const date = dto.effectiveFrom.slice(0, 10);
    if (this.dateTimeService.isPastDate(date, timezone)) {
      throw new BadRequestException(SALARY_STRUCTURE_ERRORS.EFFECTIVE_FROM_PAST);
    }
    const rules = await this.rulesOn(date);
    if (!rules) {
      throw new BadRequestException(
        SALARY_STRUCTURE_ERRORS.PAYROLL_RULES_INVALID.replace('{date}', date),
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const result: PayrollRulesApplyResult = { revised: 0, unchanged: 0, skipped: [] };
      const structures = await manager
        .getRepository(SalaryStructureEntity)
        .find({ where: { isActive: true }, relations: ['user'] });

      for (const current of structures) {
        const { user } = current;
        if (!user || user.deletedAt || user.status !== 'ACTIVE') continue;

        const gross =
          Number(current.basic || 0) +
          Number(current.hra || 0) +
          Number(current.specialAllowance || 0);
        const target: Partial<SalaryStructureEntity> = {
          ...splitGross(gross, rules),
          conveyanceAllowance: current.conveyanceAllowance,
          medicalAllowance: current.medicalAllowance,
          pfApplicable: current.pfApplicable,
          effectiveFrom: new Date(date),
        };
        Object.assign(target, await this.estimate(target));

        if (
          RULE_DRIVEN_SALARY_FIELDS.every((f) => Number(current[f] ?? 0) === Number(target[f] ?? 0))
        ) {
          result.unchanged++;
          continue;
        }

        const { query, params } = buildPayrollFromMonthQuery(current.userId, date);
        const [locked] = await manager.query(query, params);
        if (locked) {
          result.skipped.push({
            employeeName: `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim(),
            employeeId: user.employeeId ?? null,
            reason: SALARY_STRUCTURE_ERRORS.PAYROLL_ALREADY_GENERATED.replace(
              '{month}',
              String(locked.month),
            )
              .replace('{year}', String(locked.year))
              .replace('{status}', String(locked.status).toLowerCase()),
          });
          continue;
        }

        const reason = `Payroll rules applied from ${date}`;
        const previousValues = this.getSalarySnapshot(current);

        if (this.dateTimeService.toDateString(current.effectiveFrom) >= date) {
          const changes: Partial<SalaryStructureEntity> = { ...target, updatedBy: appliedBy };
          delete changes.effectiveFrom;
          await this.salaryStructureRepository.update({ id: current.id }, changes, manager);
          const updated = await manager
            .getRepository(SalaryStructureEntity)
            .findOneByOrFail({ id: current.id });
          await this.salaryChangeLogRepository.create(
            {
              salaryStructureId: current.id,
              changeType: SalaryChangeType.RULES_UPDATE,
              previousValues,
              newValues: this.getSalarySnapshot(updated),
              changedBy: appliedBy,
              reason,
            },
            manager,
          );
        } else {
          const dayBefore = new Date(date);
          dayBefore.setDate(dayBefore.getDate() - 1);
          await this.salaryStructureRepository.update(
            { id: current.id },
            { effectiveTo: dayBefore, isActive: false, updatedBy: appliedBy },
            manager,
          );
          const created = await this.salaryStructureRepository.create(
            {
              ...target,
              userId: current.userId,
              incrementType: IncrementType.RULES_UPDATE,
              incrementPercentage: 0,
              previousStructureId: current.id,
              remarks: reason,
              createdBy: appliedBy,
            },
            manager,
          );
          await this.salaryChangeLogRepository.create(
            {
              salaryStructureId: created.id,
              changeType: SalaryChangeType.RULES_UPDATE,
              previousValues,
              newValues: this.getSalarySnapshot(created),
              changedBy: appliedBy,
              reason,
            },
            manager,
          );
        }
        result.revised++;
      }
      return result;
    });
  }

  /**
   * Structures with the employee's monthly food allowance as it is paid (own amount, else the
   * food_allowance configuration in force today). Food allowance is not part of the structure.
   */
  async findAll(options: GetSalaryStructureDto) {
    const result = await this.salaryStructureRepository.findAll(options);
    const companyAmount = await this.getCompanyFoodAllowance();
    return {
      ...result,
      records: result.records.map((record) => ({
        ...record,
        foodAllowanceMonthly:
          record.user?.foodAllowanceMonthly !== null &&
          record.user?.foodAllowanceMonthly !== undefined
            ? Number(record.user.foodAllowanceMonthly)
            : companyAmount,
      })),
    };
  }

  // ==================== Food allowance ====================

  /** Company monthly food allowance in force today (food_allowance configuration). */
  async getCompanyFoodAllowance(): Promise<number> {
    const { query, params } = buildConfigVersionOnDateQuery(
      CONFIGURATION_KEYS.FOOD_ALLOWANCE,
      this.dateTimeService.getTodayString(),
    );
    const [setting] = await this.dataSource.query(query, params);
    return Number(setting?.value ?? 0) || 0;
  }

  /**
   * Company monthly food allowance from a date (today or later): a new version of the
   * food_allowance configuration, or the version already starting that day updated. Employees
   * without their own amount follow it; daily credits read it by date.
   */
  async updateCompanyFoodAllowance(
    dto: UpdateCompanyFoodAllowanceDto,
    updatedBy: string,
    timezone?: string,
  ): Promise<{ message: string }> {
    const date = dto.effectiveFrom.slice(0, 10);
    if (this.dateTimeService.isPastDate(date, timezone)) {
      throw new BadRequestException(SALARY_STRUCTURE_ERRORS.FOOD_ALLOWANCE_EFFECTIVE_FROM_PAST);
    }
    const lookup = buildCompanyFoodAllowanceVersionQuery(date);
    const [config] = await this.dataSource.query(lookup.query, lookup.params);
    if (!config) {
      throw new NotFoundException(SALARY_STRUCTURE_ERRORS.FOOD_ALLOWANCE_CONFIG_NOT_FOUND);
    }
    const write = config.versionId
      ? buildUpdateCompanyFoodAllowanceQuery(config.versionId, dto.amount, updatedBy)
      : buildInsertCompanyFoodAllowanceQuery(config.configId, dto.amount, date, updatedBy);
    await this.dataSource.query(write.query, write.params);
    return { message: SALARY_STRUCTURE_RESPONSES.COMPANY_FOOD_ALLOWANCE_UPDATED };
  }

  /** Every employee on payroll with the food allowance they get. */
  async getFoodAllowances(page = 1, limit = 25, search?: string): Promise<FoodAllowanceList> {
    const companyAmount = await this.getCompanyFoodAllowance();
    const { query, params } = buildFoodAllowanceListQuery(page, limit, search);
    const rows: (Omit<FoodAllowanceRow, 'monthlyAmount'> & { totalCount: string })[] =
      await this.dataSource.query(query, params);
    const total = rows.length > 0 ? Number(rows[0].totalCount) : 0;
    return {
      companyAmount,
      records: rows.map((row) => ({
        userId: row.userId,
        employeeId: row.employeeId,
        employeeName: row.employeeName,
        ownAmount: row.ownAmount,
        monthlyAmount: row.ownAmount ?? companyAmount,
      })),
      total,
      page,
      limit,
    };
  }

  /**
   * Sets an employee's own food allowance. The company amount (or empty) clears it, so the
   * employee follows the company amount when it changes. Applies to credits from now on.
   */
  async updateFoodAllowance(
    userId: string,
    dto: UpdateFoodAllowanceDto,
    updatedBy: string,
    timezone?: string,
  ): Promise<{ message: string }> {
    const companyAmount = await this.getCompanyFoodAllowance();
    const amount =
      dto.amount === null || dto.amount === undefined || Number(dto.amount) === companyAmount
        ? null
        : Number(dto.amount);

    await this.dataSource.transaction(async (manager) => {
      const [user] = await manager.query(
        `SELECT id FROM users WHERE id = $1 AND "deletedAt" IS NULL`,
        [userId],
      );
      if (!user) throw new NotFoundException(SALARY_STRUCTURE_ERRORS.USER_NOT_FOUND);
      await this.setFoodAllowance(
        manager,
        userId,
        amount,
        updatedBy,
        this.dateTimeService.getTodayString(timezone),
      );
    });

    return { message: SALARY_STRUCTURE_RESPONSES.FOOD_ALLOWANCE_UPDATED };
  }

  /**
   * Food allowance from a date: closes the open history row, adds the new one, syncs the user.
   * Daily credits read the history, so every change of the amount must go through here.
   */
  async setFoodAllowance(
    manager: EntityManager,
    userId: string,
    amount: number | null,
    updatedBy: string,
    effectiveFrom: string,
  ): Promise<void> {
    // Close the current open history row the day before
    await manager.query(
      `UPDATE user_food_allowance_history
          SET "effectiveTo" = ($1::date - interval '1 day')::date
        WHERE "userId" = $2 AND "effectiveTo" IS NULL`,
      [effectiveFrom, userId],
    );

    // Insert the new history row
    await manager.query(
      `INSERT INTO user_food_allowance_history
         ("userId", amount, "effectiveFrom", "effectiveTo", "changedBy", "changedAt")
       VALUES ($1, $2, $3, NULL, $4, now())`,
      [userId, amount, effectiveFrom, updatedBy],
    );

    // Keep the flat column in sync (used by the daily credit cron as a cache)
    await manager.query(
      `UPDATE users SET "foodAllowanceMonthly" = $2, "updatedBy" = $3, "updatedAt" = now()
        WHERE id = $1`,
      [userId, amount, updatedBy],
    );
  }

  /** History of food allowance changes for one employee, most-recent first. */
  async getFoodAllowanceHistory(userId: string): Promise<FoodAllowanceHistoryItem[]> {
    const { query, params } = buildFoodAllowanceHistoryQuery(userId);
    const rows: FoodAllowanceHistoryRow[] = await this.dataSource.query(query, params);
    return rows.map((r) => ({
      id: r.id,
      amount: r.amount !== null ? Number(r.amount) : null,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo ?? null,
      changedAt: r.changedAt,
      changedBy: {
        name: `${r.changedByFirstName} ${r.changedByLastName}`.trim(),
        employeeId: r.changedByEmployeeId ?? null,
      },
    }));
  }

  /**
   * Food allowance amount for a user on a specific date — used by the attendance crediting logic
   * so the correct amount is credited even if changed retroactively.
   */
  async getFoodAllowanceOnDate(userId: string, dateStr: string): Promise<number | null> {
    const { query, params } = buildFoodAllowanceOnDateQuery(userId, dateStr);
    const [row] = await this.dataSource.query(query, params);
    if (!row) return null;
    return row.amount !== null ? Number(row.amount) : null;
  }

  async findOne(id: string): Promise<SalaryStructureEntity> {
    const structure = await this.salaryStructureRepository.findOne({
      where: { id },
      relations: [
        'user',
        'createdByUser',
        'updatedByUser',
        'changeLogs',
        'changeLogs.changedByUser',
      ],
    });
    if (!structure) {
      throw new NotFoundException(SALARY_STRUCTURE_ERRORS.NOT_FOUND);
    }
    return structure;
  }

  async findActiveByUserId(userId: string): Promise<SalaryStructureEntity> {
    const structure = await this.getActiveByUserId(userId);
    if (!structure) {
      throw new NotFoundException(SALARY_STRUCTURE_ERRORS.NO_ACTIVE_STRUCTURE);
    }
    return structure;
  }

  async findEffectiveOnDate(userId: string, date: Date): Promise<SalaryStructureEntity | null> {
    return await this.salaryStructureRepository.findOne({
      where: {
        userId,
        isActive: true,
        effectiveFrom: LessThanOrEqual(date),
      },
      order: { effectiveFrom: SortOrder.DESC },
    });
  }

  async findSalaryHistory(userId: string): Promise<SalaryStructureEntity[]> {
    const { query, params } = buildSalaryHistoryQuery(userId);
    return await this.salaryStructureRepository.executeRawQuery(query, params);
  }

  async getChangeHistory(salaryStructureId: string) {
    return this.salaryChangeLogRepository.getChangeHistoryWithLimitedFields(salaryStructureId);
  }

  private async getActiveByUserId(userId: string): Promise<SalaryStructureEntity | null> {
    return await this.salaryStructureRepository.findOne({
      where: {
        userId,
        isActive: true,
        effectiveTo: IsNull(),
      },
      order: { effectiveFrom: SortOrder.DESC },
    });
  }

  // ==================== Private Helpers ====================

  /** YYYY-MM-DD moved by some days. */
  private shiftDays(date: string, days: number): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  /** YYYY-MM-DD of the 1st of the month after month/year. */
  private firstOfNextMonth(month: number, year: number): string {
    return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  }

  /**
   * Full-month deductions, net and CTC of a structure under the payroll rules in force on its
   * effective date (the payroll itself is always worked out by the payroll engine).
   */
  /** PF, ESIC, take-home and CTC for a salary not saved yet (e.g. a job offer), under the rules on a date. */
  async estimateFor(
    components: {
      basic: number;
      hra: number;
      conveyanceAllowance: number;
      medicalAllowance: number;
      specialAllowance: number;
    },
    pfApplicable: boolean,
    onDate: string,
  ): Promise<SalaryEstimate> {
    return estimateMonthlySalary(components, pfApplicable, await this.rulesOn(onDate));
  }

  private async estimate(structure: Partial<SalaryStructureEntity>): Promise<SalaryEstimate> {
    const date = this.dateTimeService.toDateString(structure.effectiveFrom ?? new Date());
    const rules = await this.rulesOn(date);
    return estimateMonthlySalary(
      {
        basic: Number(structure.basic || 0),
        hra: Number(structure.hra || 0),
        conveyanceAllowance: Number(structure.conveyanceAllowance || 0),
        medicalAllowance: Number(structure.medicalAllowance || 0),
        specialAllowance: Number(structure.specialAllowance || 0),
      },
      structure.pfApplicable ?? true,
      rules,
    );
  }

  /** Payroll rules version in force on a date, or null when there is none / it is invalid. */
  private async rulesOn(date: string): Promise<PayrollRules | null> {
    const { query, params } = buildConfigVersionOnDateQuery(CONFIGURATION_KEYS.PAYROLL_RULES, date);
    const [version] = await this.dataSource.query(query, params);
    return version && validatePayrollRules(version.value).length === 0
      ? (version.value as PayrollRules)
      : null;
  }

  private getSalarySnapshot(structure: SalaryStructureEntity): Record<string, any> {
    // Normalize effectiveFrom to YYYY-MM-DD string format for consistent storage
    let effectiveFromStr: string | null = null;
    if (structure.effectiveFrom) {
      const date =
        structure.effectiveFrom instanceof Date
          ? structure.effectiveFrom
          : new Date(structure.effectiveFrom);
      effectiveFromStr = date.toISOString().split('T')[0]; // YYYY-MM-DD format
    }

    return {
      basic: structure.basic,
      hra: structure.hra,
      conveyanceAllowance: structure.conveyanceAllowance,
      medicalAllowance: structure.medicalAllowance,
      specialAllowance: structure.specialAllowance,
      pfApplicable: structure.pfApplicable,
      grossSalary: structure.grossSalary,
      employeePf: structure.employeePf,
      employeeEsic: structure.employeeEsic,
      totalDeductions: structure.totalDeductions,
      netSalary: structure.netSalary,
      employerPf: structure.employerPf,
      employerEsic: structure.employerEsic,
      ctc: structure.ctc,
      effectiveFrom: effectiveFromStr,
    };
  }
}
