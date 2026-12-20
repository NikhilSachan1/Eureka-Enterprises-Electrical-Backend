/**
 * Payroll rules in force for a month. Stored as a versioned configuration (payroll /
 * payroll_rules, one config_settings row per version with its effectiveFrom), so a rule change
 * applies from its date while older months keep the version they were run with.
 */
/** How a gross salary is split into components, for gross up to `upTo` (null = and above). */
export interface SalarySplitSlab {
  upTo: number | null;
  /** % of gross; the three add up to 100 */
  basicPercent: number;
  hraPercent: number;
  specialAllowancePercent: number;
}

export interface PayrollRules {
  pf: {
    enabled: boolean;
    /** Employee share, % of PF wages */
    employeeRate: number;
    /** Employer share split: EPS (pension) + EPF; together usually 12% */
    employerEpsRate: number;
    employerEpfRate: number;
    /** PF wages are capped here (statutory ₹15,000); 0 = no cap */
    wageCeiling: number;
    /** EPS is always worked on at most this wage (₹15,000) */
    epsWageCeiling: number;
  };
  esic: {
    enabled: boolean;
    employeeRate: number;
    employerRate: number;
    /** Covered when the monthly basic is at most this (₹21,000); ESIC is taken on basic, like PF */
    basicThreshold: number;
  };
  /** Gross → Basic / HRA / Special split used to fill the salary form; slabs ascending by upTo. */
  salarySplit: {
    slabs: SalarySplitSlab[];
  };
}

/** A versioned rules row as read for a month. */
export interface PayrollRulesVersion {
  id: string;
  effectiveFrom: string | null;
  rules: PayrollRules;
}

/** Monthly salary components of one salary structure (what payroll pays from). */
export interface SalaryComponents {
  basic: number;
  hra: number;
  conveyanceAllowance: number;
  medicalAllowance: number;
  specialAllowance: number;
}

/** Attendance of a stretch of days, counted the way payroll pays it. */
export interface AttendanceCounts {
  present: number;
  halfDay: number;
  paidLeave: number;
  holiday: number;
  absent: number;
  unpaidLeave: number;
}

/** Part of the month under one salary structure (a mid-month increment makes two). */
export interface PayrollSegment {
  salaryStructureId: string;
  from: string;
  to: string;
  components: SalaryComponents;
  pfApplicable: boolean;
  counts: AttendanceCounts;
}

export interface PayrollCalculationInput {
  daysInMonth: number;
  segments: PayrollSegment[];
  rules: PayrollRules;
  /** ESIC eligibility for the contribution period (decided by the caller) */
  esicApplicable: boolean;
}

export interface PayrollEarnings extends SalaryComponents {
  gross: number;
}

export interface PayrollDeductions {
  employeePf: number;
  esic: number;
  total: number;
}

export interface PayrollEmployerContribution {
  pfEps: number;
  pfEpf: number;
  esic: number;
}

export interface PayrollCalculation {
  /** present + half day × 0.5 + paid leave + holidays */
  payDays: number;
  /** absent + unpaid leave + half day × 0.5 */
  lopDays: number;
  counts: AttendanceCounts;
  /** Full-month gross of the structure(s), for reference */
  monthlyGross: number;
  /** What the LOP days cost (monthly gross share not earned) — for the payslip only */
  lopAmount: number;
  /** Earned basic PF is worked out on, up to the wage ceiling */
  pfWage: number;
  /** Earned basic ESIC is worked out on (0 when not covered) */
  esicWage: number;
  earnings: PayrollEarnings;
  deductions: PayrollDeductions;
  employer: PayrollEmployerContribution;
  netPayable: number;
}

/** Final day statuses payroll pays on. */
export type PayrollDayStatus =
  | 'present'
  | 'halfDay'
  | 'leave'
  | 'leaveWithoutPay'
  | 'holiday'
  | 'absent';

/** One active attendance row (a day may have several). */
export interface AttendanceDayRow {
  date: string;
  status: string;
  approvalStatus: string;
}

export interface ResolvedAttendance {
  days: Map<string, PayrollDayStatus>;
  /** Employed days with no attendance at all */
  missingDates: string[];
  /** Days still open (checked in / waiting for approval) */
  pendingDates: string[];
}
