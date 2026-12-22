import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, MoreThan, MoreThanOrEqual, Not } from 'typeorm';
import { PayrollCalculationService } from '../payroll/payroll-calculation.service';
import { PayrollEntity } from '../payroll/entities/payroll.entity';
import { PayrollStatus } from '../payroll/constants/payroll.constants';
import { daysInMonth, maxDate, monthEnd, monthStart } from '../payroll/engine/payroll-dates';
import { buildAttendanceDaysQuery } from '../payroll/queries/payroll.queries';
import { AttendanceDayRow } from '../payroll/types/payroll-engine.types';
import { LeaveAccrualService } from '../leave-balances/leave-accrual.service';
import { ResignationEntity } from '../resignations/entities/resignation.entity';
import { ShortNoticeAction } from '../resignations/constants/resignation.constants';
import { shortNoticeDays } from '../resignations/resignation.rules';
import {
  CLEARANCE_LABELS,
  ClearanceItem,
  SettlementPayslipState,
} from './constants/final-settlement.constants';
import { calculateSettlement, roundMoney, toAttendanceDays } from './final-settlement.rules';
import {
  buildClearanceQuery,
  buildLedgerBalancesQuery,
  buildOpenItemsQuery,
  buildSettlementRowsQuery,
} from './queries/final-settlement.queries';
import {
  ClearanceCheck,
  SettlementAttendanceDay,
  SettlementCalculation,
  SettlementLedgerBalances,
  SettlementLedgerRow,
  SettlementOpenItems,
  SettlementSalary,
} from './final-settlement.types';

/**
 * Works a settlement out from live data: the payroll engine for the exit month, the leave ledger
 * for the leave left, the expense and fuel ledgers, and the resignation for the notice. Reads only.
 */
