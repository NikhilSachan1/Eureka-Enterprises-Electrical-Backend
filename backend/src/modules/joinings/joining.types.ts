import { ApplicationOfferEntity } from '../offers/entities/application-offer.entity';
import { CandidateEntity } from '../candidates/entities/candidate.entity';
import { CandidateProfileEntity } from '../candidates/entities/candidate-profile.entity';
import { ApplicationActorType } from '../job-applications/constants/job-application.constants';
import { CompanyPolicySection } from '../company-policies/company-policy.types';
import { JoiningEventKind, JoiningStatus, LetterKind } from './constants/joining.constants';

/** A step stored on the joining row; `by` is a user id for HR, the candidate id for the candidate. */
export interface JoiningEventEntry {
  kind: JoiningEventKind;
  at: Date;
  actorType: ApplicationActorType;
  by: string | null;
  note: string | null;
  issueNumber: number;
  /** Only for JOINED: the new employee code. */
  employeeId?: string | null;
}

export interface JoiningEventView {
  kind: JoiningEventKind;
  at: Date;
  actorType: ApplicationActorType;
  actorName: string;
  note: string | null;
  issueNumber: number;
  employeeId: string | null;
}

/** The joining letter as both HR and the candidate see it. */
export interface JoiningView {
  id: string;
  offerId: string;
  status: JoiningStatus;
  issueNumber: number;
  refNumber: string;
  issuedAt: Date;
  sentByName: string;
  acceptedAt: Date | null;
  joinedAt: Date | null;
  joiningDate: string;
  employeeId: string | null;
  events: JoiningEventView[];
}

/** HR's joining panel: the letter, if any, and what HR can do now. */
export interface HrJoiningPanel {
  joining: JoiningView | null;
  /** The accepted offer the letter comes from. */
  offerId: string | null;
  joiningDate: string | null;
  canSend: boolean;
  canMarkJoined: boolean;
  /** The joining date is still ahead: the button waits. */
  isBeforeJoiningDate: boolean;
  /** The code the employee will get, shown before HR confirms. */
  nextEmployeeId: string | null;
  /** The employee type they join as: from the job's employment type and the offer's probation. */
  employeeType: JoiningEmployeeType | null;
}

/** An option of the employment types list. */
export interface JoiningEmployeeType {
  value: string;
  label: string;
}

/** The candidate's view of their joining letter. */
export interface CandidateJoiningView extends JoiningView {
  canAccept: boolean;
}

/** A link to the letter PDF. */
export interface JoiningLetterLink {
  url: string;
  key: string;
}

/** One joining step in the application history. */
export interface JoiningHistoryEvent {
  id: string;
  kind: JoiningEventKind;
  at: Date;
  actorType: ApplicationActorType;
  actorName: string | null;
  note: string | null;
  joining: JoiningHistoryInfo;
}

export interface JoiningHistoryInfo {
  issueNumber: number;
  refNumber: string;
  employeeId: string | null;
}

/** A salary line on the annexure. */
export interface JoiningLetterSalaryLine {
  label: string;
  monthly: number;
}

/** Everything the offer or appointment letter PDF prints. */
export interface JoiningLetterData {
  kind: LetterKind;
  /** Offer letter only: the last day to answer. */
  validUntil: string | null;
  /** Benefits, conditions, documents to bring: HR's own words on the offer. */
  otherTerms: string | null;
  /** Annexure B. */
  policies: CompanyPolicySection[];
  companyName: string;
  companyAddress: string;
  companyLogo: string;
  refNumber: string;
  letterDate: string;
  isDraft: boolean;
  candidateName: string;
  candidateFirstName: string;
  addressLines: string[];
  candidateEmail: string;
  candidatePhone: string;
  designation: string;
  workLocation: string | null;
  joiningDate: string;
  isProbation: boolean;
  probationMonths: number | null;
  probationNoticeDays: number | null;
  noticePeriodDays: number;
  earnings: JoiningLetterSalaryLine[];
  grossMonthly: number;
  deductions: JoiningLetterSalaryLine[];
  netMonthly: number;
  employerContributions: JoiningLetterSalaryLine[];
  ctcMonthly: number;
  ctcAnnualInWords: string;
  /** Printed once the candidate accepts: who and when. */
  acceptance: { name: string; at: string } | null;
}

/** What a letter is written from. */
export interface JoiningLetterSource {
  kind: LetterKind;
  policies: CompanyPolicySection[];
  offer: ApplicationOfferEntity;
  candidate: CandidateEntity;
  profile: CandidateProfileEntity | null;
  designationLabel: string;
  refNumber: string;
  letterDate: Date;
  isDraft: boolean;
  acceptedAt: Date | null;
}
