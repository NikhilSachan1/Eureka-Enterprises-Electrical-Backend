// Loaded first: the entities import each other, and this order resolves the cycle.
import { UserEntity } from '../users/entities/user.entity';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { DateTimeService } from 'src/utils/datetime/datetime.service';
import { ResignationEntity } from '../resignations/entities/resignation.entity';
import { ExpenseTrackerEntity } from '../expense-tracker/entities/expense-tracker.entity';
import { FuelExpenseEntity } from '../fuel-expense/entities/fuel-expense.entity';
import { LeaveLedgerEntryType } from '../leave-balances/constants/leave-ledger.constants';
import { FinalSettlementEntity } from './entities/final-settlement.entity';
import { FinalSettlementService } from './final-settlement.service';
import {
  ClearanceItem,
  ExitType,
  FinalSettlementEventKind,
  FinalSettlementStatus,
  SettlementLedger,
  SettlementLineKind,
  SettlementPayslipState,
} from './constants/final-settlement.constants';

jest.mock('env-configs', () => ({ Environments: {} }), { virtual: true });

const TODAY = '2027-01-20';
const EMPLOYEE = {
  id: 'emp-1',
  firstName: 'Asha',
  lastName: 'Verma',
  status: 'ACTIVE',
  lastWorkingDate: '2027-01-10',
};
const CALCULATION = {
  netAmount: 14400,
  leave: [{ leaveCategory: 'earned', financialYear: '2026-2027', days: 5 }],
  expenseDue: 1200,
  fuelDue: -300,
  lines: [],
  work: {
    payslip: { state: SettlementPayslipState.PAID, id: 'p-1', status: 'PAID' },
    entries: [],
    expenseBalance: 0,
    fuelBalance: 0,
    hasRows: true,
  },
};
const LEAVE_ENTRY = {
  kind: SettlementLineKind.LEAVE,
  label: 'Leave encashment',
  detail: '5 days',
  amount: 5000,
  isAdded: false,
  leave: CALCULATION.leave[0],
};
const NOTICE_ENTRY = {
  ...LEAVE_ENTRY,
  leave: undefined,
  kind: SettlementLineKind.NOTICE,
  amount: -2000,
};
const withWork = (work: object) => ({
  ...CALCULATION,
  work: { ...CALCULATION.work, ...work },
});
const PAYMENT = { paidFromAccountId: 'acc-1', paidOn: '2027-01-18' };
const DRAFT = {
  id: 'fs-1',
  userId: 'emp-1',
  status: FinalSettlementStatus.DRAFT,
  exitType: ExitType.RESIGNATION,
  lastWorkingDate: '2027-01-10',
  netAmount: 14400,
  calculation: CALCULATION,
  events: [],
  user: EMPLOYEE,
};
const CLEAR = Object.values(ClearanceItem).map((item) => ({ item, label: item, open: 0 }));

const setup = (
  settlement: object = DRAFT,
  clearance = CLEAR,
  calculation: object = CALCULATION,
) => {
  const settlements = {
    findOne: jest.fn().mockResolvedValue(settlement),
    find: jest.fn().mockResolvedValue([settlement]),
    create: jest.fn((value) => value),
    save: jest.fn((value) => Promise.resolve(value)),
    update: jest.fn(),
  };
  const resignations = {
    findOne: jest.fn().mockResolvedValue(null),
  };
  const users = {
    findOne: jest.fn().mockResolvedValue(EMPLOYEE),
    find: jest.fn().mockResolvedValue([{ id: 'hr-1', firstName: 'Hema', lastName: 'Rao' }]),
    update: jest.fn(),
  };
  const expenses = { save: jest.fn().mockResolvedValue({ id: 'exp-1' }) };
  const fuel = { save: jest.fn() };
  const repositories = new Map<unknown, object>([
    [FinalSettlementEntity, settlements],
    [UserEntity, users],
    [ExpenseTrackerEntity, expenses],
    [FuelExpenseEntity, fuel],
    [ResignationEntity, resignations],
  ]);
  const manager = {
    getRepository: (entity: unknown) => repositories.get(entity),
    query: jest.fn().mockResolvedValue([{ accountName: 'HDFC Current', accountNumber: '001234' }]),
  };
  const calculator = {
    calculate: jest.fn().mockResolvedValue(calculation),
    clearance: jest.fn().mockResolvedValue(clearance),
    openItems: jest.fn().mockResolvedValue({}),
    attendance: jest.fn().mockResolvedValue([]),
    isExitMonthPaid: jest.fn().mockResolvedValue(false),
    ledgerBalances: jest.fn().mockResolvedValue({ expenseBalance: 1200, fuelBalance: -300 }),
    settlementRows: jest.fn().mockResolvedValue([]),
  };
  const payroll = { generateForUser: jest.fn().mockResolvedValue({ netPayable: 9400 }) };
  const accrual = { settleForExit: jest.fn() };
  const ledger = { post: jest.fn() };
  const notifications = { notify: jest.fn() };
  const service = new FinalSettlementService(
    settlements as any,
    { ...manager, manager, transaction: (run: any) => run(manager) } as any,
    calculator as any,
    { formatDay: (day: string) => day } as any,
    payroll as any,
    accrual as any,
    ledger as any,
    {} as any,
    { getTodayString: () => TODAY, toDateString: new DateTimeService().toDateString } as any,
    {} as any,
    notifications as any,
  );
  return {
    service,
    notifications,
    settlements,
    resignations,
    users,
    expenses,
    fuel,
    calculator,
    payroll,
    accrual,
    ledger,
  };
};

