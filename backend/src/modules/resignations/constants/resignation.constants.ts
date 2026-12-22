/** How the employment ends. Both are kept as one record in the resignations table. */
export enum ExitType {
  /** Sent by the employee, decided by HR. */
  RESIGNATION = 'RESIGNATION',
  /** Decided by HR: accepted from the start, with no notice and no acceptance letter. */
  TERMINATION = 'TERMINATION',
}

/** Where a resignation stands. One live (submitted or accepted) resignation per employee. */
export enum ResignationStatus {
  /** With HR, waiting for a decision. The employee can still withdraw it. */
  SUBMITTED = 'SUBMITTED',
  /** HR accepted it and fixed the last working day. */
  ACCEPTED = 'ACCEPTED',
  /** HR did not accept it; the employee stays and can resign again. */
  REJECTED = 'REJECTED',
  /** The employee took it back before HR decided. */
  WITHDRAWN = 'WITHDRAWN',
  /** HR cancelled an accepted resignation: the employee stays. */
  CANCELLED = 'CANCELLED',
  /** The employee left and was later made active again; the exit stays as history. */
  REJOINED = 'REJOINED',
}

export const LIVE_RESIGNATION_STATUSES: readonly ResignationStatus[] = [
  ResignationStatus.SUBMITTED,
  ResignationStatus.ACCEPTED,
];

export enum ResignationEventKind {
  SUBMITTED = 'SUBMITTED',
  /** HR entered a resignation the employee gave on paper, by email or in person. */
  RECORDED = 'RECORDED',
  /** HR ended the employment. */
  TERMINATED = 'TERMINATED',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  WITHDRAWN = 'WITHDRAWN',
  /** HR changed the last working day or the notice decision after accepting. */
  CHANGED = 'CHANGED',
  CANCELLED = 'CANCELLED',
  /** HR made the employee active again after they left. */
  REJOINED = 'REJOINED',
}

export enum ResignationReason {
  BETTER_OPPORTUNITY = 'BETTER_OPPORTUNITY',
  PERSONAL = 'PERSONAL',
  HEALTH = 'HEALTH',
  HIGHER_STUDIES = 'HIGHER_STUDIES',
  RELOCATION = 'RELOCATION',
  OTHER = 'OTHER',
}

/** What HR does with notice days the employee does not serve. */
export enum ShortNoticeAction {
  /** Salary of the unserved days is deducted in the full and final settlement. */
  RECOVER = 'RECOVER',
  /** Nothing is deducted. */
  WAIVE = 'WAIVE',
}

/** Where the notice period comes from. */
export enum NoticeSource {
  OFFER = 'OFFER',
  OFFER_PROBATION = 'OFFER_PROBATION',
  /** No offer on record (joined before the recruitment module): the configured company notice. */
  DEFAULT = 'DEFAULT',
  DEFAULT_PROBATION = 'DEFAULT_PROBATION',
}

export const RESIGNATION_PERMISSIONS = {
  SUBMIT_OWN: 'resignation.submit-own',
  VIEW: 'resignation.view-list',
  MANAGE: 'resignation.manage',
} as const;

export const RESIGNATION_LIMITS = {
  NOTE_MAX_LENGTH: 2000,
  MAX_NOTICE_DAYS: 180,
  /** How far back HR can record a resignation, or the last day of a termination. */
  MAX_DAYS_BACK: 90,
  /** A last working day further away than this is a typing mistake. */
  MAX_DAYS_AHEAD: 365,
} as const;

/** Columns the list can be sorted by. */
export const RESIGNATION_SORT_COLUMNS: Readonly<Record<string, string>> = {
  createdAt: 'resignation.createdAt',
  submittedOn: 'resignation.submittedOn',
  lastWorkingDate: 'resignation.lastWorkingDate',
};

/** The employee type of someone on probation, compared in lower case. */
export const PROBATION_EMPLOYEE_TYPE = 'probation';

export const RESIGNATION_LETTER = {
  /** "EE/RA/2026/3F2A91C0", "/R1" after the first change. */
  REF_PREFIX: 'EE/RA',
  STORAGE_PATH: 'resignation-letters',
  FILE_NAME: 'resignation-acceptance',
  MIME_TYPE: 'application/pdf',
} as const;

export const RESIGNATION_ERRORS = {
  NOT_FOUND: 'Resignation not found.',
  NOT_EMPLOYEE: 'Only an active employee can resign.',
  ALREADY_LIVE: 'You already have an open resignation.',
  ALREADY_LEAVING: 'Your exit is already recorded. Please talk to HR.',
  EMPLOYEE_LEAVING: 'This employee already has an open exit. Find it in the list.',
  OWN_EXIT: 'You cannot record your own exit here. Another HR user has to do it.',
  RESIGNED_IN_FUTURE: 'The day of the resignation cannot be in the future.',
  TOO_OLD: 'This day cannot be more than 90 days back.',
  BEFORE_JOINING: 'This day cannot be before the date of joining.',
  NOT_WAITING: 'This resignation is no longer waiting for a decision. Reload the page.',
  NOT_ACCEPTED: 'This resignation is not accepted, or the employee has already left.',
  SETTLEMENT_CLOSED:
    'The full and final settlement of this employee is already closed, so the exit cannot be changed.',
  OWN_RESIGNATION: 'You cannot decide your own resignation. Another HR user has to do it.',
  INVALID_DATE: 'This date is not valid.',
  LAST_DAY_IN_PAST: 'The last working day cannot be in the past.',
  LAST_DAY_AFTER_NOTICE:
    'The last day cannot be after your notice period ends on {day}. Talk to HR if you want to stay longer.',
  LAST_DAY_BEFORE_RESIGNATION:
    'The last working day cannot be before the day the employee resigned.',
  LAST_DAY_TOO_FAR: 'The last working day cannot be more than a year away.',
  SHORT_NOTICE_DECISION:
    'The notice period is not fully served. Choose whether to deduct or waive the remaining days.',
  NOTICE_NOT_SET:
    'The notice period is not set up. Ask an admin to set "Notice Period and Probation" in Configurations.',
  NO_LETTER: 'The acceptance letter is available once the resignation is accepted.',
  LETTER_RENDER: 'The letter could not be created. Please try again in a while.',
} as const;

export const RESIGNATION_RESPONSES = {
  SUBMITTED: 'Resignation sent to HR.',
  RECORDED: 'Resignation recorded. Accept it to fix the last working day.',
  TERMINATED: 'Termination recorded.',
  WITHDRAWN: 'Resignation withdrawn.',
  ACCEPTED: 'Resignation accepted. The employee can see the acceptance letter.',
  REJECTED: 'Resignation not accepted. The employee has been told.',
  CHANGED: 'Saved. The employee gets an updated letter.',
  TERMINATION_CHANGED: 'Saved.',
  CANCELLED: 'Cancelled. The employee stays.',
  NO_DRAFT:
    'The settlement draft is not ready: {problem} Fix this, then calculate or start it in Full and Final.',
} as const;

export const POSTGRES_UNIQUE_VIOLATION = '23505';
