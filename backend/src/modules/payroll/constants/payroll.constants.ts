export enum PayrollStatus {
  DRAFT = 'DRAFT',
  GENERATED = 'GENERATED',
  APPROVED = 'APPROVED',
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
}

/** What happened to a payroll, one row per event in payroll_status_logs. */
export enum PayrollLogAction {
  GENERATED = 'GENERATED',
  /** Generated again over a cancelled payroll of the same month (same row, new figures). */
  REGENERATED = 'REGENERATED',
  EDITED = 'EDITED',
  STATUS_CHANGED = 'STATUS_CHANGED',
  APPROVED = 'APPROVED',
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
  /** Bank account / paid-on date of a paid payroll corrected. */
  PAYMENT_EDITED = 'PAYMENT_EDITED',
}

/** The permission each target status on `POST /payroll/bulk-status-update` needs. */
export const PAYROLL_STATUS_PERMISSIONS: Partial<Record<PayrollStatus, string>> = {
  [PayrollStatus.APPROVED]: 'payroll.approve',
  [PayrollStatus.PAID]: 'payroll.paid',
};

export const PAYROLL_ERRORS = {
  PAYMENT_DETAILS_REQUIRED:
    'Choose the bank account the salary was paid from and the date it was paid on.',
  PAID_FROM_ACCOUNT_NOT_FOUND: 'Bank account not found or not active.',
  PAID_ON_IN_FUTURE: 'Paid on date cannot be in the future.',
  NOT_PAID: 'Only a paid payslip can have its payment details changed.',
  REASON_REQUIRED: 'Give a reason for changing the payment details.',
  NOT_FOUND: 'Payroll record not found',
  USER_NOT_FOUND: 'User not found',
  EMPLOYEE_CANNOT_SPECIFY_USER_ID:
    'You cannot specify userId filter. Only your own records are accessible.',
  NO_SALARY_STRUCTURE: 'No salary structure found for this user',
  NO_SALARY_STRUCTURE_FOR_DAYS: 'No salary structure covers {from} to {to}',
  NOT_EMPLOYED_IN_MONTH: 'The employee was not employed in this month',
  ALREADY_EXISTS: 'Payroll for this month/year already exists for this user',
  ALREADY_APPROVED: 'Payroll has already been approved',
  ALREADY_PAID: 'Payroll has already been paid',
  ALREADY_CANCELLED: 'Payroll has been cancelled',
  MONTH_NOT_OVER: 'Payroll can be generated only after the month is over',
  MUST_BE_APPROVED_BEFORE_PAID: 'Payroll must be approved before marking as paid',
  INVALID_STATUS_TRANSITION: 'Invalid status transition',
  USER_EXITING_USE_FNF:
    'Employee is exiting this month (last working date: {lastWorkingDate}). Please use FNF settlement instead of regular payroll.',
  NO_PAYROLL_IDS_PROVIDED: 'No payroll IDs provided',
  CANNOT_UPDATE_TO_CANCELLED: 'Cannot update to CANCELLED status. Use the cancel endpoint instead.',
  USER_NOT_ELIGIBLE_FOR_PAYROLL:
    'Not eligible: inactive, not an employee/driver, no salary structure for the month, not yet joined, or leaving this month (full & final)',
  NO_PAYROLL_RULES:
    'No payroll rules version is in force on {date}. Add one on the Payroll Rules page.',
  INVALID_PAYROLL_RULES: 'Payroll rules are not valid: {problems}',
  ATTENDANCE_MISSING: 'No attendance on {dates}.',
  ATTENDANCE_PENDING: 'Attendance not final (checked in / pending approval) on {dates}.',
  LEAVE_PENDING: 'Leave pending approval: {dates}.',
  MONTH_LOCKED:
    'Payroll for {month}/{year} is {status}. Cancel the payroll first to change attendance or leave of that month.',
  RULES_CONFIG_NOT_FOUND: 'Payroll rules configuration is missing',
  RULES_VERSION_NOT_FOUND: 'Payroll rules version not found',
  RULES_VERSION_DATE_PAST: 'A payroll rules version must start today or later',
  RULES_VERSION_DATE_TAKEN: 'Another payroll rules version already starts on this date',
  RULES_VERSION_STARTED:
    'This payroll rules version has already started. Add a new version with its own effective date instead.',
  RULES_VERSION_IN_USE:
    'This payroll rules version is used by generated payroll. Add a new version with its own effective date instead of editing it.',
};

export const PAYROLL_RESPONSES = {
  RULES_VERSION_CREATED: 'Payroll rules version added',
  RULES_VERSION_UPDATED: 'Payroll rules version updated',
  RULES_VERSION_DELETED: 'Payroll rules version removed',
  GENERATED: 'Payroll generated successfully',
  APPROVED: 'Payroll approved successfully',
  PAID: 'Payroll marked as paid',
  CANCELLED: 'Payroll cancelled successfully',
  UPDATED: 'Payroll updated successfully',
  DELETED: 'Payroll deleted successfully',
  BULK_GENERATED: 'Bulk payroll generation completed. Success: {success}, Failed: {failed}',
  BULK_EDITED: 'Payslips updated. Success: {success}, Failed: {failed}',
  BULK_CANCELLED: 'Bulk payroll cancellation completed. Success: {success}, Failed: {failed}',
  BULK_STATUS_UPDATED: 'Bulk payroll status update completed. Success: {success}, Failed: {failed}',
  PAYMENT_EDITED: 'Payment details updated. Changed: {success}, Failed: {failed}',
};

export const PAYROLL_FIELD_NAMES = {
  PAYROLL: 'Payroll',
};

export const PAYROLL_SORT_FIELD_MAPPING: Record<string, string> = {
  month: 'p."month"',
  year: 'p."year"',
  grossEarnings: 'p."grossEarnings"',
  netPayable: 'p."netPayable"',
  status: 'p."status"',
  createdAt: 'p."createdAt"',
  updatedAt: 'p."updatedAt"',
};

export const PAYROLL_DTO_ERRORS = {
  INVALID_PAYROLL_STATUS: 'Invalid payroll status. Please choose from: {payrollStatuses}',
};
