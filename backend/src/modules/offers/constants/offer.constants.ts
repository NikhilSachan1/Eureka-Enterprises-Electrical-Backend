import { JobApplicationStatus } from '../../job-applications/constants/job-application.constants';

/** Where one version of an offer stands. A revision replaces the open version with a new one. */
export enum OfferStatus {
  /** With the candidate, waiting for an answer. */
  SENT = 'SENT',
  /** The candidate asked for different terms; HR revises or keeps the offer. */
  COUNTERED = 'COUNTERED',
  ACCEPTED = 'ACCEPTED',
  DECLINED = 'DECLINED',
  /** Replaced by a newer version. */
  REVISED = 'REVISED',
  /** Taken back by HR, or closed when the application was rejected. */
  WITHDRAWN = 'WITHDRAWN',
}

/** One step in the life of an offer version. */
export enum OfferEventKind {
  SENT = 'SENT',
  COUNTERED = 'COUNTERED',
  /** HR answered a counter and kept the same terms. */
  KEPT = 'KEPT',
  ACCEPTED = 'ACCEPTED',
  DECLINED = 'DECLINED',
  WITHDRAWN = 'WITHDRAWN',
}

/** Waiting on someone: only one per application. */
export const OPEN_OFFER_STATUSES: readonly OfferStatus[] = [
  OfferStatus.SENT,
  OfferStatus.COUNTERED,
];

/** An offer goes out once the latest round is passed. */
export const OFFERABLE_APPLICATION_STATUS = JobApplicationStatus.INTERVIEW;

export const OFFER_LIMITS = {
  NOTE_MAX_LENGTH: 2000,
  DESIGNATION_MAX_LENGTH: 150,
  LOCATION_MAX_LENGTH: 255,
  MAX_PROBATION_MONTHS: 24,
  MAX_NOTICE_DAYS: 180,
  /** How long an offer can stay open. */
  MAX_VALID_DAYS: 60,
  MAX_MONTHLY_AMOUNT: 10_000_000,
} as const;

export const OFFER_ERRORS = {
  INVALID_DESIGNATION: 'Choose the designation from the list.',
  APPLICATION_NOT_FOUND: 'Application not found.',
  OFFER_NOT_FOUND: 'Offer not found.',
  NOT_READY:
    'An offer can be sent once the latest interview round is passed (or the interviews are skipped) and the application is in Interview.',
  ALREADY_OPEN: 'This application already has an offer waiting for an answer. Revise it instead.',
  ALREADY_ACCEPTED: 'The candidate has already accepted an offer.',
  NOT_OPEN: 'This offer is no longer open.',
  NOT_COUNTERED: 'The candidate has not asked for changes to this offer.',
  EXPIRED: 'This offer has expired. Ask HR to send a new one.',
  JOINING_IN_PAST: 'The joining date cannot be in the past.',
  VALID_UNTIL_RANGE: `The offer must stay open from today for at most ${OFFER_LIMITS.MAX_VALID_DAYS} days, and close on or before the joining date.`,
  PROBATION_MONTHS: `Give the probation period, 1 to ${OFFER_LIMITS.MAX_PROBATION_MONTHS} months.`,
  GROSS_REQUIRED: 'Give the monthly salary.',
  REASON_REQUIRED: 'Add a reason.',
  MESSAGE_REQUIRED: 'Add a message for HR.',
} as const;

export const OFFER_RESPONSES = {
  SENT: 'Offer sent to the candidate.',
  REVISED: 'Revised offer sent to the candidate.',
  WITHDRAWN: 'Offer withdrawn.',
  KEPT: 'Reply sent. The offer stays as it is.',
  ACCEPTED: 'Offer accepted. HR will share the joining details.',
  DECLINED: 'Offer declined.',
  COUNTERED: 'Your request was sent to HR.',
} as const;

export const POSTGRES_UNIQUE_VIOLATION = '23505';
