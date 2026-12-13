export const COMPANY_POLICY_PERMISSIONS = {
  MANAGE: 'company-policy.manage',
} as const;

export const COMPANY_POLICY_LIMITS = {
  TITLE_MAX_LENGTH: 150,
  /** Rich text (HTML) of one section. */
  CONTENT_MAX_LENGTH: 100_000,
  NOTE_MAX_LENGTH: 500,
} as const;

/** Shown as the author of the default policies seeded with the system. */
export const COMPANY_POLICY_SYSTEM_NAME = 'System (default policy)';

/** Tags whose whole content is dropped from saved policy HTML. */
export const COMPANY_POLICY_BLOCKED_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'link',
  'meta',
] as const;

export const COMPANY_POLICY_ERRORS = {
  NOT_FOUND: 'Policy not found.',
  TITLE_REQUIRED: 'Give the policy a title.',
  CONTENT_REQUIRED: 'Write the policy text.',
  DUPLICATE_TITLE: 'A policy with this title already exists.',
  REORDER_MISMATCH: 'The list of policies changed. Reload the page and try again.',
} as const;

export const COMPANY_POLICY_RESPONSES = {
  CREATED: 'Policy added.',
  UPDATED: 'Policy updated. Employees and candidates now see the new version.',
  UNCHANGED: 'Nothing changed.',
  ACTIVATED: 'Policy is now shown to employees and candidates.',
  DEACTIVATED: 'Policy is now hidden from employees and candidates.',
  REORDERED: 'Policy order saved.',
  DELETED: 'Policy deleted.',
} as const;

export const POSTGRES_UNIQUE_VIOLATION = '23505';
