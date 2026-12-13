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

/** What a history row records: a status change, a step of an MCQ test, or of an interview. */
export enum ApplicationHistoryKind {
  STATUS = 'STATUS',
  TEST_SENT = 'TEST_SENT',
  TEST_STARTED = 'TEST_STARTED',
  TEST_SUBMITTED = 'TEST_SUBMITTED',
  TEST_PASSED = 'TEST_PASSED',
  TEST_FAILED = 'TEST_FAILED',
  TEST_CANCELLED = 'TEST_CANCELLED',
  INTERVIEW_SCHEDULED = 'INTERVIEW_SCHEDULED',
  INTERVIEW_RESCHEDULED = 'INTERVIEW_RESCHEDULED',
  INTERVIEW_CANCELLED = 'INTERVIEW_CANCELLED',
  INTERVIEW_COMPLETED = 'INTERVIEW_COMPLETED',
  INTERVIEW_ON_HOLD = 'INTERVIEW_ON_HOLD',
  INTERVIEW_PASSED = 'INTERVIEW_PASSED',
  INTERVIEW_FAILED = 'INTERVIEW_FAILED',
  /** HR corrected a test or interview result. */
  TEST_RESULT_CHANGED = 'TEST_RESULT_CHANGED',
  INTERVIEW_RESULT_CHANGED = 'INTERVIEW_RESULT_CHANGED',
  OFFER_SENT = 'OFFER_SENT',
  OFFER_REVISED = 'OFFER_REVISED',
  OFFER_COUNTERED = 'OFFER_COUNTERED',
  /** HR answered a counter and kept the terms. */
  OFFER_KEPT = 'OFFER_KEPT',
  OFFER_ACCEPTED = 'OFFER_ACCEPTED',
  OFFER_DECLINED = 'OFFER_DECLINED',
  OFFER_WITHDRAWN = 'OFFER_WITHDRAWN',
  /** HR changed the terms of an accepted offer, with a reason. */
  OFFER_AMENDED = 'OFFER_AMENDED',
  /** HR skipped the MCQ test or the interviews, with a reason. */
  TEST_SKIPPED = 'TEST_SKIPPED',
  INTERVIEW_SKIPPED = 'INTERVIEW_SKIPPED',
  JOINING_LETTER_SENT = 'JOINING_LETTER_SENT',
  JOINING_LETTER_ACCEPTED = 'JOINING_LETTER_ACCEPTED',
  /** The offer terms changed after the letter went out: a new issue to accept. */
  JOINING_LETTER_REISSUED = 'JOINING_LETTER_REISSUED',
  /** The candidate joined and became an employee. */
  JOINED = 'JOINED',
  JOINING_CANCELLED = 'JOINING_CANCELLED',
}

/** Interviews can be skipped from these; Shortlisted moves on to Interview. */
export const SKIPPABLE_INTERVIEW_STATUSES: readonly JobApplicationStatus[] = [
  JobApplicationStatus.SHORTLISTED,
  JobApplicationStatus.INTERVIEW,
];

/** A stage HR can skip. */
/** A skip and the status change it wrote are saved together; this tells them apart from others. */
export const SKIP_NOTE_WINDOW_MS = 5000;

export enum ApplicationSkipStage {
  TEST = 'TEST',
  INTERVIEW = 'INTERVIEW',
}

/**
 * Moves HR can make with the status buttons; a rejection always needs a note. SHORTLISTED moves
 * to INTERVIEW when the first round is scheduled, and INTERVIEW to OFFERED when an offer is sent
 * (not with a button).
 */
export const HR_STATUS_TRANSITIONS: Readonly<
  Partial<Record<JobApplicationStatus, readonly JobApplicationStatus[]>>
> = {
  // Review comes before shortlist.
  [JobApplicationStatus.APPLIED]: [JobApplicationStatus.IN_REVIEW, JobApplicationStatus.REJECTED],
  [JobApplicationStatus.IN_REVIEW]: [
    JobApplicationStatus.SHORTLISTED,
    JobApplicationStatus.REJECTED,
  ],
  // No going back to review: a shortlisted application moves on (test, interview) or is rejected.
  [JobApplicationStatus.SHORTLISTED]: [JobApplicationStatus.REJECTED],
  [JobApplicationStatus.INTERVIEW]: [JobApplicationStatus.REJECTED],
  [JobApplicationStatus.OFFERED]: [JobApplicationStatus.REJECTED],
};

export const JOB_APPLICATION_NOTE_MAX_LENGTH = 1000;

export const JOB_APPLICATION_PERMISSIONS = {
  VIEW: 'recruitment.applications.view-list',
  UPDATE: 'recruitment.applications.update',
} as const;

export const JOB_APPLICATION_HR_ERRORS = {
  TEST_FIRST:
    'The MCQ test comes first: the candidate must pass it, or skip the test, before interviews.',
  INVALID_MOVE: (from: string, to: string) =>
    `An application that is ${from} cannot be moved to ${to}.`,
  NOTE_REQUIRED: 'Add a reason for rejecting this application.',
  REASON_REQUIRED: 'Add a reason.',
  CANNOT_REOPEN: 'Only a rejected application can be reopened.',
  CANNOT_SKIP_TEST: 'The MCQ test can be skipped only while the application is Shortlisted.',
  CANNOT_SKIP_INTERVIEW:
    'Interviews can be skipped only while the application is Shortlisted or in Interview.',
  TEST_OPEN: 'A test is still waiting on the candidate or on you. Settle or cancel it first.',
  TEST_PASSED: 'The candidate already passed the test; there is nothing to skip.',
  TEST_FAILED:
    'The latest test was failed. Skip the test as well, or send a retest, before skipping interviews.',
  ROUND_OPEN: 'A round is still open. Give its result or cancel it first.',
  ALREADY_SKIPPED: 'This stage is already skipped.',
  CLOSED: 'This application is rejected or withdrawn. Reopen it first.',
  DOCUMENT_NOT_FOUND: 'This file is not part of the application.',
  INVALID_STATUS: `Invalid status. Choose one of: ${Object.values(JobApplicationStatus).join(
    ', ',
  )}`,
} as const;

/**
 * A reopened application goes back to where it was rejected; anything else lands in review. Rejected
 * after an offer, it goes back to Interview: the offer was closed and HR sends a new one.
 */
export const REOPENABLE_TARGET_STATUSES: readonly JobApplicationStatus[] = [
  JobApplicationStatus.APPLIED,
  JobApplicationStatus.IN_REVIEW,
  JobApplicationStatus.SHORTLISTED,
  JobApplicationStatus.INTERVIEW,
];

export const REOPEN_FALLBACK: Readonly<
  Partial<Record<JobApplicationStatus, JobApplicationStatus>>
> = {
  [JobApplicationStatus.OFFERED]: JobApplicationStatus.INTERVIEW,
};

/** Closed: tests and interview results cannot be corrected until it is reopened. */
export const CLOSED_STATUSES: readonly JobApplicationStatus[] = [
  JobApplicationStatus.REJECTED,
  JobApplicationStatus.WITHDRAWN,
];

export const JOB_APPLICATION_HR_RESPONSES = {
  REOPENED: 'Application reopened.',
  TEST_SKIPPED: 'MCQ test skipped.',
  INTERVIEW_SKIPPED: 'Interviews skipped. You can send the offer now.',
  STATUS_UPDATED: 'Application updated.',
} as const;
