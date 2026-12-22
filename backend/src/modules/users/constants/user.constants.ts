export enum UsersEntityFields {
  ID = 'id',
  FIRST_NAME = 'firstName',
  LAST_NAME = 'lastName',
  EMAIL = 'email',
  PASSWORD = 'password',
  CONTACT_NUMBER = 'contactNumber',
  PROFILE_PICTURE_URL = 'profilePictureUrl',
  STATUS = 'status',
  PASSWORD_UPDATED_AT = 'passwordUpdatedAt',
}

export const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000001';

export const USERS_ERRORS = {
  NOT_FOUND: 'User not found',
  GOOGLE_PROFILE_CHANGE:
    'Changing profile picture is not supported for accounts signed in with Google.',
  USER_NOT_ARCHIVED_TO_DELETE: 'User must be archived before deletion.',
  USER_ALREADY_ARCHIVED: 'User is already archived.',
  USER_ALREADY_ACTIVE: 'User is already active.',
  CHANGE_PASSWORD_CURRENT_PASSWORD: 'Current password is incorrect.',
  PASSWORDS_DO_NOT_MATCH: 'New password and confirm password do not match.',
  INVALID_AADHAR: 'Invalid Aadhar number. Must be 12 digits.',
  INVALID_PAN: 'Invalid PAN number. Format: ABCDE1234F',
  INVALID_IFSC: 'Invalid IFSC code. Format: ABCD0123456',
  INVALID_PINCODE: 'Invalid pincode. Must be 6 digits.',
  INVALID_PHONE: 'Invalid phone number format.',
  INVALID_ACCOUNT_NUMBER: 'Invalid account number. Must be 9-18 digits.',
  INVALID_PASSOUT_YEAR: 'Invalid passout year.',
  FUTURE_DATE_NOT_ALLOWED: 'Future date is not allowed.',
  DOB_MUST_BE_18_YEARS: 'Employee must be at least 18 years old.',
  INVALID_UAN: 'Invalid UAN number. Must be 12 digits.',
  INVALID_PASSPORT: 'Invalid Passport number. Format: A1234567 (1 letter + 7 digits)',
  INVALID_EMPLOYEE_ID: 'Invalid Employee ID. Format: EE-0000 (EE- followed by 4 digits)',
  EMPLOYEE_ID_ALREADY_EXISTS: 'An employee with this Employee ID already exists.',
  // System user protection
  SYSTEM_USER_UPDATE_FORBIDDEN: 'System user cannot be modified.',
  SYSTEM_USER_DELETE_FORBIDDEN: 'System user cannot be deleted.',
  SYSTEM_USER_ARCHIVE_FORBIDDEN: 'System user cannot be archived.',
  // Deletion blocking checks
  USER_HAS_ASSET_ASSIGNED:
    'User has an active asset assignment. Deallocate the asset before deleting.',
  USER_HAS_VEHICLE_ASSIGNED:
    'User has an active vehicle assignment. Deallocate the vehicle before deleting.',
  USER_HAS_SITE_ALLOCATED:
    'User is currently allocated to a site. Remove the site allocation before deleting.',
  USER_HAS_PENDING_LEAVE:
    'User has pending leave applications. Approve or reject them before deleting.',
  USER_HAS_ACTIVE_SALARY_STRUCTURE:
    'User has an active salary structure. Archive it before deleting.',
  USER_HAS_PENDING_EXPENSES:
    'User has pending expense claims. Approve or reject them before deleting.',
  USER_HAS_PENDING_FUEL_EXPENSES:
    'User has pending fuel expense claims. Approve or reject them before deleting.',
  USER_HAS_PENDING_ATTENDANCE:
    'User has pending attendance records awaiting approval. Clear them before deleting.',
  USER_ARCHIVE_VIA_EXIT:
    'An employee leaves through a resignation or a termination. Closing their Full and Final archives them.',
  USER_USE_REJOIN: 'Use Rejoin to bring this employee back, with their new joining date.',
  REJOIN_NOT_EMPLOYEE: 'Only an employee can rejoin.',
  REJOIN_INVALID_DATE: 'Enter the joining date as YYYY-MM-DD.',
  USER_HAS_OPEN_EXIT_DELETE:
    'Their resignation or full and final is still running. Close or cancel it before deleting.',
  REJOIN_IN_FUTURE: 'The joining date cannot be after today.',
  REJOIN_BEFORE_LAST_DAY: 'The new joining date must be after their last working day ({date}).',
  REJOIN_BEFORE_OLD_JOINING:
    'The new joining date must be after their earlier joining date ({date}).',
  USER_HAS_ACTIVE_ASSOCIATIONS:
    'Cannot delete user. Resolve the following before deleting: {issues}',
  USER_HAS_ACTIVE_ASSOCIATIONS_ARCHIVE:
    'Cannot archive user. Resolve the following before archiving: {issues}',
};

