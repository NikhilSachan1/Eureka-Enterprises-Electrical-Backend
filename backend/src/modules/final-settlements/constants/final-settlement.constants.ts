import { ExitType } from '../../resignations/constants/resignation.constants';

/** Where a full and final settlement stands. */
export enum FinalSettlementStatus {
  /** Open: everything is read live, and each amount is settled where it belongs. */
  DRAFT = 'DRAFT',
  /** Everything is returned and settled. The employee is archived and the letters are ready. */
  CLOSED = 'CLOSED',
  /** Dropped before any money was settled in it. */
  CANCELLED = 'CANCELLED',
}

export { ExitType };

export enum FinalSettlementEventKind {
  STARTED = 'STARTED',
  /** The exit changed. */
  RECALCULATED = 'RECALCULATED',
  PAYSLIP_MADE = 'PAYSLIP_MADE',
  /** Leave, notice and salary corrections became entries on the expense ledger. */
  ADDED_TO_EXPENSE = 'ADDED_TO_EXPENSE',
  EXPENSE_SETTLED = 'EXPENSE_SETTLED',
  FUEL_SETTLED = 'FUEL_SETTLED',
  /** An entry of this settlement was rejected on the expense or fuel page. */
  ENTRY_REJECTED = 'ENTRY_REJECTED',
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}

/** One line of the settlement. */
export enum SettlementLineKind {
  /** Salary of the exit month, up to the last working day, after PF and ESIC. Paid by payroll. */
  SALARY = 'SALARY',
  /** Leave left, paid at the daily gross. */
  LEAVE = 'LEAVE',
  /** Expense ledger: reimbursement due (+) or money with the employee (−). */
  EXPENSE = 'EXPENSE',
  /** Fuel ledger, petro card fills left out: the same way as expenses. */
  FUEL = 'FUEL',
  /** Notice days not served, deducted at the daily gross when HR chose to recover them. */
  NOTICE = 'NOTICE',
  /** Payslips paid before the exit was known, for days after the last working day. */
  SALARY_ADJUSTMENT = 'SALARY_ADJUSTMENT',
}

/** Lines that are settled as an entry on the employee's expense ledger. */
export type SettlementEntryKind =
  | SettlementLineKind.LEAVE
  | SettlementLineKind.NOTICE
  | SettlementLineKind.SALARY_ADJUSTMENT;

/** The expense category of each entry; it also tells the entries of a settlement apart. */
export const SETTLEMENT_ENTRY_CATEGORY: Readonly<Record<SettlementEntryKind, string>> = {
  [SettlementLineKind.LEAVE]: 'leave_encashment',
  [SettlementLineKind.NOTICE]: 'notice_recovery',
  [SettlementLineKind.SALARY_ADJUSTMENT]: 'salary_adjustment',
};

/** How the employee is told about an entry added to their expenses. */
export const SETTLEMENT_ENTRY_FOR_EMPLOYEE: Readonly<
  Record<SettlementEntryKind, (amount: string) => string>
> = {
  [SettlementLineKind.LEAVE]: (amount) => `your leave encashment of ${amount}`,
  [SettlementLineKind.NOTICE]: (amount) => `a recovery of ${amount} for the notice not served`,
  [SettlementLineKind.SALARY_ADJUSTMENT]: (amount) => `a salary correction of ${amount}`,
};

export const SETTLEMENT_ENTRY_EFFECT = {
  PAY: 'The company pays it to you with your full and final.',
  RECOVER: 'It is recovered from you with your full and final.',
} as const;

export const SETTLEMENT_ENTRY_KINDS = Object.keys(
  SETTLEMENT_ENTRY_CATEGORY,
) as SettlementEntryKind[];

/** Where the payslip of the exit month stands. */
export enum SettlementPayslipState {
  NOT_MADE = 'NOT_MADE',
  /** Made for another last working day, and not paid yet: it has to be cancelled and made again. */
  WRONG_DAYS = 'WRONG_DAYS',
  UNPAID = 'UNPAID',
  PAID = 'PAID',
}

/** The ledgers settled from the settlement; the value is the URL segment. */
export enum SettlementLedger {
  EXPENSE = 'expense',
  FUEL = 'fuel',
}

/** What has to be done before the settlement can be closed. */
export enum ClearanceItem {
  ASSETS = 'ASSETS',
  VEHICLES = 'VEHICLES',
  SITES = 'SITES',
  PENDING_LEAVES = 'PENDING_LEAVES',
  PENDING_EXPENSES = 'PENDING_EXPENSES',
  PENDING_FUEL = 'PENDING_FUEL',
  PENDING_ATTENDANCE = 'PENDING_ATTENDANCE',
  UNPAID_PAYSLIPS = 'UNPAID_PAYSLIPS',
}

/** How far the attendance of one day is. */
export enum SettlementDayState {
  FINAL = 'FINAL',
  /** Checked in, or waiting for approval. */
  PENDING = 'PENDING',
  /** The day is over with no attendance. */
  MISSING = 'MISSING',
  UPCOMING = 'UPCOMING',
}

