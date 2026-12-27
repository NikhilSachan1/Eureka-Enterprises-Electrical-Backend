/**
 * The system TDS Bank Account (created by migration 1870000000056): every TDS deducted, received
 * and deposited goes through it. Fixed id so TDS code can point at it without a lookup.
 */
export const TDS_BANK_ACCOUNT_ID = 'd5000000-0000-4000-8000-000000000001';

export const COMPANY_BANK_ACCOUNT_ERRORS = {
  NOT_FOUND: 'Company bank account not found',
  NOT_ACTIVE: 'This company bank account is inactive',
  IN_USE:
    'This account has been used in past payments and cannot be deleted — deactivate it instead',
  TDS_ACCOUNT_LOCKED:
    'The TDS Bank Account is a system account — it cannot be edited, deactivated, made default or deleted',
  TDS_ACCOUNT_NOT_PAYABLE:
    'The TDS Bank Account is used only for TDS — pick another account for this payment',
} as const;

export const COMPANY_BANK_ACCOUNT_RESPONSES = {
  CREATED: 'Company bank account created successfully',
  UPDATED: 'Company bank account updated successfully',
  DELETED: 'Company bank account deleted successfully',
  SET_DEFAULT: 'Default company bank account updated',
} as const;

export const COMPANY_BANK_ACCOUNT_PERMISSIONS = {
  CREATE: 'financials.company-bank-accounts.create',
  VIEW: 'financials.company-bank-accounts.view-list',
  UPDATE: 'financials.company-bank-accounts.update',
  DELETE: 'financials.company-bank-accounts.delete',
} as const;
