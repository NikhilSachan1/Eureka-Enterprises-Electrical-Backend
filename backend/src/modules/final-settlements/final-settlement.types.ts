import type { UserEntity } from '../users/entities/user.entity';
import type { ResignationEntity } from '../resignations/entities/resignation.entity';
import type { FinalSettlementEntity } from './entities/final-settlement.entity';
import { ShortNoticeAction } from '../resignations/constants/resignation.constants';
import {
  ClearanceItem,
  ExitType,
  FinalSettlementEventKind,
  FinalSettlementStatus,
  SettlementDayState,
  SettlementEntryKind,
  SettlementLineKind,
  SettlementPayslipState,
} from './constants/final-settlement.constants';

/** A step stored on the settlement row. */
export interface FinalSettlementEventEntry {
  kind: FinalSettlementEventKind;
  at: Date;
  by: string;
  note: string | null;
  /** The amount of the step: the net of the settlement, or what was settled or added. */
  netAmount: number | null;
}

export interface FinalSettlementEventView extends Omit<FinalSettlementEventEntry, 'by'> {
  actorName: string;
}

/** One line of the settlement; `amount` is signed: + paid to the employee, − recovered. */
export interface SettlementLine {
  kind: SettlementLineKind;
  label: string;
  /** How it was worked out, in words: "12 days × ₹1,000.00". */
  detail: string;
  amount: number;
}

/** The exit month's salary: from its payslip, or as the payslip would show it. */
export interface SettlementSalary {
  month: number;
  year: number;
  from: string;
  to: string;
  daysInMonth: number;
  payDays: number;
  lopDays: number;
  monthlyGross: number;
  gross: number;
  employeePf: number;
  esic: number;
  net: number;
  /** Net of payslips paid for months after the exit month (before the exit was known). */
  laterPaid: number;
}

export interface SettlementLeave {
  leaveCategory: string;
  financialYear: string;
  days: number;
}

/** An amount settled as an entry on the expense ledger: + paid to the employee, − recovered. */
export interface SettlementEntry {
  kind: SettlementEntryKind;
  label: string;
  detail: string;
  amount: number;
  /** On the ledger already; otherwise still to be added. */
  isAdded: boolean;
  /** Leave to take out of the balance, on a leave entry still to be added. */
  leave?: SettlementLeave;
}

/** The payslip of the exit month, made and paid in payroll. */
export interface SettlementPayslip {
  state: SettlementPayslipState;
  id: string | null;
  /** As in payroll; null while there is none. */
  status: string | null;
}

/** How far the settling is. */
export interface SettlementWork {
  payslip: SettlementPayslip;
  entries: SettlementEntry[];
  /** The ledgers as they stand; 0 is settled. */
  expenseBalance: number;
  fuelBalance: number;
  /** Something is on a ledger because of this settlement. */
  hasRows: boolean;
}

/** Everything the amount was worked out from; stored when the settlement is closed. */
export interface SettlementCalculation {
  calculatedAt: string;
  lastWorkingDate: string;
  /** Monthly gross ÷ days in the exit month: the rate for leave and notice days. */
  dailyGross: number;
  salary: SettlementSalary;
  leave: SettlementLeave[];
  /** Approved expense ledger without the rows of this settlement: debits minus credits. */
  expenseDue: number;
  fuelDue: number;
  noticeDaysRecovered: number;
  lines: SettlementLine[];
  netAmount: number;
  /** Days counted as worked although not final yet. */
  unsettledDates: string[];
  work: SettlementWork;
}

export interface ClearanceCheck {
  item: ClearanceItem;
  label: string;
  /** How many are still open; 0 is clear. */
  open: number;
}

export interface SettlementEmployee {
  id: string;
  name: string;
  employeeCode: string | null;
  designation: string | null;
  dateOfJoining: string | null;
  isActive: boolean;
}

export interface SettlementResignationInfo {
  id: string;
  submittedOn: string;
  noticeDays: number;
  shortNoticeDays: number;
  shortNoticeAction: ShortNoticeAction | null;
}

/** A settlement as HR sees it. */
export interface FinalSettlementView {
  id: string;
  status: FinalSettlementStatus;
  exitType: ExitType;
  exitNote: string | null;
  lastWorkingDate: string;
  netAmount: number;
  calculation: SettlementCalculation;
  employee: SettlementEmployee;
  resignation: SettlementResignationInfo | null;
  closedOn: string | null;
  /** Live while a draft; the state at closing afterwards. */
  clearance: ClearanceCheck[];
  isCleared: boolean;
  events: FinalSettlementEventView[];
  /** The viewer may work on it: it is open, and not their own. */
  canSettle: boolean;
  canCancel: boolean;
  hasDocuments: boolean;
}