describe('FinalSettlementService', () => {
  it('makes the payslip of the exit month once', async () => {
    const notMade = withWork({
      payslip: { state: SettlementPayslipState.NOT_MADE, id: null, status: null },
    });
    const { service, payroll, settlements } = setup(DRAFT, CLEAR, notMade);
    await service.makePayslip('fs-1', 'hr-1');
    expect(payroll.generateForUser).toHaveBeenCalledWith('emp-1', 1, 2027, 'hr-1');
    expect(settlements.update.mock.calls[0][1].events).toEqual([
      expect.objectContaining({ kind: FinalSettlementEventKind.PAYSLIP_MADE, netAmount: 9400 }),
    ]);

    const made = setup();
    await expect(made.service.makePayslip('fs-1', 'hr-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(made.payroll.generateForUser).not.toHaveBeenCalled();
  });

  it('adds leave and notice one by one, and takes the leave out', async () => {
    const { service, accrual, expenses, ledger, notifications } = setup(
      DRAFT,
      CLEAR,
      withWork({ entries: [LEAVE_ENTRY, NOTICE_ENTRY] }),
    );
    await service.addToExpense('fs-1', SettlementLineKind.LEAVE, 'hr-1');
    expect(notifications.notify).toHaveBeenLastCalledWith(
      expect.objectContaining({
        userIds: ['emp-1'],
        message: expect.stringMatching(
          /^Hema Rao added your leave encashment of .*5,000.* pays it/,
        ),
      }),
    );
    expect(accrual.settleForExit).toHaveBeenCalledWith('emp-1', '2027-01-10');
    expect(ledger.post).toHaveBeenCalledWith(
      expect.objectContaining({
        entryType: LeaveLedgerEntryType.EXIT_ENCASHMENT,
        days: -5,
        leaveCategory: 'earned',
        metadata: { finalSettlementId: 'fs-1', expenseId: 'exp-1' },
      }),
      expect.anything(),
    );
    expect(expenses.save).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'leave_encashment',
        transactionType: 'debit',
        amount: 5000,
        approvalStatus: 'approved',
        transactionId: 'fs-1',
      }),
    );
    expect(expenses.save).toHaveBeenCalledTimes(1);

    accrual.settleForExit.mockClear();
    ledger.post.mockClear();
    await service.addToExpense('fs-1', SettlementLineKind.NOTICE, 'hr-1');
    expect(accrual.settleForExit).not.toHaveBeenCalled();
    expect(ledger.post).not.toHaveBeenCalled();
    expect(expenses.save).toHaveBeenCalledTimes(2);
    expect(expenses.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: 'notice_recovery',
        transactionType: 'credit',
        amount: 2000,
      }),
    );
    expect(notifications.notify).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: expect.stringMatching(
          /a recovery of .*2,000.* for the notice not served.*recovered from you/,
        ),
      }),
    );
  });

  it('adds nothing twice', async () => {
    const { service, expenses, ledger } = setup(
      DRAFT,
      CLEAR,
      withWork({ entries: [{ ...LEAVE_ENTRY, isAdded: true }] }),
    );
    await expect(
      service.addToExpense('fs-1', SettlementLineKind.LEAVE, 'hr-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(expenses.save).not.toHaveBeenCalled();
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('leaves the leave balance alone when attendance is not final', async () => {
    const { service, calculator, accrual } = setup();
    calculator.calculate.mockRejectedValue(new BadRequestException('Attendance is not final'));
    await expect(
      service.addToExpense('fs-1', SettlementLineKind.LEAVE, 'hr-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(accrual.settleForExit).not.toHaveBeenCalled();
  });

  it('settles each ledger to 0: a credit when the company pays, a debit when it receives', async () => {
    const { service, expenses, fuel } = setup();
    await service.settleLedger(
      'fs-1',
      SettlementLedger.EXPENSE,
      { ...PAYMENT, amount: 1200 },
      'hr-1',
    );
    expect(expenses.save).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionType: 'credit',
        amount: 1200,
        paidFromAccountId: 'acc-1',
      }),
    );
    await service.settleLedger('fs-1', SettlementLedger.FUEL, { ...PAYMENT, amount: -300 }, 'hr-1');
    expect(fuel.save).toHaveBeenCalledWith(
      expect.objectContaining({ transactionType: 'debit', fuelAmount: 300 }),
    );
  });

  it('does not settle a balance that changed, or one that is already 0', async () => {
    const { service, calculator, expenses } = setup();
    const settle = (amount: number) =>
      service.settleLedger('fs-1', SettlementLedger.EXPENSE, { ...PAYMENT, amount }, 'hr-1');
    await expect(settle(1100)).rejects.toThrow(/balance changed/);
    calculator.ledgerBalances.mockResolvedValue({ expenseBalance: 0, fuelBalance: 0 });
    await expect(settle(1200)).rejects.toThrow(/Nothing is due/);
    expect(expenses.save).not.toHaveBeenCalled();
  });

  it('settles expenses only after leave and notice are on the ledger', async () => {
    const { service } = setup(DRAFT, CLEAR, withWork({ entries: [LEAVE_ENTRY] }));
    await expect(
      service.settleLedger('fs-1', SettlementLedger.EXPENSE, { ...PAYMENT, amount: 1200 }, 'hr-1'),
    ).rejects.toThrow(/first: Leave encashment/);
  });

  it('closes once all is settled, and archives the employee', async () => {
    const { service, users, settlements } = setup();
    await service.close('fs-1', {}, 'hr-1');
    expect(users.update).toHaveBeenCalledWith(
      { id: 'emp-1' },
      expect.objectContaining({ status: 'ARCHIVED' }),
    );
    expect(settlements.update).toHaveBeenCalledWith(
      { id: 'fs-1' },
      expect.objectContaining({ status: FinalSettlementStatus.CLOSED, closedBy: 'hr-1' }),
    );
  });

  it.each([
    [
      'the payslip is not paid',
      { payslip: { state: SettlementPayslipState.UNPAID, id: 'p-1', status: 'DRAFT' } },
      /payslip/,
    ],
    ['leave is not added', { entries: [LEAVE_ENTRY] }, /first: Leave encashment/],
    ['expense is due', { expenseBalance: 1200 }, /expense ledger first: ₹1,200.00/],
    ['fuel is due', { fuelBalance: -300 }, /fuel ledger first: ₹300.00/],
  ])('does not close while %s', async (_, work, message) => {
    const { service, users } = setup(DRAFT, CLEAR, withWork(work));
    await expect(service.close('fs-1', {}, 'hr-1')).rejects.toThrow(message);
    expect(users.update).not.toHaveBeenCalled();
  });

  it('does not close while anything is still with the employee', async () => {
    const open = CLEAR.map((check) =>
      check.item === ClearanceItem.ASSETS ? { ...check, open: 2 } : check,
    );
    const { service } = setup(DRAFT, open);
    await expect(service.close('fs-1', {}, 'hr-1')).rejects.toThrow(/ASSETS \(2 open\)/);
  });

  it('settles from the last working day on, not before', async () => {
    const at = (lastWorkingDate: string) => {
      const context = setup({ ...DRAFT, lastWorkingDate });
      context.users.findOne.mockResolvedValue({ ...EMPLOYEE, lastWorkingDate });
      return context.service.close('fs-1', {}, 'hr-1');
    };
    await expect(at('2027-01-21')).rejects.toBeInstanceOf(BadRequestException);
    await expect(at(TODAY)).resolves.toBeDefined();
  });

  it('blocks working on your own settlement, and on a closed one', async () => {
    const own = setup();
    await expect(own.service.close('fs-1', {}, 'emp-1')).rejects.toBeInstanceOf(ForbiddenException);
    const closed = setup({ ...DRAFT, status: FinalSettlementStatus.CLOSED });
    await expect(closed.service.close('fs-1', {}, 'hr-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('does not cancel once its amounts are on a ledger', async () => {
    const { service, calculator, settlements } = setup();
    calculator.settlementRows.mockResolvedValue([{ category: 'settlement', amount: -1200 }]);
    await expect(service.cancel('fs-1', { reason: 'x' }, 'hr-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(settlements.update).not.toHaveBeenCalled();
  });

  it('cancelling a draft leaves the exit as it is', async () => {
    const { service, users, settlements } = setup();
    await service.cancel('fs-1', { reason: 'Wrong month' }, 'hr-1');
    expect(settlements.update).toHaveBeenCalledWith(
      { id: 'fs-1' },
      expect.objectContaining({ status: FinalSettlementStatus.CANCELLED }),
    );
    expect(users.update).not.toHaveBeenCalled();
  });

  it('follows a resignation: starts a draft, or works the live one out again', async () => {
    const fresh = setup();
    fresh.settlements.findOne.mockResolvedValue(null);
    fresh.resignations.findOne.mockResolvedValue({ id: 'r-1', type: 'RESIGNATION' });
    expect(await fresh.service.syncWithResignation('emp-1', 'hr-1')).toBeNull();
    expect(fresh.settlements.save).toHaveBeenCalledWith(
      expect.objectContaining({ exitType: ExitType.RESIGNATION, resignationId: 'r-1' }),
    );

    const ended = setup();
    ended.settlements.findOne.mockResolvedValue(null);
    ended.resignations.findOne.mockResolvedValue({ type: 'TERMINATION', note: 'Misconduct' });
    expect(await ended.service.syncWithResignation('emp-1', 'hr-1')).toBeNull();
    expect(ended.settlements.save).toHaveBeenCalledWith(
      expect.objectContaining({ exitType: ExitType.TERMINATION, exitNote: 'Misconduct' }),
    );

    const live = setup();
    expect(await live.service.syncWithResignation('emp-1', 'hr-1')).toBeNull();
    expect(live.settlements.save).not.toHaveBeenCalled();
    expect(live.settlements.update).toHaveBeenCalled();
  });

  it('tells why a draft could not be made instead of failing', async () => {
    const { service, settlements, calculator } = setup();
    settlements.findOne.mockResolvedValue(null);
    calculator.calculate.mockRejectedValue(new BadRequestException('No salary structure.'));
    expect(await service.syncWithResignation('emp-1', 'hr-1')).toBe('No salary structure.');
  });

  it('lists what is open until the settlement is closed', async () => {
    const draft = setup();
    expect(await draft.service.details('fs-1')).toEqual({ openItems: {}, attendance: [] });
    expect(draft.calculator.attendance).toHaveBeenCalledWith('emp-1', null, '2027-01-10', TODAY);

    const closed = setup({ ...DRAFT, status: FinalSettlementStatus.CLOSED });
    expect(await closed.service.details('fs-1')).toEqual({ openItems: null, attendance: [] });
    expect(closed.calculator.openItems).not.toHaveBeenCalled();
  });

  it('shows the employee what to return and what is on their expenses, without HR notes', async () => {
    const { service, calculator } = setup(
      {
        ...DRAFT,
        events: [
          {
            kind: FinalSettlementEventKind.ADDED_TO_EXPENSE,
            at: '2027-01-12T05:00:00.000Z',
            by: 'hr-1',
            note: 'Leave encashment: 5 days',
            netAmount: 5000,
          },
        ],
      },
      CLEAR,
      withWork({ entries: [{ ...LEAVE_ENTRY, isAdded: true }, NOTICE_ENTRY] }),
    );
    calculator.openItems.mockResolvedValue({
      [ClearanceItem.ASSETS]: [{ id: 'a-1', name: 'Drill', assetCode: 'AST-1', model: 'X' }],
      [ClearanceItem.VEHICLES]: [],
    });
    const own = await service.ownOf('emp-1');
    expect(own).toEqual({
      status: FinalSettlementStatus.DRAFT,
      entries: [
        {
          kind: SettlementLineKind.LEAVE,
          label: 'Leave encashment',
          detail: '5 days',
          amount: 5000,
          addedAt: '2027-01-12T05:00:00.000Z',
          addedBy: 'Hema Rao',
        },
      ],
      assets: [{ id: 'a-1', name: 'Drill', assetCode: 'AST-1' }],
      vehicles: [],
    });
  });

  it('does not add amounts from older terms', async () => {
    const { service, resignations, ledger } = setup(
      DRAFT,
      CLEAR,
      withWork({ entries: [LEAVE_ENTRY] }),
    );
    resignations.findOne
      .mockResolvedValueOnce({ id: 'r-1', issueNumber: 1 })
      .mockResolvedValueOnce({ id: 'r-1', issueNumber: 2 });
    await expect(
      service.addToExpense('fs-1', SettlementLineKind.LEAVE, 'hr-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(ledger.post).not.toHaveBeenCalled();
  });
});
