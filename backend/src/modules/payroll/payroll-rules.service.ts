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
  buildRulesVersionDetailQuery,
  buildRulesVersionOnSameDateQuery,
  buildRulesVersionsPageQuery,
  buildUpdateRulesVersionQuery,
} from './queries/payroll-rules.queries';
import {
  PayrollRulesVersionDetail,
  PayrollRulesVersionDetailRow,
  PayrollRulesVersionSummary,
  PayrollRulesVersionSummaryRow,
  PayrollRulesVersionsPage,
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

  async listVersions(
    page = 1,
    limit = 10,
    fromDate: string | null = null,
    toDate: string | null = null,
  ): Promise<PayrollRulesVersionsPage> {
    const rows: PayrollRulesVersionSummaryRow[] = await this.run(
      buildRulesVersionsPageQuery(
        this.dateTimeService.getTodayString(),
        page,
        limit,
        fromDate,
        toDate,
      ),
    );
    return {
      records: rows.map((row) => this.toSummary(row)),
      total: rows.length ? Number(rows[0].total) : 0,
      page,
      limit,
    };
  }

  async getVersion(id: string): Promise<PayrollRulesVersionDetail> {
    const [row]: PayrollRulesVersionDetailRow[] = await this.run(
      buildRulesVersionDetailQuery(this.dateTimeService.getTodayString(), id),
    );
    if (!row) throw new NotFoundException(PAYROLL_ERRORS.RULES_VERSION_NOT_FOUND);
    return { ...this.toSummary(row), rules: row.rules, previousRules: row.previousRules ?? null };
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
    const version = await this.getVersion(id);
    if (version.payrollCount > 0)
      throw new BadRequestException(PAYROLL_ERRORS.RULES_VERSION_IN_USE);
    if (version.status !== 'UPCOMING') {
      throw new BadRequestException(PAYROLL_ERRORS.RULES_VERSION_STARTED);
    }
  }

  private toSummary(row: PayrollRulesVersionSummaryRow): PayrollRulesVersionSummary {
    const payrollCount = Number(row.payrollCount);
    return {
      id: row.id,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      status: row.status,
      payrollCount,
      editable: row.status === 'UPCOMING' && payrollCount === 0,
      createdByName: row.createdByName,
      createdAt: row.createdAt,
    };
  }

  private run<T = any>({ query, params }: { query: string; params: unknown[] }): Promise<T[]> {
    return this.dataSource.query(query, params);
  }
}
