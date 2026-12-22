import { SettlementLineKind, SettlementPayslipState } from './constants/final-settlement.constants';
import { calculateSettlement, formatMoney, toAttendanceDays } from './final-settlement.rules';
import { SettlementInputs, SettlementSalary } from './final-settlement.types';

const SALARY: SettlementSalary = {
  month: 1,
  year: 2027,
  from: '2027-01-01',
  to: '2027-01-10',
  daysInMonth: 31,
  payDays: 10,
  lopDays: 0,
  monthlyGross: 31000,
  gross: 10000,
  employeePf: 600,
  esic: 0,
  net: 9400,
  laterPaid: 0,
};

const inputs = (changes: Partial<SettlementInputs> = {}): SettlementInputs => ({
  lastWorkingDate: '2027-01-10',
  salary: SALARY,
  monthlyGross: 31000,
  daysInMonth: 31,
  leave: [{ leaveCategory: 'earned', financialYear: '2026-2027', days: 5 }],
  balances: { expenseBalance: 0, expenseDue: 0, fuelBalance: 0, fuelDue: 0 },
  noticeDaysToRecover: 0,
  salaryDifference: 0,
  payslip: { state: SettlementPayslipState.NOT_MADE, id: null, status: null },
  rows: [],
  unsettledDates: [],
  ...changes,
});

const NOW = new Date('2027-01-12T10:00:00Z');

describe('full and final settlement', () => {
  it('pays the salary and the leave left at the daily gross; no gratuity', () => {
    const result = calculateSettlement(inputs(), NOW);
    expect(result.dailyGross).toBe(1000);
    expect(result.lines.map((line) => [line.kind, line.amount])).toEqual([
      [SettlementLineKind.SALARY, 9400],
      [SettlementLineKind.LEAVE, 5000],
    ]);
    expect(result.netAmount).toBe(14400);
  });

  it('adds what the company owes on the ledgers and takes back what the employee holds', () => {
    const result = calculateSettlement(
      inputs({
        balances: { expenseBalance: 1250.5, expenseDue: 1250.5, fuelBalance: -800, fuelDue: -800 },
      }),
      NOW,
    );
    const expense = result.lines.find((line) => line.kind === SettlementLineKind.EXPENSE);
    const fuel = result.lines.find((line) => line.kind === SettlementLineKind.FUEL);
    expect(expense?.amount).toBe(1250.5);
    expect(expense?.label).toBe('Expense reimbursement');
    expect(fuel?.amount).toBe(-800);
    expect(fuel?.label).toBe('Fuel expense advance to recover');
    expect(result.netAmount).toBe(14400 + 1250.5 - 800);
  });

  it('deducts unserved notice days only when asked, and can end below zero', () => {
    const result = calculateSettlement(
      inputs({ leave: [], noticeDaysToRecover: 20, salary: { ...SALARY, net: 9400 } }),
      NOW,
    );
    const notice = result.lines.find((line) => line.kind === SettlementLineKind.NOTICE);
    expect(notice?.amount).toBe(-20000);
    expect(result.netAmount).toBe(-10600);
  });

  it('keeps the lines and the total the same once everything is settled', () => {
    const before = calculateSettlement(
      inputs({
        noticeDaysToRecover: 2,
        balances: { expenseBalance: 1000, expenseDue: 1000, fuelBalance: 0, fuelDue: 0 },
      }),
      NOW,
    );
    expect(before.work.entries.map(({ amount, isAdded }) => [amount, isAdded])).toEqual([
      [5000, false],
      [-2000, false],
    ]);
    const after = calculateSettlement(
      inputs({
        leave: [],
        noticeDaysToRecover: 2,
        balances: { expenseBalance: 0, expenseDue: 1000, fuelBalance: 0, fuelDue: 0 },
        rows: [
          { category: 'leave_encashment', description: '5 days', amount: 5000 },
          { category: 'notice_recovery', description: '2 days', amount: -2000 },
          { category: 'settlement', description: 'Settled', amount: -4000 },
        ],
      }),
      NOW,
    );
    expect(after.work.entries.every((entry) => entry.isAdded)).toBe(true);
    expect(after.netAmount).toBe(before.netAmount);
    expect(after.work.expenseBalance).toBe(0);
  });

  it('asks for the difference when the notice changes after it was added', () => {
    const { work } = calculateSettlement(
      inputs({
        leave: [],
        rows: [{ category: 'notice_recovery', description: '2 days', amount: -2000 }],
      }),
      NOW,
    );
    expect(work.entries.map(({ amount, isAdded }) => [amount, isAdded])).toEqual([
      [-2000, true],
      [2000, false],
    ]);
  });

  it('takes back salary paid for days after the last working day', () => {
    const { work, netAmount } = calculateSettlement(
      inputs({ leave: [], salaryDifference: -19740, salary: { ...SALARY, net: 29140 } }),
      NOW,
    );
    expect(work.entries).toEqual([
      expect.objectContaining({ kind: SettlementLineKind.SALARY_ADJUSTMENT, amount: -19740 }),
    ]);
    expect(netAmount).toBe(9400);
  });

  it('leaves out empty lines', () => {
    const result = calculateSettlement(
      inputs({ leave: [{ leaveCategory: 'earned', financialYear: '2026-2027', days: 0 }] }),
      NOW,
    );
    expect(result.lines).toHaveLength(1);
  });

  it('formats money the Indian way', () => {
    expect(formatMoney(123456.5)).toBe('₹1,23,456.50');
  });
});

describe('toAttendanceDays', () => {
  it('tells final, waiting, missing and coming days apart', () => {
    const rows = [
      { date: '2027-01-01', status: 'holiday', approvalStatus: 'not_applicable' },
      { date: '2027-01-02', status: 'present', approvalStatus: 'pending' },
    ];
    expect(toAttendanceDays(rows, '2027-01-01', '2027-01-05', '2027-01-04')).toEqual([
      { date: '2027-01-01', status: 'holiday', state: 'FINAL' },
      { date: '2027-01-02', status: 'present', state: 'PENDING' },
      { date: '2027-01-03', status: null, state: 'MISSING' },
      { date: '2027-01-04', status: null, state: 'UPCOMING' },
      { date: '2027-01-05', status: null, state: 'UPCOMING' },
    ]);
  });

  it('asks for the last working day on that day itself', () => {
    expect(toAttendanceDays([], '2027-01-04', '2027-01-04', '2027-01-04')).toEqual([
      { date: '2027-01-04', status: null, state: 'MISSING' },
    ]);
  });
});
