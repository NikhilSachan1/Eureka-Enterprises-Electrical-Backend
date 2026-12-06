import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Brackets,
  Repository,
  EntityManager,
  FindOneOptions,
  FindOptionsWhere,
  In,
  Not,
} from 'typeorm';
import { PayrollEntity } from './entities/payroll.entity';
import { PayrollStatusLogEntity } from './entities/payroll-status-log.entity';
import { PayrollLogAction, PayrollStatus } from './constants/payroll.constants';
import { GetPayrollDto } from './dto';
import { SortOrder, DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import { UtilityService } from 'src/utils/utility/utility.service';

@Injectable()
export class PayrollRepository {
  constructor(
    @InjectRepository(PayrollEntity)
    private readonly repository: Repository<PayrollEntity>,
    @InjectRepository(PayrollStatusLogEntity)
    private readonly logRepository: Repository<PayrollStatusLogEntity>,
    private readonly utilityService: UtilityService,
  ) {}

  async create(data: Partial<PayrollEntity>, entityManager?: EntityManager) {
    try {
      const repo = entityManager ? entityManager.getRepository(PayrollEntity) : this.repository;
      return await repo.save(data);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async createLog(data: Partial<PayrollStatusLogEntity>, entityManager?: EntityManager) {
    try {
      const repo = entityManager
        ? entityManager.getRepository(PayrollStatusLogEntity)
        : this.logRepository;
      return await repo.save(repo.create(data));
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  /** Activity of one payroll, oldest first, with who did each step. */
  async findLogs(payrollId: string) {
    try {
      return await this.logRepository
        .createQueryBuilder('log')
        .leftJoin('log.createdByUser', 'actor')
        .select([
          'log.id',
          'log.payrollId',
          'log.action',
          'log.fromStatus',
          'log.toStatus',
          'log.remarks',
          'log.changes',
          'log.createdBy',
          'log.createdAt',
          'actor.id',
          'actor.firstName',
          'actor.lastName',
        ])
        .where('log.payrollId = :payrollId', { payrollId })
        .orderBy('log.createdAt', 'ASC')
        .getMany();
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async findOne(options: FindOneOptions<PayrollEntity>, entityManager?: EntityManager) {
    try {
      const repo = entityManager ? entityManager.getRepository(PayrollEntity) : this.repository;
      return await repo.findOne(options);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async findAll(options: GetPayrollDto, entityManager?: EntityManager) {
    try {
      const repo = entityManager ? entityManager.getRepository(PayrollEntity) : this.repository;
      const { pageSize, page, sortOrder, sortField, userId, month, year, status, financialYear } =
        options;

      const queryBuilder = repo
        .createQueryBuilder('payroll')
        .leftJoinAndSelect('payroll.user', 'user')
        .leftJoinAndSelect('payroll.salaryStructure', 'salary')
        .leftJoin('payroll.generator', 'generator')
        .leftJoin('payroll.approver', 'approver')
        .leftJoin('payroll.payer', 'payer')
        .leftJoin('payroll.canceller', 'canceller')
        .leftJoin('payroll.paidFromAccount', 'paidFromAccount')
        .select([
          'payroll',
          'user.id',
          'user.firstName',
          'user.lastName',
          'user.email',
          'user.employeeId',
          'salary.id',
          'salary.grossSalary',
          'salary.netSalary',
          // Account the salary was paid from, for the list's Paid step
          'paidFromAccount.id',
          'paidFromAccount.accountName',
          'paidFromAccount.bankName',
          'paidFromAccount.accountNumber',
          // Who moved it through each status, for the list's status timeline
          ...['generator', 'approver', 'payer', 'canceller'].flatMap((alias) => [
            `${alias}.id`,
            `${alias}.firstName`,
            `${alias}.lastName`,
          ]),
        ]);

      if (userId) {
        queryBuilder.andWhere('payroll.userId = :userId', { userId });
      }

      if (month) {
        queryBuilder.andWhere('payroll.month = :month', { month });
      }

      if (year) {
        queryBuilder.andWhere('payroll.year = :year', { year });
      }

      if (status) {
        queryBuilder.andWhere('payroll.status = :status', { status });
      }

      if (financialYear) {
        // April to December of the first year, January to March of the next.
        const fyStartYear = Number(financialYear.slice(0, 4));
        queryBuilder.andWhere(
          new Brackets((fy) => {
            fy.where('(payroll.year = :fyStartYear AND payroll.month >= 4)', {
              fyStartYear,
            }).orWhere('(payroll.year = :fyEndYear AND payroll.month <= 3)', {
              fyEndYear: fyStartYear + 1,
            });
          }),
        );
      }

      const [records, totalRecords] = await queryBuilder
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .orderBy(
          `payroll.${sortField || DefaultPaginationValues.SORT_FIELD}`,
          (sortOrder as SortOrder) || SortOrder.DESC,
        )
        .getManyAndCount();

      const withActive = await this.markReplacedByActive(repo, records);
      const withEdits = await this.attachLastEdit(withActive);
      return this.utilityService.listResponse(withEdits, totalRecords);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  /**
   * Flags cancelled payroll whose employee already has a non-cancelled payroll for the same
   * month (it was generated again), so the screen does not offer "generate again" twice.
   */
  private async markReplacedByActive(repo: Repository<PayrollEntity>, records: PayrollEntity[]) {
    const cancelled = records.filter((r) => r.status === PayrollStatus.CANCELLED);
    if (!cancelled.length) {
      return records.map((r) => ({ ...r, hasActivePayroll: false }));
    }

    const active = await repo.find({
      select: { userId: true, month: true, year: true },
      where: {
        userId: In([...new Set(cancelled.map((r) => r.userId))]),
        status: Not(PayrollStatus.CANCELLED),
      },
    });
    const key = (r: Pick<PayrollEntity, 'userId' | 'month' | 'year'>) =>
      `${r.userId}:${r.month}:${r.year}`;
    const activeKeys = new Set(active.map(key));

    return records.map((r) => ({
      ...r,
      hasActivePayroll: r.status === PayrollStatus.CANCELLED && activeKeys.has(key(r)),
    }));
  }

  /**
   * Latest manual edit of each payroll since it was (re)generated: who, when, the reason and the
   * number of edits, so the list can show that a payslip was changed by hand and why.
   */
  private async attachLastEdit<T extends Pick<PayrollEntity, 'id'>>(records: T[]) {
    if (!records.length) return records.map((r) => ({ ...r, lastEdit: null }));

    const rows: {
      payrollId: string;
      at: Date;
      remarks: string | null;
      by: string | null;
      edits: number;
    }[] = await this.logRepository.query(
      `SELECT DISTINCT ON (l."payrollId")
              l."payrollId" AS "payrollId",
              l."createdAt" AS at,
              l.remarks,
              NULLIF(TRIM(CONCAT(u."firstName", ' ', u."lastName")), '') AS by,
              (COUNT(*) OVER (PARTITION BY l."payrollId"))::int AS edits
         FROM payroll_status_logs l
         JOIN payroll p ON p.id = l."payrollId"
         LEFT JOIN users u ON u.id = l."createdBy"
        WHERE l."payrollId" = ANY($1)
          AND l.action = $2
          AND l."createdAt" >= p."generatedAt"
        ORDER BY l."payrollId", l."createdAt" DESC`,
      [records.map((r) => r.id), PayrollLogAction.EDITED],
    );
    const byPayroll = new Map(rows.map((r) => [r.payrollId, r]));

    return records.map((r) => {
      const row = byPayroll.get(r.id);
      return {
        ...r,
        lastEdit: row ? { at: row.at, by: row.by, remarks: row.remarks, edits: row.edits } : null,
      };
    });
  }

  async update(
    identifierConditions: FindOptionsWhere<PayrollEntity>,
    updateData: Partial<PayrollEntity>,
    entityManager?: EntityManager,
  ) {
    try {
      const repo = entityManager ? entityManager.getRepository(PayrollEntity) : this.repository;
      return await repo.update(identifierConditions, updateData);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async delete(
    identifierConditions: FindOptionsWhere<PayrollEntity>,
    entityManager?: EntityManager,
  ) {
    try {
      const repo = entityManager ? entityManager.getRepository(PayrollEntity) : this.repository;
      return await repo.delete(identifierConditions);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async executeRawQuery(query: string, params: any[] = [], entityManager?: EntityManager) {
    try {
      const repo = entityManager ? entityManager.getRepository(PayrollEntity) : this.repository;
      return await repo.query(query, params);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }
}
