import { HolidayWorkCompensationType, PayrollStatus } from './constants/payroll.constants';

export interface HolidayWorkCompensationConfig {
  type: HolidayWorkCompensationType;
  leaveCategory?: string;
  leavePerHoliday?: number;
}

export interface BulkPayrollResult {
  message: string;
  success: number;
  failed: number;
  skipped: number;
  errors: { userId: string; error: string }[];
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
  holidayBonus: number;
  employeePf: number;
  tds: number;
  esic: number;
  professionalTax: number;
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