/** What every settling step starts from. */
export interface SettlementReadiness {
  settlement: FinalSettlementEntity;
  user: UserEntity;
  lastWorkingDate: string;
  resignation: ResignationEntity | null;
}

/** An employee who is leaving and has no settlement yet. */
export interface SettlementCandidate {
  id: string;
  name: string;
  employeeCode: string | null;
  lastWorkingDate: string;
  exitType: ExitType;
}

/** What is still with the employee or waiting, item by item. */
export interface SettlementOpenItems {
  [ClearanceItem.ASSETS]: {
    id: string;
    assetCode: string | null;
    name: string;
    model: string | null;
    serialNumber: string | null;
    category: string;
    assetType: string;
    status: string;
    since: string | null;
  }[];
  [ClearanceItem.VEHICLES]: {
    id: string;
    registrationNo: string;
    brand: string;
    model: string;
    fuelType: string | null;
    status: string;
    since: string | null;
  }[];
  [ClearanceItem.SITES]: {
    id: string;
    name: string | null;
    company: string | null;
    role: string;
    since: string | null;
  }[];
  [ClearanceItem.PENDING_LEAVES]: {
    id: string;
    leaveCategory: string;
    fromDate: string;
    toDate: string;
    reason: string | null;
  }[];
  [ClearanceItem.PENDING_EXPENSES]: {
    id: string;
    date: string;
    category: string;
    description: string;
    amount: number;
    transactionType: string;
  }[];
  [ClearanceItem.PENDING_FUEL]: {
    id: string;
    date: string;
    vehicle: string | null;
    liters: number | null;
    amount: number;
    transactionType: string;
  }[];
  [ClearanceItem.PENDING_ATTENDANCE]: { id: string; date: string; status: string }[];
  [ClearanceItem.UNPAID_PAYSLIPS]: {
    id: string;
    month: number;
    year: number;
    netPayable: number;
    status: string;
  }[];
}

/** One day of the exit month, read the way payroll reads it. */
export interface SettlementAttendanceDay {
  date: string;
  /** Null: no attendance on that day. */
  status: string | null;
  state: SettlementDayState;
}

/** Everything behind a settlement, for its page. */
export interface FinalSettlementDetails {
  /** Null once closed or cancelled: nothing is checked any more. */
  openItems: SettlementOpenItems | null;
  /** The exit month, up to the last working day; empty once its payslip is paid. */
  attendance: SettlementAttendanceDay[];
}

/** A link to a PDF. */
export interface SettlementDocumentLink {
  url: string;
  key: string;
}

/** See buildLedgerBalancesQuery. */
export interface SettlementLedgerBalances {
  expenseBalance: number;
  expenseDue: number;
  fuelBalance: number;
  fuelDue: number;
}

/** A row the settlement made on a ledger; category null: the fuel ledger. */
export interface SettlementLedgerRow {
  category: string | null;
  description: string;
  amount: number;
}

/** What the pure calculation needs. */
export interface SettlementInputs {
  lastWorkingDate: string;
  salary: SettlementSalary;
  /** Monthly gross of the structure in force on the last working day. */
  monthlyGross: number;
  daysInMonth: number;
  /** Leave still to be paid out. */
  leave: SettlementLeave[];
  balances: SettlementLedgerBalances;
  noticeDaysToRecover: number;
  /** Salary paid for the wrong days: + the company still owes, − paid too much. */
  salaryDifference: number;
  payslip: SettlementPayslip;
  rows: SettlementLedgerRow[];
  unsettledDates: string[];
}

export interface SettlementDocumentData {
  companyName: string;
  companyAddress: string;
  companyLogo: string;
  refNumber: string;
  letterDate: string;
  employeeName: string;
  employeeFirstName: string;
  employeeCode: string | null;
  designation: string | null;
  dateOfJoining: string | null;
  lastWorkingDate: string;
  exitType: ExitType;
}

/** An approval or rejection of an expense or fuel entry that may belong to a settlement. */
export interface SettlementEntryDecision {
  /** Id of the first version of the entry. */
  entryId: string;
  transactionId: string | null;
  description: string | null;
  amount: number;
  transactionType: string;
  approvalStatus: string;
  reason: string | null;
  actorId: string;
}

/** Leave days paid out with one entry. */
export interface PaidOutLeave {
  leaveCategory: string;
  financialYear: string;
  days: string;
}

/** What the leaving employee sees of their own settlement: figures and what to return, no HR notes. */
export interface OwnSettlementView {
  status: FinalSettlementStatus;
  /** Leave, notice and salary corrections already on their expenses. */
  entries: {
    kind: SettlementEntryKind;
    label: string;
    detail: string;
    amount: number;
    addedAt: string | null;
    addedBy: string | null;
  }[];
  assets: { id: string; name: string; assetCode: string | null }[];
  vehicles: { id: string; registrationNo: string }[];
}
