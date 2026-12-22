import { resolveAttendanceDays } from '../payroll/engine/attendance-days';
import { datesBetween } from '../payroll/engine/payroll-dates';
import { AttendanceDayRow } from '../payroll/types/payroll-engine.types';
import {
  SETTLEMENT_ENTRY_CATEGORY,
  SETTLEMENT_ENTRY_KINDS,
  SettlementDayState,
  SettlementEntryKind,
  SettlementLineKind,
} from './constants/final-settlement.constants';
import {
  SettlementAttendanceDay,
  SettlementCalculation,
  SettlementEntry,
  SettlementInputs,
  SettlementLine,
  SettlementSalary,
} from './final-settlement.types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Rupees to paise and back, so 0.1 + 0.2 stays 0.30. */
export const roundMoney = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

/** "₹1,23,456.50" */
export const formatMoney = (value: number): string =>
  `₹${Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const days = (count: number): string => `${count} day${count === 1 ? '' : 's'}`;

/** "1 Jan – 10 Jan 2027" */
const range = (from: string, to: string): string => {
  const label = (day: string) =>
    `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
  return `${label(from)} – ${label(to)} ${to.slice(0, 4)}`;
};

const salaryLine = (salary: SettlementSalary): SettlementLine => {
  const deductions = [
    salary.employeePf ? `PF ${formatMoney(salary.employeePf)}` : null,
    salary.esic ? `ESIC ${formatMoney(salary.esic)}` : null,
  ].filter(Boolean);
  return {
    kind: SettlementLineKind.SALARY,
    label: `Salary for ${MONTHS[salary.month - 1]} ${salary.year}`,
    detail: [
      `${range(salary.from, salary.to)}: ${salary.payDays} pay days of ${salary.daysInMonth}`,
      `gross ${formatMoney(salary.gross)}`,
      ...(deductions.length ? [`less ${deductions.join(' and ')}`] : []),
      ...(salary.laterPaid
        ? [`plus ${formatMoney(salary.laterPaid)} paid in payslips of later months`]
        : []),
    ].join(', '),
    amount: roundMoney(salary.net + salary.laterPaid),
  };
};

/** Expense or fuel ledger: + the company owes the employee, − the employee holds company money. */
const ledgerLine = (
  kind: SettlementLineKind.EXPENSE | SettlementLineKind.FUEL,
  due: number,
): SettlementLine | null => {
  const amount = roundMoney(due);
  if (!amount) return null;
  const name = kind === SettlementLineKind.EXPENSE ? 'Expense' : 'Fuel expense';
  return amount > 0
    ? {
        kind,
        label: `${name} reimbursement`,
        detail: 'Approved and not paid yet',
        amount,
      }
    : {
        kind,
        label: `${name} advance to recover`,
        detail: 'Advance paid and not spent',
        amount,
      };
};

const ENTRY_LABELS: Readonly<Record<SettlementEntryKind, string>> = {
  [SettlementLineKind.LEAVE]: 'Leave encashment',
  [SettlementLineKind.NOTICE]: 'Notice period not served',
  [SettlementLineKind.SALARY_ADJUSTMENT]: 'Salary paid for other days',
};

/**
 * What goes on the expense ledger: first the entries already there, then what is still missing.
 * Notice and salary are compared with what is on the ledger, so a later change of the exit gives
 * one more entry with the difference.
 */
