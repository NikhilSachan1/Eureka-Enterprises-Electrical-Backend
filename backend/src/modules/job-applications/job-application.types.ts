import { OfferEventView, OfferHistoryInfo, OfferTerms } from '../offers/offer.types';
import { JoiningHistoryInfo } from '../joinings/joining.types';
import { JoiningEventKind, JoiningStatus } from '../joinings/constants/joining.constants';
import { TestHistoryInfo } from '../mcq/mcq.types';
import {
  ApplicationActorType,
  JobApplicationStatus,
  ApplicationHistoryKind,
  ApplicationSkipStage,
} from './constants/job-application.constants';
import { JobApplicationEntity } from './entities/job-application.entity';
import { JobOpeningSummary } from '../job-openings/job-opening.types';
import { CandidateTestSummary, ResultChangeInfo } from '../mcq/mcq.types';
import { CandidateInterviewView, InterviewHistoryInfo } from '../interviews/interview.types';

export interface CandidateApplicationView {
  id: string;
  status: JobApplicationStatus;
  appliedAt: Date;
  statusChangedAt: Date;
  withdrawnAt: Date | null;
  canWithdraw: boolean;
  job: JobOpeningSummary;
  /** The latest test that was not cancelled. */
  test: CandidateTestSummary | null;
  /** Every test sent, cancelled ones included, newest first. */
  tests: CandidateTestSummary[];
  /** Interview rounds in order, cancelled ones included; no internal feedback. */
  interviews: CandidateInterviewView[];
  /** Notes written when moving the application (shortlist, reject, …), newest first. */
  hrMessages: CandidateHrMessage[];
  /** The newest offer version, if any. */
  offer: CandidateOfferSummary | null;
  /** Every status change, oldest first: applied, in review, shortlisted, … with who and when. */
  timeline: CandidateStatusStep[];
  /** HR skipped the MCQ test or the interviews, oldest first, with the reason. */
  skips: CandidateSkipView[];
}

/** One status change as the candidate sees it. byName is empty when the system made it. */
export interface CandidateStatusStep {
  fromStatus: JobApplicationStatus | null;
  status: JobApplicationStatus;
  actorType: ApplicationActorType;
  byName: string;
  at: Date;
}

/** HR skipped a stage, as the candidate sees it. */
export interface CandidateSkipView {
  stage: ApplicationSkipStage;
  /** The newest skip of its stage, made after the latest test or round: the stage is skipped now. */
  isActive: boolean;
  reason: string;
  byName: string;
  at: Date;
}

/** A note written with a status change, as the candidate sees it, with who and when. */
export interface CandidateHrMessage {
  /** REJECTED when this note reopened the application. */
  fromStatus: JobApplicationStatus | null;
  status: JobApplicationStatus;
  note: string;
  byName: string;
  at: Date;
}

/** Counts for the careers home tiles. */
export interface CandidateApplicationSummary {
  applied: number;
  inReview: number;
  interviews: number;
  offers: number;
  active: number;
}

export interface CandidateApplicationList {
  records: CandidateApplicationView[];
  summary: CandidateApplicationSummary;
}

/** A row in HR's applications table. */
export interface HrApplicationListItem {
  id: string;
  status: JobApplicationStatus;
  appliedAt: Date;
  statusChangedAt: Date;
  candidate: { id: string; firstName: string; lastName: string; email: string; phone: string };
  job: { id: string; title: string };
  isFresher: boolean | null;
  totalExperienceYears: number | null;
  expectedCtc: number | null;
  noticePeriodDays: number | null;
  city: string | null;
  state: string | null;
  /** Status of the latest test that was not cancelled. */
  testStatus: string | null;
  /** The status before the current one (shows where a rejection or withdrawal happened). */
  previousStatus: JobApplicationStatus | null;
  /** The latest interview round that was not cancelled. */
  interviewStatus: string | null;
  interviewRound: number | null;
  interviewScheduledAt: Date | null;
}

export interface HrApplicationList {
  records: HrApplicationListItem[];
  totalRecords: number;
}

/** One history row: a status change (with from/to) or a test step (with test). */
export interface HrApplicationEventView {
  id: string;
  kind: ApplicationHistoryKind;
  fromStatus: JobApplicationStatus | null;
  /** Null for test steps. */
  toStatus: JobApplicationStatus | null;
  note: string | null;
  actorType: ApplicationActorType;
  actorName: string;
  createdAt: Date;
  /** Only for test steps. */
  test: TestHistoryInfo | null;
  /** Only for interview steps. */
  interview: InterviewHistoryInfo | null;
  /** Only for a corrected test or interview result. */
  resultChange: ResultChangeInfo | null;
  /** Only for offer steps. */
  offer: OfferHistoryInfo | null;
  /** Only for joining steps. */
  joining: JoiningHistoryInfo | null;
}

/** Everything HR needs to decide on one application. */
export interface HrApplicationDetail {
  id: string;
  status: JobApplicationStatus;
  appliedAt: Date;
  statusChangedAt: Date;
  withdrawnAt: Date | null;
  candidate: HrApplicationListItem['candidate'];
  job: JobOpeningSummary;
  /** The profile as it was when the candidate applied. */
  profile: JobApplicationEntity['profileSnapshot'];
  /** Statuses HR can move it to now. */
  allowedMoves: JobApplicationStatus[];
  /** Stages HR skipped, newest first. */
  skips: HrApplicationSkipView[];
  history: HrApplicationEventView[];
}

/** A skipped MCQ test or interviews: why, who and when. */
export interface HrApplicationSkipView {
  id: string;
  stage: ApplicationSkipStage;
  reason: string;
  byName: string;
  at: Date;
}

/** A job that has applications, for HR's job filter. */
export interface HrApplicationJobOption {
  id: string;
  title: string;
  applications: number;
}

/** The newest offer on a candidate's application card. */
export type CandidateOfferSummary = OfferTerms & {
  canRespond: boolean;
  /** Where the joining letter stands, once HR sends it. */
  joiningStatus: JoiningStatus | null;
  /** This version's steps: sent, countered, accepted, …, oldest first. */
  events: OfferEventView[];
  /** The live joining letter's steps, oldest first; empty until HR sends it. */
  joiningEvents: CandidateJoiningEvent[];
};

/** A joining letter step as the candidate sees it. */
export interface CandidateJoiningEvent {
  kind: JoiningEventKind;
  at: Date;
  actorType: ApplicationActorType;
  actorName: string;
  note: string | null;
}
