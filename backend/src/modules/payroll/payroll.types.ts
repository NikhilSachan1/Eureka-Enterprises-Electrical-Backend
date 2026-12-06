import { PayrollStatus } from './constants/payroll.constants';

export interface BulkPayrollResult {
  message: string;
  success: number;
  failed: number;
  skipped: number;
  errors: { userId: string; error: string }[];
}

/** Where the payroll of a month stands: generate → review → approve → pay. */
export interface PayrollMonthSummary {
  month: number;
  year: number;
  /** Payroll can be generated only once the month is over. */
  monthOver: boolean;
  /** Employees payroll runs for in the month. */
  eligible: number;
  /** Eligible employees with no payroll yet (or only a cancelled one). */
  pendingUserIds: string[];
  counts: Record<PayrollStatus, number>;
  /** Draft payslips with amounts changed by hand. */
  editedDrafts: number;
  /** Net payable of the payroll that is not cancelled. */
  netPayable: number;
  /** Net payable already paid. */
  paidNet: number;
}

/** Allowed status moves (cancel has its own endpoint). */
export const PAYROLL_STATUS_TRANSITIONS: Record<PayrollStatus, PayrollStatus[]> = {
  [PayrollStatus.DRAFT]: [PayrollStatus.GENERATED, PayrollStatus.APPROVED, PayrollStatus.CANCELLED],
  [PayrollStatus.GENERATED]: [PayrollStatus.APPROVED, PayrollStatus.CANCELLED],
  [PayrollStatus.APPROVED]: [PayrollStatus.PAID, PayrollStatus.CANCELLED],
  [PayrollStatus.PAID]: [],
  [PayrollStatus.CANCELLED]: [],
};

// ==================== Full & final ====================
export interface FnfSalaryCalculationInput {
  userId: string;
  lastWorkingDate: Date;
}

/** Exit-month salary up to the last working date (same engine as payroll). */
export interface FnfSalaryBreakdown {
  totalDaysInMonth: number;
  /** Paid days up to the last working date */
  daysWorked: number;
  payDays: number;
  lopDays: number;
  lopAmount: number;
  basicProrated: number;
  hraProrated: number;
  conveyanceAllowanceProrated: number;
  medicalAllowanceProrated: number;
  specialAllowanceProrated: number;
  grossEarnings: number;
  holidaysWorked: number;
  employeePf: number;
  esic: number;
  totalDeductions: number;
  presentDays: number;
  absentDays: number;
  halfDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  holidays: number;
  netSalary: number;
  /** Monthly gross ÷ days in month */
  dailySalary: number;
  /** Days counted as worked although attendance was not final yet */
  unsettledDates: string[];
}
