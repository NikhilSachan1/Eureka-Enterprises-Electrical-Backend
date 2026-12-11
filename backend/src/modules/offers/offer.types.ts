import { ApplicationActorType } from '../job-applications/constants/job-application.constants';
import { OfferEventKind, OfferStatus } from './constants/offer.constants';

/** A step stored on the offer row; `by` is a user id for HR, the candidate id for the candidate. */
export interface OfferEventEntry {
  kind: OfferEventKind;
  at: Date;
  actorType: ApplicationActorType;
  by: string | null;
  note: string | null;
}

/** What the candidate asked for. */
export interface OfferCounter {
  /** Monthly gross wanted. */
  expectedGross: number;
  joiningDate: string | null;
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
}

/** HR's view: every version, newest first. */
export interface HrOfferView extends OfferTerms {
  events: OfferEventView[];
  /** Open or expired without answer: HR can revise or withdraw. */
  canRevise: boolean;
  canWithdraw: boolean;
  /** Countered: HR can keep the offer as it is. */
  canKeep: boolean;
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