export const CLEARANCE_LABELS: Readonly<Record<ClearanceItem, string>> = {
  [ClearanceItem.ASSETS]: 'Assets returned',
  [ClearanceItem.VEHICLES]: 'Vehicles returned',
  [ClearanceItem.SITES]: 'Removed from sites',
  [ClearanceItem.PENDING_LEAVES]: 'No leave waiting for approval',
  [ClearanceItem.PENDING_EXPENSES]: 'No expense waiting for approval',
  [ClearanceItem.PENDING_FUEL]: 'No fuel expense waiting for approval',
  [ClearanceItem.PENDING_ATTENDANCE]: 'No attendance waiting for approval',
  [ClearanceItem.UNPAID_PAYSLIPS]: 'Payslips of other months paid',
};

export const FINAL_SETTLEMENT_PERMISSIONS = {
  VIEW: 'final-settlement.view-list',
  /** Start, cancel. */
  MANAGE: 'final-settlement.manage',
  /** Add leave and notice to the expense ledger; settle the expense and fuel ledgers. */
  PAY: 'final-settlement.pay',
  CLOSE: 'final-settlement.close',
} as const;

export const FINAL_SETTLEMENT_LIMITS = {
  NOTE_MAX_LENGTH: 2000,
} as const;

export const FINAL_SETTLEMENT_SORT_COLUMNS: Readonly<Record<string, string>> = {
  createdAt: 'settlement.createdAt',
  lastWorkingDate: 'settlement.lastWorkingDate',
  netAmount: 'settlement.netAmount',
};

/** The PDF of a closed settlement; the value is the URL segment. */
export enum SettlementDocument {
  RELIEVING_LETTER = 'relieving-letter',
}

export const FINAL_SETTLEMENT_DOCUMENTS = {
  STORAGE_PATH: 'final-settlements',
  RELIEVING_FILE: 'relieving-letter',
  MIME_TYPE: 'application/pdf',
  /** "EE/RL/2027/3F2A91C0" */
  RELIEVING_REF_PREFIX: 'EE/RL',
} as const;

/** The rows a settlement makes on the expense and fuel ledgers; `transactionId` is its id. */
export const SETTLEMENT_LEDGER_ENTRY = {
  EXPENSE_CATEGORY: 'settlement',
  PAYMENT_MODE: 'SYSTEM',
  DESCRIPTION: 'Settled in the full and final settlement',
  APPROVAL_REASON: 'Full and final settlement',
} as const;

export const FINAL_SETTLEMENT_ERRORS = {
  CALCULATION_FAILED: 'The amounts could not be worked out.',
  NOT_FOUND: 'Full and final settlement not found.',
  NOT_EMPLOYEE: 'Only an active employee can have a full and final settlement.',
  NO_LAST_DAY:
    'This employee has no last working day. Accept their resignation, or terminate them, first.',
  ALREADY_STARTED: 'This employee already has a full and final settlement.',
  OWN_SETTLEMENT: 'You cannot work on your own full and final settlement.',
  NOT_DRAFT: 'This settlement is not open any more. Reload the page.',
  NOT_CLOSED: 'Letters are ready once the settlement is closed.',
  CHANGED: 'Somebody else just changed this settlement. Reload the page and check it.',
  LAST_DAY_NOT_REACHED: 'The last working day is {day}. This can be done from that day on.',
  NOT_CLEARED: 'Clear these first: {items}.',
  PAYSLIP_EXISTS: 'The payslip of the last month is already made. Reload the page.',
  PAYSLIP_NOT_PAID: 'Make and pay the payslip of the last month first.',
  NOTHING_TO_ADD: 'Nothing is left to add to the expense ledger.',
  ADD_ENTRIES_FIRST: 'Add these to the expense ledger first: {items}.',
  NOTHING_DUE: 'Nothing is due on this ledger any more. Reload the page.',
  BALANCE_CHANGED: 'The balance changed since the page was opened. Reload the page and check it.',
  LEDGER_NOT_SETTLED: 'Settle the {ledger} ledger first: {amount} is still due.',
  HAS_ENTRIES:
    'Amounts of this settlement are already on the expense or fuel ledger, so it cannot be cancelled.',
  ENTRY_LOCKED:
    'This entry belongs to a full and final settlement that is not open any more, so it cannot be changed.',
  ENTRY_REJECTED:
    'This entry belongs to a full and final settlement. Add it again from the settlement page.',
  INVALID_DATE: 'This date is not valid.',
  RESIGNATION_CHANGED:
    'The resignation changed since this settlement was started. Work it out again.',
  PAID_ON_IN_FUTURE: 'The payment date cannot be in the future.',
  ACCOUNT_NOT_FOUND: 'This bank account was not found, or is not active.',
  DOCUMENT_RENDER: 'The document could not be created. Please try again in a while.',
} as const;

export const FINAL_SETTLEMENT_RESPONSES = {
  STARTED: 'Full and final settlement started as a draft.',
  PAYSLIP_MADE: 'Payslip made as a draft. Approve and pay it in Payroll.',
  ADDED_TO_EXPENSE: 'Added to the expense ledger.',
  LEDGER_SETTLED: 'Ledger settled.',
  CLOSED: 'Settlement closed. The employee is archived, and the letters are ready.',
  CANCELLED: 'Settlement cancelled.',
} as const;

/** Postgres error code for a unique index violation. */
export const POSTGRES_UNIQUE_VIOLATION = '23505';
