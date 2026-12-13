import { JobApplicationStatus } from '../../job-applications/constants/job-application.constants';

/**
 * Recruitment interviews: HR schedules rounds for an application, records internal feedback,
 * and gives a result the candidate sees.
 */

/** Which round this is. Rounds can repeat a type (two technical rounds, say). */
export enum InterviewRoundType {
  TECHNICAL = 'TECHNICAL',
  HR = 'HR',
  FINAL = 'FINAL',
}

export enum InterviewMode {
  IN_PERSON = 'IN_PERSON',
  VIDEO = 'VIDEO',
  PHONE = 'PHONE',
}

/**
 * SCHEDULED: waiting to happen (can be rescheduled or cancelled). COMPLETED: held, HR has written
 * feedback, the result is pending. ON_HOLD: held, decision deferred. PASSED / FAILED: final
 * result. CANCELLED: HR cancelled it, or the application was rejected or withdrawn.
 */
export enum InterviewStatus {
  SCHEDULED = 'SCHEDULED',
  COMPLETED = 'COMPLETED',
  ON_HOLD = 'ON_HOLD',
  PASSED = 'PASSED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}

/** The result HR gives; the candidate sees it with HR's note. */
export enum InterviewResult {
  PASSED = 'PASSED',
  FAILED = 'FAILED',
  ON_HOLD = 'ON_HOLD',
}

/** Not settled: no other round can be scheduled while one of these is open. */
export const OPEN_INTERVIEW_STATUSES: readonly InterviewStatus[] = [
  InterviewStatus.SCHEDULED,
  InterviewStatus.COMPLETED,
  InterviewStatus.ON_HOLD,
];

/** HR can cancel these; once there is a result, it stands. */
export const CANCELLABLE_INTERVIEW_STATUSES: readonly InterviewStatus[] = [
  InterviewStatus.SCHEDULED,
  InterviewStatus.COMPLETED,
];

/** Feedback can be written or edited in these. */
export const FEEDBACK_INTERVIEW_STATUSES: readonly InterviewStatus[] = [
  InterviewStatus.SCHEDULED,
  InterviewStatus.COMPLETED,
  InterviewStatus.ON_HOLD,
  InterviewStatus.PASSED,
  InterviewStatus.FAILED,
];

/** Passed or failed: the result can be corrected. */
export const DECIDED_INTERVIEW_STATUSES: readonly InterviewStatus[] = [
  InterviewStatus.PASSED,
  InterviewStatus.FAILED,
];

/** The candidate sees a result note in these. */
export const RESULT_SHOWN_STATUSES: readonly InterviewStatus[] = [
  InterviewStatus.ON_HOLD,
  InterviewStatus.PASSED,
  InterviewStatus.FAILED,
];

/** A result can be given in these (feedback comes first). */
export const RESULT_INTERVIEW_STATUSES: readonly InterviewStatus[] = [
  InterviewStatus.COMPLETED,
  InterviewStatus.ON_HOLD,
];

/** Statuses an application can have when HR schedules a round. */
export const SCHEDULABLE_APPLICATION_STATUSES: readonly JobApplicationStatus[] = [
  JobApplicationStatus.SHORTLISTED,
  JobApplicationStatus.INTERVIEW,
];

export const INTERVIEW_RESULT_TO_STATUS: Record<InterviewResult, InterviewStatus> = {
  [InterviewResult.PASSED]: InterviewStatus.PASSED,
  [InterviewResult.FAILED]: InterviewStatus.FAILED,
  [InterviewResult.ON_HOLD]: InterviewStatus.ON_HOLD,
};

export const INTERVIEW_LIMITS = {
  MIN_DURATION_MINUTES: 10,
  MAX_DURATION_MINUTES: 480,
  NAME_MAX_LENGTH: 150,
  LOCATION_MAX_LENGTH: 500,
  LINK_MAX_LENGTH: 500,
  NOTE_MAX_LENGTH: 1000,
  FEEDBACK_MAX_LENGTH: 3000,
  MIN_RATING: 1,
  MAX_RATING: 5,
  /** A start time this far in the past still counts as "now" (slow forms, clock drift). */
  PAST_GRACE_MS: 5 * 60_000,
} as const;

export const INTERVIEW_ERRORS = {
  APPLICATION_NOT_FOUND: 'Application not found.',
  INTERVIEW_NOT_FOUND: 'Interview not found.',
  CANNOT_SCHEDULE: 'Interviews can be scheduled only for a shortlisted application.',
  TEST_OPEN:
    'This application has an MCQ test that is not decided yet. Pass, fail or cancel it first.',
  TEST_FIRST:
    'The MCQ test comes first: the candidate must pass it, or HR must skip it, before interviews.',
  TEST_FAILED:
    'The candidate failed the latest MCQ test. Send a retest, correct the result, or reject the application.',
  ROUND_OPEN:
    'The previous round has no result yet. Give it a result (or cancel it) before scheduling the next one.',
  IN_PAST: 'Pick a date and time in the future.',
  INTERVIEWER_REQUIRED: 'Pick an employee or type the interviewer name.',
  INTERVIEWER_NOT_FOUND: 'The selected employee was not found.',
  LOCATION_REQUIRED: 'Add the address for an in-person interview.',
  LINK_REQUIRED: 'Add the meeting link for a video interview.',
  LINK_INVALID: 'The meeting link must start with http:// or https://',
  REASON_REQUIRED: 'Add a reason.',
  CANNOT_RESCHEDULE: 'Only a scheduled interview can be rescheduled.',
  CANNOT_CANCEL: 'This interview already has a result and cannot be cancelled.',
  CANNOT_FEEDBACK: 'Feedback cannot be written for a cancelled interview.',
  NOT_STARTED: 'Feedback can be written once the interview time has started.',
  FEEDBACK_FIRST: 'Write the feedback before giving a result.',
  CANNOT_CHANGE_RESULT: 'Only a passed or failed round can have its result changed.',
  SAME_RESULT: 'The round already has this result.',
  NOT_LATEST_ROUND: 'Only the latest round can have its result changed.',
  APPLICATION_CLOSED: 'This application is rejected or withdrawn. Reopen it first.',
  ALREADY_ON_HOLD: 'This interview is already on hold. Pass or fail it.',
  INVALID_ROUND: `Invalid round. Choose one of: ${Object.values(InterviewRoundType).join(', ')}`,
  INVALID_MODE: `Invalid mode. Choose one of: ${Object.values(InterviewMode).join(', ')}`,
  INVALID_RESULT: `Invalid result. Choose one of: ${Object.values(InterviewResult).join(', ')}`,
} as const;

export const INTERVIEW_RESPONSES = {
  SCHEDULED: 'Interview scheduled. The candidate can see it on My applications.',
  RESCHEDULED: 'Interview rescheduled. The candidate sees the new details.',
  CANCELLED: 'Interview cancelled.',
  FEEDBACK_SAVED: 'Feedback saved.',
  RESULT_CHANGED: 'Result changed.',
  RESULT: {
    [InterviewResult.PASSED]: 'Marked as passed.',
    [InterviewResult.FAILED]: 'Marked as failed.',
    [InterviewResult.ON_HOLD]: 'Put on hold.',
  },
} as const;

/** A meeting link must be a web link, so the candidate page never opens anything else. */
export const INTERVIEW_LINK_PATTERN = /^https?:\/\/\S+$/i;

/** Postgres error code for a unique index violation. */
export const POSTGRES_UNIQUE_VIOLATION = '23505';
