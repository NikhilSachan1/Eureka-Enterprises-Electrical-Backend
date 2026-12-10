/**
 * Where an application stands. The candidate creates APPLIED and can move it to WITHDRAWN;
 * every other status is set by HR in the hiring pipeline.
 */
export enum JobApplicationStatus {
  APPLIED = 'APPLIED',
  IN_REVIEW = 'IN_REVIEW',
  SHORTLISTED = 'SHORTLISTED',
  INTERVIEW = 'INTERVIEW',
  OFFERED = 'OFFERED',
  HIRED = 'HIRED',
  REJECTED = 'REJECTED',
  WITHDRAWN = 'WITHDRAWN',
}

/** The candidate can still withdraw from these; after an offer HR handles it. */
export const WITHDRAWABLE_STATUSES: readonly JobApplicationStatus[] = [
  JobApplicationStatus.APPLIED,
  JobApplicationStatus.IN_REVIEW,
  JobApplicationStatus.SHORTLISTED,
  JobApplicationStatus.INTERVIEW,
];

/** Not finished: counts as active on the careers home. */
export const ACTIVE_STATUSES: readonly JobApplicationStatus[] = [
  ...WITHDRAWABLE_STATUSES,
  JobApplicationStatus.OFFERED,
];

/** "In review" on the careers home counts both. */
export const IN_REVIEW_STATUSES: readonly JobApplicationStatus[] = [
  JobApplicationStatus.IN_REVIEW,
  JobApplicationStatus.SHORTLISTED,
];

export const JOB_APPLICATION_ERRORS = {
  NOT_FOUND: 'Application not found.',
  PROFILE_INCOMPLETE: 'Complete your profile before you apply.',
  ALREADY_APPLIED: 'You have already applied for this job.',
  JOB_NOT_OPEN: 'This job is no longer open.',
  CANNOT_WITHDRAW: 'This application can no longer be withdrawn.',
  JOB_HAS_APPLICATIONS:
    'Candidates have applied for this job, so it cannot be deleted. Close it instead.',
} as const;

export const JOB_APPLICATION_RESPONSES = {
  APPLIED: 'Application submitted.',
  WITHDRAWN: 'Application withdrawn.',
} as const;

export const POSTGRES_UNIQUE_VIOLATION = '23505';

/** Who made a change in an application's history. */
export enum ApplicationActorType {
  CANDIDATE = 'CANDIDATE',
  HR = 'HR',
  /** Done automatically, e.g. a test cancelled when the application closed. */
  SYSTEM = 'SYSTEM',
}

/** What a history row records: a status change, or a step of an MCQ test. */
export enum ApplicationHistoryKind {
  STATUS = 'STATUS',
  TEST_SENT = 'TEST_SENT',
  TEST_STARTED = 'TEST_STARTED',
  TEST_SUBMITTED = 'TEST_SUBMITTED',
  TEST_PASSED = 'TEST_PASSED',
  TEST_FAILED = 'TEST_FAILED',
  TEST_CANCELLED = 'TEST_CANCELLED',
}

/**
 * Moves HR can make in this phase. Interview and offer steps add their own moves later;
 * a rejection always needs a note.
 */
export const HR_STATUS_TRANSITIONS: Readonly<
  Partial<Record<JobApplicationStatus, readonly JobApplicationStatus[]>>
> = {
  [JobApplicationStatus.APPLIED]: [
    JobApplicationStatus.IN_REVIEW,
    JobApplicationStatus.SHORTLISTED,
    JobApplicationStatus.REJECTED,
  ],
  [JobApplicationStatus.IN_REVIEW]: [
    JobApplicationStatus.SHORTLISTED,
    JobApplicationStatus.REJECTED,
  ],
  // No going back to review: a shortlisted application moves on (test, interview) or is rejected.
  [JobApplicationStatus.SHORTLISTED]: [JobApplicationStatus.REJECTED],
  [JobApplicationStatus.INTERVIEW]: [JobApplicationStatus.REJECTED],
};

export const JOB_APPLICATION_NOTE_MAX_LENGTH = 1000;

export const JOB_APPLICATION_PERMISSIONS = {
  VIEW: 'recruitment.applications.view-list',
  UPDATE: 'recruitment.applications.update',
} as const;

export const JOB_APPLICATION_HR_ERRORS = {
  INVALID_MOVE: (from: string, to: string) =>
    `An application that is ${from} cannot be moved to ${to}.`,
  NOTE_REQUIRED: 'Add a reason for rejecting this application.',
  DOCUMENT_NOT_FOUND: 'This file is not part of the application.',
  INVALID_STATUS: `Invalid status. Choose one of: ${Object.values(JobApplicationStatus).join(
    ', ',
  )}`,
} as const;

export const JOB_APPLICATION_HR_RESPONSES = {
  STATUS_UPDATED: 'Application updated.',
} as const;
