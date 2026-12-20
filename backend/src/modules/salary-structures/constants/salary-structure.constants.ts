// ==================== Enums ====================
export enum IncrementType {
  INITIAL = 'INITIAL',
  ANNUAL = 'ANNUAL',
  PROMOTION = 'PROMOTION',
  CORRECTION = 'CORRECTION',
  OTHER = 'OTHER',
  RULES_UPDATE = 'RULES_UPDATE',
}

// ==================== Error Messages ====================
export const SALARY_STRUCTURE_ERRORS = {
  NOT_FOUND: 'Salary structure not found',
  USER_NOT_FOUND: 'User not found',
  EMPLOYEE_CANNOT_SPECIFY_USER_ID:
    'You cannot specify userId filter. Only your own records are accessible.',
  ALREADY_EXISTS: 'Active salary structure already exists for this user',
  EFFECTIVE_FROM_REQUIRED: 'Effective from date is required',
  EFFECTIVE_FROM_PAST: 'Effective from date cannot be in the past',
  INCREMENT_BEFORE_CURRENT:
    'The increment must start after {date}, when the current salary starts. To correct the current salary itself, use Edit Salary.',
  INCREMENT_PAYROLL_EXISTS:
    'Payroll for {month}/{year} is already generated ({status}). The increment can start from {from} or later.',
  INVALID_SALARY_COMPONENTS: 'All salary components must be non-negative',
  OVERLAPPING_STRUCTURE: 'Overlapping salary structure exists for the given date range',
  CANNOT_EDIT_PAST_STRUCTURE: 'Cannot edit salary structure that has already been used in payroll',
  NO_ACTIVE_STRUCTURE: 'No active salary structure found for this user',
  ESIC_CONFIG_NOT_FOUND: 'ESIC salary limit configuration not found',
  ESIC_CONFIG_SETTING_NOT_FOUND: 'ESIC salary limit config setting not found',
  ESIC_NOT_APPLICABLE: 'ESIC is only applicable when basic salary is ≤ ₹{limit}',
  FOOD_ALLOWANCE_EFFECTIVE_FROM_PAST: 'Food allowance effective date cannot be in the past',
  SALARY_EDIT_PAYROLL_EXISTS:
    'Payroll for {month}/{year} is already generated with this salary. Use Salary Increment to change the salary from a date.',
  FOOD_ALLOWANCE_CONFIG_NOT_FOUND: 'Food allowance configuration is missing',
  PAYROLL_RULES_INVALID: 'No valid payroll rules are in force on {date}',
  PAYROLL_ALREADY_GENERATED: 'Payroll for {month}/{year} is already generated ({status})',
};

// ==================== Success Messages ====================
export const SALARY_STRUCTURE_RESPONSES = {
  FOOD_ALLOWANCE_UPDATED: 'Food allowance updated',
  COMPANY_FOOD_ALLOWANCE_UPDATED: 'Company food allowance updated',
  PAYROLL_RULES_APPLIED: 'Payroll rules applied',
  CREATED: 'Salary structure created successfully',
  UPDATED: 'Salary structure updated successfully',
  INCREMENT_APPLIED: 'Increment applied successfully',
  DEACTIVATED: 'Salary structure deactivated successfully',
  DELETED: 'Salary structure deleted successfully',
};

/** Stored figures a payroll-rules revision can change. */
export const RULE_DRIVEN_SALARY_FIELDS = [
  'basic',
  'hra',
  'specialAllowance',
  'employeePf',
  'employeeEsic',
  'totalDeductions',
  'netSalary',
  'employerPf',
  'employerEsic',
  'ctc',
] as const;

// ==================== Field Names ====================
export const SALARY_FIELD_NAMES = {
  SALARY_STRUCTURE: 'Salary Structure',
};

// ==================== Sort Field Mapping ====================
export const SALARY_STRUCTURE_SORT_FIELD_MAPPING: Record<string, string> = {
  basic: 'ss."basic"',
  grossSalary: 'ss."grossSalary"',
  netSalary: 'ss."netSalary"',
  ctc: 'ss."ctc"',
  effectiveFrom: 'ss."effectiveFrom"',
  createdAt: 'ss."createdAt"',
  updatedAt: 'ss."updatedAt"',
};