const settlementEntries = (inputs: SettlementInputs, dailyGross: number): SettlementEntry[] => {
  const added = inputs.rows.flatMap(({ category, description, amount }): SettlementEntry[] => {
    const kind = SETTLEMENT_ENTRY_KINDS.find(
      (item) => SETTLEMENT_ENTRY_CATEGORY[item] === category,
    );
    return kind
      ? [{ kind, label: ENTRY_LABELS[kind], detail: description, amount, isAdded: true }]
      : [];
  });
  const missing = (kind: SettlementEntryKind, target: number): number =>
    roundMoney(
      target -
        added.filter((item) => item.kind === kind).reduce((sum, item) => sum + item.amount, 0),
    );
  const entry = (kind: SettlementEntryKind, amount: number, detail: string): SettlementEntry[] =>
    amount ? [{ kind, label: ENTRY_LABELS[kind], detail, amount, isAdded: false }] : [];

  const noticeDays = inputs.noticeDaysToRecover;
  return [
    ...added,
    ...inputs.leave.flatMap((leave) =>
      entry(
        SettlementLineKind.LEAVE,
        roundMoney(Math.max(0, leave.days) * dailyGross),
        `${days(leave.days)} of ${leave.leaveCategory} leave left × ${formatMoney(
          dailyGross,
        )} a day`,
      ).map((item) => ({ ...item, leave })),
    ),
    ...entry(
      SettlementLineKind.NOTICE,
      missing(SettlementLineKind.NOTICE, -roundMoney(noticeDays * dailyGross)),
      noticeDays
        ? `${days(noticeDays)} × ${formatMoney(dailyGross)} a day`
        : 'Notice is not recovered any more',
    ),
    ...entry(
      SettlementLineKind.SALARY_ADJUSTMENT,
      missing(SettlementLineKind.SALARY_ADJUSTMENT, inputs.salaryDifference),
      'Payslips were paid before the last working day was known',
    ),
  ];
};

/**
 * The settlement, line by line: the exit month's salary, the leave left at the daily gross, the
 * notice days to recover, and the expense and fuel ledgers. No gratuity. The lines stay the same
 * while they are settled one after the other. Pure: no data access.
 */
export const calculateSettlement = (
  inputs: SettlementInputs,
  calculatedAt: Date,
): SettlementCalculation => {
  const { salary, balances } = inputs;
  const dailyGross =
    inputs.daysInMonth > 0 ? roundMoney(inputs.monthlyGross / inputs.daysInMonth) : 0;
  const entries = settlementEntries(inputs, dailyGross);
  const lines: SettlementLine[] = [
    salaryLine(salary),
    ...entries.map(({ kind, label, detail, amount }) => ({ kind, label, detail, amount })),
    ledgerLine(SettlementLineKind.EXPENSE, balances.expenseDue),
    ledgerLine(SettlementLineKind.FUEL, balances.fuelDue),
  ].filter((line): line is SettlementLine => !!line);

  return {
    calculatedAt: calculatedAt.toISOString(),
    lastWorkingDate: inputs.lastWorkingDate,
    dailyGross,
    salary,
    leave: inputs.leave,
    expenseDue: roundMoney(balances.expenseDue),
    fuelDue: roundMoney(balances.fuelDue),
    noticeDaysRecovered: inputs.noticeDaysToRecover,
    lines,
    netAmount: roundMoney(lines.reduce((sum, line) => sum + line.amount, 0)),
    unsettledDates: inputs.unsettledDates,
    work: {
      payslip: inputs.payslip,
      entries,
      expenseBalance: roundMoney(balances.expenseBalance),
      fuelBalance: roundMoney(balances.fuelBalance),
      hasRows: inputs.rows.length > 0,
    },
  };
};

/** Every day from `from` to `to`, as payroll sees it. A day not over yet is not missing, except
 * the last one: the payslip can be made on it, so it has to be marked. */
export const toAttendanceDays = (
  rows: AttendanceDayRow[],
  from: string,
  to: string,
  today: string,
): SettlementAttendanceDay[] => {
  const { days: final, pendingDates } = resolveAttendanceDays(rows, from, to);
  return datesBetween(from, to).map((date) => {
    const status = final.get(date);
    if (status) return { date, status, state: SettlementDayState.FINAL };
    if (pendingDates.includes(date)) {
      const row = rows.find((item) => item.date === date);
      return { date, status: row?.status ?? null, state: SettlementDayState.PENDING };
    }
    const isDue = date < today || (date === today && date === to);
    const state = isDue ? SettlementDayState.MISSING : SettlementDayState.UPCOMING;
    return { date, status: null, state };
  });
};