@Injectable()
export class FinalSettlementCalculatorService {
  constructor(
    private readonly payrollCalculationService: PayrollCalculationService,
    private readonly leaveAccrualService: LeaveAccrualService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * `settlementId` null: not saved yet, so nothing of it is on a ledger.
   * `strict`: every day up to the last working day must have final attendance. Otherwise open days
   * count as worked and are listed. A paid payslip has settled the attendance already.
   */
  async calculate(
    settlementId: string | null,
    userId: string,
    lastWorkingDate: string,
    resignation: ResignationEntity | null,
    strict: boolean,
  ): Promise<SettlementCalculation> {
    const month = Number(lastWorkingDate.slice(5, 7));
    const year = Number(lastWorkingDate.slice(0, 4));
    const payslips = await this.payslipsFrom(userId, month, year);
    const payslip = payslips.find((item) => item.month === month && item.year === year) ?? null;
    const isPaid = payslip?.status === PayrollStatus.PAID;
    const laterPaid = roundMoney(
      payslips
        .filter((item) => item !== payslip && item.status === PayrollStatus.PAID)
        .reduce((sum, item) => sum + Number(item.netPayable), 0),
    );

    const [work, leave, balances, rows] = await Promise.all([
      this.payrollCalculationService.calculate(userId, month, year, {
        until: lastWorkingDate,
        strict: strict && !isPaid,
      }),
      this.leaveAccrualService.exitLeavePreview(userId, lastWorkingDate),
      this.ledgerBalances(userId, settlementId),
      this.settlementRows(userId, settlementId),
    ]);
    const { result, employedFrom, employedTo } = work.snapshot;
    const paidTo = payslip?.calculation?.employedTo ?? monthEnd(month, year);
    const isRightDays = paidTo === lastWorkingDate;
    const estimate: SettlementSalary = {
      month,
      year,
      from: employedFrom,
      to: employedTo,
      daysInMonth: daysInMonth(month, year),
      payDays: result.payDays,
      lopDays: result.lopDays,
      monthlyGross: result.monthlyGross,
      gross: result.earnings.gross,
      employeePf: result.deductions.employeePf,
      esic: result.deductions.esic,
      net: result.netPayable,
      laterPaid,
    };
    const isPayslipUsed = !!payslip && (isPaid || isRightDays);

    return calculateSettlement(
      {
        lastWorkingDate,
        salary: isPayslipUsed ? this.payslipSalary(estimate, payslip, paidTo) : estimate,
        monthlyGross: result.monthlyGross,
        daysInMonth: estimate.daysInMonth,
        leave: leave.map(({ leaveCategory, financialYear, days }) => ({
          leaveCategory,
          financialYear,
          days,
        })),
        balances,
        noticeDaysToRecover: this.noticeDaysToRecover(resignation, lastWorkingDate),
        salaryDifference: roundMoney(
          (isPaid && !isRightDays ? estimate.net - Number(payslip.netPayable) : 0) - laterPaid,
        ),
        payslip: {
          state: this.payslipState(payslip, isRightDays),
          id: payslip?.id ?? null,
          status: payslip?.status ?? null,
        },
        rows,
        unsettledDates: isPaid ? [] : work.unsettledDates,
      },
      new Date(),
    );
  }

  private payslipState(
    payslip: PayrollEntity | null,
    isRightDays: boolean,
  ): SettlementPayslipState {
    if (!payslip) return SettlementPayslipState.NOT_MADE;
    if (payslip.status === PayrollStatus.PAID) return SettlementPayslipState.PAID;
    return isRightDays ? SettlementPayslipState.UNPAID : SettlementPayslipState.WRONG_DAYS;
  }

  /** The figures of the payslip itself, with any change HR made on it. */
  private payslipSalary(
    estimate: SettlementSalary,
    payslip: PayrollEntity,
    to: string,
  ): SettlementSalary {
    return {
      ...estimate,
      from: payslip.calculation?.employedFrom ?? monthStart(payslip.month, payslip.year),
      to,
      // Payslips made before pay days were stored only have the days present.
      payDays: Number(payslip.calculation ? payslip.payDays : payslip.presentDays),
      lopDays: Number(payslip.lopDays),
      gross: Number(payslip.grossEarnings),
      employeePf: Number(payslip.employeePf),
      esic: Number(payslip.esic),
      net: Number(payslip.netPayable),
    };
  }

  /** Every clearance item, with how many are still open. */
  async clearance(userId: string, lastWorkingDate: string): Promise<ClearanceCheck[]> {
    const { query, params } = buildClearanceQuery(userId, lastWorkingDate);
    const [row] = (await this.dataSource.query(query, params)) as Record<ClearanceItem, number>[];
    return Object.values(ClearanceItem).map((item) => ({
      item,
      label: CLEARANCE_LABELS[item],
      open: Number(row?.[item] ?? 0),
    }));
  }

  /** The open rows themselves: which asset, which leave, which expense. */
  async openItems(userId: string, lastWorkingDate: string): Promise<SettlementOpenItems> {
    const { query, params } = buildOpenItemsQuery(userId, lastWorkingDate);
    const [row] = (await this.dataSource.query(query, params)) as SettlementOpenItems[];
    return row;
  }

  /** The exit month day by day, from the date of joining if that is later. */
  async attendance(
    userId: string,
    dateOfJoining: string | null,
    lastWorkingDate: string,
    today: string,
  ): Promise<SettlementAttendanceDay[]> {
    const from = maxDate(`${lastWorkingDate.slice(0, 7)}-01`, dateOfJoining ?? '');
    const { query, params } = buildAttendanceDaysQuery(userId, from, lastWorkingDate);
    const rows = (await this.dataSource.query(query, params)) as AttendanceDayRow[];
    return toAttendanceDays(rows, from, lastWorkingDate, today);
  }

  /** Pass the transaction's manager to read the balance that is about to be settled. */
  async ledgerBalances(
    userId: string,
    settlementId: string | null,
    em: EntityManager = this.dataSource.manager,
  ): Promise<SettlementLedgerBalances> {
    const { query, params } = buildLedgerBalancesQuery(userId, settlementId);
    const [row] = (await em.query(query, params)) as Record<
      keyof SettlementLedgerBalances,
      string
    >[];
    return {
      expenseBalance: roundMoney(Number(row.expenseBalance)),
      expenseDue: roundMoney(Number(row.expenseDue)),
      fuelBalance: roundMoney(Number(row.fuelBalance)),
      fuelDue: roundMoney(Number(row.fuelDue)),
    };
  }

  /** What the settlement already put on the ledgers. */
  async settlementRows(
    userId: string,
    settlementId: string | null,
    em: EntityManager = this.dataSource.manager,
  ): Promise<SettlementLedgerRow[]> {
    if (!settlementId) return [];
    const { query, params } = buildSettlementRowsQuery(userId, settlementId);
    const rows = (await em.query(query, params)) as (Omit<SettlementLedgerRow, 'amount'> & {
      amount: string;
    })[];
    return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
  }

  /** Unserved notice days, only when HR chose to recover them. */
  private noticeDaysToRecover(
    resignation: ResignationEntity | null,
    lastWorkingDate: string,
  ): number {
    if (resignation?.shortNoticeAction !== ShortNoticeAction.RECOVER) return 0;
    return shortNoticeDays(
      String(resignation.submittedOn).slice(0, 10),
      lastWorkingDate,
      resignation.noticeDays,
    );
  }

  async isExitMonthPaid(userId: string, lastWorkingDate: string): Promise<boolean> {
    return await this.dataSource.getRepository(PayrollEntity).exists({
      where: {
        userId,
        month: Number(lastWorkingDate.slice(5, 7)),
        year: Number(lastWorkingDate.slice(0, 4)),
        status: PayrollStatus.PAID,
      },
    });
  }

  /** The exit month's payslip and any after it: the exit can be fixed after they were paid. */
  private async payslipsFrom(
    userId: string,
    month: number,
    year: number,
  ): Promise<PayrollEntity[]> {
    return await this.dataSource.getRepository(PayrollEntity).find({
      where: [
        { userId, year, month: MoreThanOrEqual(month), status: Not(PayrollStatus.CANCELLED) },
        { userId, year: MoreThan(year), status: Not(PayrollStatus.CANCELLED) },
      ],
    });
  }
}
