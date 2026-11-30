import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DateTimeService } from 'src/utils/datetime';
import { validatePayrollRules } from './engine/payroll-rules.validator';
import { PAYROLL_ERRORS, PAYROLL_RESPONSES } from './constants/payroll.constants';
import { SavePayrollRulesVersionDto } from './dto/payroll-rules-version.dto';
import {
  buildDeleteRulesVersionQuery,
  buildInsertRulesVersionQuery,
  buildRulesConfigIdQuery,
  buildRulesVersionOnSameDateQuery,
  buildRulesVersionsListQuery,
  buildUpdateRulesVersionQuery,
} from './queries/payroll-rules.queries';
import {
  PayrollRulesVersionItem,
  PayrollRulesVersionRow,
  PayrollRulesVersionStatus,
} from './types/payroll-rules-version.types';

/**
 * Payroll rules versions. A version starts on its effective date and runs until the next one
 * starts. Payroll quotes the version it was worked out with, so only an upcoming version no
 * payroll has used can be edited or removed; any other change is a new version.
 */
@Injectable()
export class PayrollRulesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly dateTimeService: DateTimeService,
  ) {}

  async listVersions(): Promise<PayrollRulesVersionItem[]> {
    const { query, params } = buildRulesVersionsListQuery();
    const rows: PayrollRulesVersionRow[] = await this.dataSource.query(query, params);
    const today = this.dateTimeService.getTodayString();

    // Newest first: a version runs until the day before the newer one starts.
    let currentFound = false;
    return rows.map((row, i) => {
      const newer = i > 0 ? rows[i - 1].effectiveFrom : null;
      const effectiveTo = row.effectiveTo ?? (newer ? this.dayBefore(newer) : null);
      const startsLater = !!row.effectiveFrom && row.effectiveFrom > today;

      let status: PayrollRulesVersionStatus = 'PAST';
      if (startsLater) status = 'UPCOMING';
      else if (!currentFound) {
        status = 'CURRENT';
        currentFound = true;
      }

      return {
        id: row.id,
        effectiveFrom: row.effectiveFrom,
        effectiveTo,
        status,
        rules: row.rules,
        payrollCount: Number(row.payrollCount),
        editable: status === 'UPCOMING' && Number(row.payrollCount) === 0,
        createdByName: row.createdByName || null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });
  }

  async createVersion(
    dto: SavePayrollRulesVersionDto,
    createdBy: string,
    timezone?: string,
  ): Promise<{ id: string; message: string }> {
    const effectiveFrom = await this.assertSavable(dto, null, timezone);
    const [config] = await this.run(buildRulesConfigIdQuery());
    if (!config) throw new NotFoundException(PAYROLL_ERRORS.RULES_CONFIG_NOT_FOUND);

    const [created] = await this.run(
      buildInsertRulesVersionQuery(config.id, dto.rules, effectiveFrom, createdBy),
    );
    return { id: created.id, message: PAYROLL_RESPONSES.RULES_VERSION_CREATED };
  }

  async updateVersion(
    id: string,
    dto: SavePayrollRulesVersionDto,
    updatedBy: string,
    timezone?: string,
  ): Promise<{ message: string }> {
    await this.assertEditable(id);
    const effectiveFrom = await this.assertSavable(dto, id, timezone);
    await this.run(buildUpdateRulesVersionQuery(id, dto.rules, effectiveFrom, updatedBy));
    return { message: PAYROLL_RESPONSES.RULES_VERSION_UPDATED };
  }

  async deleteVersion(id: string, deletedBy: string): Promise<{ message: string }> {
    await this.assertEditable(id);
    await this.run(buildDeleteRulesVersionQuery(id, deletedBy));
    return { message: PAYROLL_RESPONSES.RULES_VERSION_DELETED };
  }

  /** Valid rules, a date today or later, and no other version starting the same day. */
  private async assertSavable(
    dto: SavePayrollRulesVersionDto,
    exceptId: string | null,
    timezone?: string,
  ): Promise<string> {
    const problems = validatePayrollRules(dto.rules);
    if (problems.length) {
      throw new BadRequestException(
        PAYROLL_ERRORS.INVALID_PAYROLL_RULES.replace('{problems}', problems.join('; ')),
      );
    }
    const effectiveFrom = dto.effectiveFrom.slice(0, 10);
    if (this.dateTimeService.isPastDate(effectiveFrom, timezone)) {
      throw new BadRequestException(PAYROLL_ERRORS.RULES_VERSION_DATE_PAST);
    }
    const [clash] = await this.run(buildRulesVersionOnSameDateQuery(effectiveFrom, exceptId));
    if (clash) throw new BadRequestException(PAYROLL_ERRORS.RULES_VERSION_DATE_TAKEN);
    return effectiveFrom;
  }

  private async assertEditable(id: string): Promise<void> {
    const version = (await this.listVersions()).find((v) => v.id === id);
    if (!version) throw new NotFoundException(PAYROLL_ERRORS.RULES_VERSION_NOT_FOUND);
    if (version.payrollCount > 0)
      throw new BadRequestException(PAYROLL_ERRORS.RULES_VERSION_IN_USE);
    if (version.status !== 'UPCOMING') {
      throw new BadRequestException(PAYROLL_ERRORS.RULES_VERSION_STARTED);
    }
  }

  private dayBefore(date: string): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  private run<T = any>({ query, params }: { query: string; params: unknown[] }): Promise<T[]> {
    return this.dataSource.query(query, params);
  }
}