export const USER_DTO_ERRORS = {
  INVALID_SORT_FIELD: 'The provided sort field is invalid. Please choose from the following:',
  INVALID_ROLE: 'Invalid role(s): {invalidRoles}. Valid roles are: {validRoles}',
  INVALID_STATUS: 'The provided status is invalid. Please choose from the following:',
};

export const USER_FIELD_NAMES = {
  USER: 'User',
};

export enum UserStatus {
  ACTIVE = 'ACTIVE',
  ARCHIVED = 'ARCHIVED',
  SYSTEM = 'SYSTEM',
}

// These roles are what the attendance and leave crons treat as a working employee.
export const SYSTEM_USER_BLOCKED_ROLES = ['EMPLOYEE', 'DRIVER'];

export const SYSTEM_USER_ERRORS = {
  NOT_FOUND: 'System user not found',
  ROLE_NOT_ALLOWED:
    'System users cannot have the role(s): {roles}. These roles are for employees with attendance and leave.',
  SUPER_ADMIN_ONLY: 'Only a Super Admin can manage a system user with the Super Admin role.',
};

export const USERS_RESPONSES = {
  PASSWORD_UPDATED: 'Password updated successfully.',
  EMPLOYEE_CREATED: 'Employee created successfully.',
  SYSTEM_USER_CREATED: 'System user created successfully.',
  EMAIL_ALREADY_EXISTS: 'An account with this email address already exists.',
  ROLE_NOT_FOUND: 'Role not found.',
  BULK_DELETE_PROCESSED:
    'Bulk delete processed for {length} users. Success: {success}, Failed: {error}',
  USER_DELETE_SUCCESS: 'User deleted successfully.',
  PASSWORD_LINK_RESENT: 'Password reset links generated successfully.',
  REJOINED: 'Employee rejoined. Set their salary structure if it changed.',
  ACTIVE_SETTLEMENT_OPEN:
    'Employee is active again. Their full and final is still open and goes on from where it was.',
  REJOIN_NOTE: 'Joined again from {date}',
};

export enum UserSortFields {
  CREATED_AT = 'createdAt',
  FIRST_NAME = 'firstName',
  LAST_NAME = 'lastName',
}

export const VALIDATION_PATTERNS = {
  AADHAR: /^\d{12}$/,
  PAN: /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/,
  IFSC: /^[A-Z]{4}0[A-Z0-9]{6}$/,
  PINCODE: /^\d{6}$/,
  PHONE: /^(\+91)?[6-9]\d{9}$/,
  ACCOUNT_NUMBER: /^\d{9,18}$/,
  ESIC: /^\d{10}$/,
  DL: /^[A-Z]{2}[\-]?\d{2}[\-]?\d{4}[\-]?\d{7}$/,
  UAN: /^\d{12}$/,
  PASSPORT: /^[A-Z][0-9]{7}$/,
  EMPLOYEE_ID: /^EE-\d{4}$/,
};

export const EMPLOYEE_ID_PREFIX = 'EE-';
