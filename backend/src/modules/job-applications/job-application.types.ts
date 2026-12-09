import { ApplicationActorType, JobApplicationStatus } from './constants/job-application.constants';
import { JobApplicationEntity } from './entities/job-application.entity';
import { JobOpeningSummary } from '../job-openings/job-opening.types';

export interface CandidateApplicationView {
  id: string;
  status: JobApplicationStatus;
  appliedAt: Date;
  statusChangedAt: Date;
  withdrawnAt: Date | null;
  canWithdraw: boolean;
  job: JobOpeningSummary;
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
}

export interface HrApplicationList {
  records: HrApplicationListItem[];
  totalRecords: number;
}

export interface HrApplicationEventView {
  id: string;
  fromStatus: JobApplicationStatus | null;
  toStatus: JobApplicationStatus;
  note: string | null;
  actorType: ApplicationActorType;
  actorName: string;
  createdAt: Date;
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
  history: HrApplicationEventView[];
}

/** A job that has applications, for HR's job filter. */
export interface HrApplicationJobOption {
  id: string;
  title: string;
  applications: number;
}
