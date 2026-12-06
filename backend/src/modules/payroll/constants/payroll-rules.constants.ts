import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
import { PayrollRules, SalaryComponents } from '../types/payroll-engine.types';

/** Configuration key of the versioned payroll rules (module payroll). */
export const PAYROLL_RULES_CONFIG_KEY = CONFIGURATION_KEYS.PAYROLL_RULES;

/** Salary components payroll pays, in payslip order. */
export const SALARY_COMPONENT_KEYS: readonly (keyof SalaryComponents)[] = [
  'basic',
  'hra',
  'conveyanceAllowance',
  'medicalAllowance',
  'specialAllowance',
];

/**
 * Rules as of FY 2026-27. Seeded as the first version; a
 * change is a new version with its own effectiveFrom, never an edit of this one.
 */
export const DEFAULT_PAYROLL_RULES: PayrollRules = {
  pf: {
    enabled: true,
    employeeRate: 12,
    // The whole employer share goes to PF; nothing to pension (EPS).
    employerEpsRate: 0,
    employerEpfRate: 12,
    wageCeiling: 15000,
    epsWageCeiling: 0,
  },
  esic: {
    enabled: true,
    employeeRate: 0.75,
    employerRate: 3.25,
    grossThreshold: 21000,
  },
  salarySplit: {
    slabs: [
      { upTo: 30000, basicPercent: 70, hraPercent: 15, specialAllowancePercent: 15 },
      { upTo: null, basicPercent: 50, hraPercent: 25, specialAllowancePercent: 25 },
    ],
  },
};

/** ESIC contribution periods start in April and October; coverage holds for the whole period. */
export const ESIC_PERIOD_START_MONTHS = [4, 10] as const;

/** Attendance statuses that are final (anything else must be settled before payroll). */
export const PAYROLL_FINAL_ATTENDANCE = {
  PRESENT: 'present',
  HALF_DAY: 'halfDay',
  LEAVE: 'leave',
  LEAVE_WITHOUT_PAY: 'leaveWithoutPay',
  HOLIDAY: 'holiday',
  ABSENT: 'absent',
} as const;

/** When a day has more than one row, the first status in this list counts. */
export const PAYROLL_DAY_PRIORITY = [
  'present',
  'halfDay',
  'leave',
  'holiday',
  'leaveWithoutPay',
  'absent',
] as const;
