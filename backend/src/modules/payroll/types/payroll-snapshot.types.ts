import { PayrollCalculation, PayrollRules, PayrollSegment } from './payroll-engine.types';

/** Stored with every payroll: enough to explain (and reproduce) the payslip later. */
export interface PayrollCalculationSnapshot {
  rulesVersion: { id: string; effectiveFrom: string | null };
  rules: PayrollRules;
  /** Days the employee was employed in the month (joining / exit trim it). */
  employedFrom: string;
  employedTo: string;
  segments: PayrollSegment[];
  esicApplicable: boolean;
  /** Holidays worked: compensated in leave by the monthly leave settlement, not in salary */
  holidayWork: { days: number };
  result: PayrollCalculation;
}

/** What PayrollCalculationService works out for one employee and one stretch of a month. */
export interface PayrollWorkResult {
  userId: string;
  month: number;
  year: number;
  /** Structure in force on the last paid day */
  salaryStructureId: string;
  holidaysWorked: number;
  leaveDetails: { leaveCategory: string; leaveType: string; count: number }[];
  /** Days counted although not final (only when not strict, e.g. a full & final estimate) */
  unsettledDates: string[];
  snapshot: PayrollCalculationSnapshot;
}

export interface PayrollWorkOptions {
  /** Last day to pay (exit date); default the month end */
  until?: string;
  /**
   * Strict (payroll): every day must have final attendance and no leave may be pending.
   * Not strict (full & final estimate): open or missing days are counted as worked and listed.
   */
  strict: boolean;
}

/** Salary structure row as read for payroll. */
export interface PayrollStructureRow {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  basic: number;
  hra: number;
  conveyanceAllowance: number;
  medicalAllowance: number;
  specialAllowance: number;
  grossSalary: number;
  pfApplicable: boolean;
}

export interface PayrollEmployeeRow {
  id: string;
  dateOfJoining: string | null;
  lastWorkingDate: string | null;
  status: string;
}
