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
