import { ApplicationActorType } from '../job-applications/constants/job-application.constants';
import { OfferEventKind, OfferStatus, OfferAmendField } from './constants/offer.constants';

/** A step stored on the offer row; `by` is a user id for HR, the candidate id for the candidate. */
export interface OfferEventEntry {
  kind: OfferEventKind;
  at: Date;
  actorType: ApplicationActorType;
  by: string | null;
  note: string | null;
  /** Only for AMENDED: each term that changed, before and after. */
  changes?: OfferTermChange[];
}

/** One changed term, as shown: dates "YYYY-MM-DD", the designation by its label. */
export interface OfferTermChange {
  field: OfferAmendField;
  from: string | number | boolean | null;
  to: string | number | boolean | null;
}

/** What the candidate asked to change; each part is optional, the message is not. */
export interface OfferCounter {
  /** Monthly gross wanted. */
  expectedGross: number | null;
  joiningDate: string | null;
  /** Notice period (days, after confirmation) wanted. */
  noticePeriodDays?: number | null;
  /** Anything else, and why. */
  message: string;
  at: Date;
}

/** The terms of one version, as both HR and the candidate see them. */
export interface OfferTerms {
  id: string;
  version: number;
  status: OfferStatus;
  /** Sent, valid-until date passed, no answer. */
  isExpired: boolean;
  /** The designation's label, as the candidate reads it. */
  designation: string;
  /** The designation code stored on the offer (older offers hold free text here). */
  designationCode: string;
  workLocation: string | null;
  joiningDate: string;
  validUntil: string;
  isProbation: boolean;
  probationMonths: number | null;
  probationNoticeDays: number | null;
  noticePeriodDays: number;
  terms: string | null;
  /** Monthly figures. */
  salary: OfferSalary;
  counter: OfferCounter | null;
  sentAt: Date;
  sentByName: string;
}

export interface OfferSalary {
  basicSalary: number;
  hra: number;
  conveyanceAllowance: number;
  medicalAllowance: number;
  specialAllowance: number;
  pfApplicable: boolean;
  grossSalary: number;
  employeePf: number;
  employeeEsic: number;
  totalDeductions: number;
  netSalary: number;
  employerPf: number;
  employerEsic: number;
  /** Monthly CTC; ×12 for the year. */
  ctc: number;
  annualCtc: number;
}

/** A step with who did it, for the offer's own timeline. */
export interface OfferEventView {
  kind: OfferEventKind;
  at: Date;
  actorType: ApplicationActorType;
  actorName: string;
  note: string | null;
  /** Only for AMENDED. */
  changes: OfferTermChange[];
}

/** HR's view: every version, newest first. */
export interface HrOfferView extends OfferTerms {
  events: OfferEventView[];
  /** Open or expired without answer: HR can revise or withdraw. */
  canRevise: boolean;
  canWithdraw: boolean;
  /** Countered: HR can keep the offer as it is. */
  canKeep: boolean;
  /** Accepted and not joined yet: HR can change the joining date, probation, notice... */
  canAmend: boolean;
}

/** A link to an offer letter PDF. */
export interface OfferLetterLink {
  url: string;
  key: string;
}

/** The candidate's view of the current version. */
export interface CandidateOfferView extends OfferTerms {
  jobTitle: string;
  events: OfferEventView[];
  canRespond: boolean;
}

/** What a history row shows for an offer step. */
export interface OfferHistoryInfo {
  version: number;
  grossSalary: number;
  annualCtc: number;
  joiningDate: string;
  counterGross: number | null;
  counterJoiningDate: string | null;
  counterNoticePeriodDays: number | null;
  /** Only for a change of terms. */
  changes: OfferTermChange[];
}

export interface OfferHistoryEvent {
  id: string;
  kind: string;
  at: Date;
  actorType: ApplicationActorType;
  actorName: string | null;
  note: string | null;
  offer: OfferHistoryInfo;
}
