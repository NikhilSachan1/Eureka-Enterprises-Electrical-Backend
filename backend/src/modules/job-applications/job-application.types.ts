import { JobApplicationStatus } from './constants/job-application.constants';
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
