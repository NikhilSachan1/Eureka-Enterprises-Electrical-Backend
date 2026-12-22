import { OwnSettlementView } from '../final-settlements/final-settlement.types';
import {
  ExitType,
  NoticeSource,
  ResignationEventKind,
  ResignationReason,
  ResignationStatus,
  ShortNoticeAction,
} from './constants/resignation.constants';

/** A step stored on the resignation row. */
export interface ResignationEventEntry {
  kind: ResignationEventKind;
  at: Date;
  by: string;
  note: string | null;
  /** The last working day after this step, where the step sets one. */
  lastWorkingDate: string | null;
}

export interface ResignationEventView extends Omit<ResignationEventEntry, 'by'> {
  actorName: string;
  /** The employee did it, not HR. */
  isEmployee: boolean;
}

/** The notice period an employee owes. */
export interface NoticeTerms {
  days: number;
  source: NoticeSource;
}

/** The `notice_and_probation` configuration. */
export interface NoticePolicy {
  noticeDays: number;
  probationMonths: number;
  probationNoticeDays: number;
}

export interface OfferNoticeRow {
  isProbation: boolean;
  probationMonths: number | null;
  probationNoticeDays: number | null;
  noticePeriodDays: number;
  joiningDate: string;
}

export interface ResignationEmployee {
  id: string;
  name: string;
  employeeCode: string | null;
  designation: string | null;
  dateOfJoining: string | null;
  contactNumber: string | null;
  email: string;
  isActive: boolean;
}

/** What HR fixes when accepting, or changes afterwards. */
export interface ResignationTerms {
  lastWorkingDate: string;
  noticeDays: number;
  shortNoticeAction: ShortNoticeAction | null;
}

/** A resignation as both HR and the employee see it. */
export interface ResignationView {
  id: string;
  type: ExitType;
  status: ResignationStatus;
  /** Null for a termination. */
  reason: ResignationReason | null;
  note: string;
  submittedOn: string;
  requestedLastDate: string;
  noticeDays: number;
  /** The last day if the whole notice is served. */
  noticeEndDate: string;
  /** Fixed by HR on acceptance. */
  lastWorkingDate: string | null;
  /** Notice days not served, up to the fixed (or, before that, the requested) last day. */
  shortNoticeDays: number;
  shortNoticeAction: ShortNoticeAction | null;
  hasLetter: boolean;
  events: ResignationEventView[];
}

export interface HrResignationView extends ResignationView {
  employee: ResignationEmployee;
  /** Accept or reject. */
  canDecide: boolean;
  /** Change the last working day, or cancel. */
  canChange: boolean;
  /** The settlement is approved or paid, so the exit cannot be changed any more. */
  isSettled: boolean;
}

/** An employee HR can record an exit for. */
export interface ExitCandidate {
  id: string;
  name: string;
  employeeCode: string | null;
}

export interface ResignationSaved {
  message: string;
  /** Why the settlement draft is not ready, for HR; null when it is. */
  warning: string | null;
}

export interface MyResignationPanel {
  /** The full and final, once the resignation is accepted. */
  settlement: OwnSettlementView | null;
  /** The live one, else null. */
  current: ResignationView | null;
  /** Closed ones, newest first. */
  past: ResignationView[];
  canSubmit: boolean;
  canWithdraw: boolean;
  notice: NoticeTerms;
  today: string;
  /** Today plus the notice period. */
  noticeEndDate: string;
}

export interface ResignationLetterLink {
  url: string;
  key: string;
}

export interface ResignationLetterData {
  companyName: string;
  companyAddress: string;
  companyLogo: string;
  refNumber: string;
  letterDate: string;
  employeeName: string;
  employeeFirstName: string;
  employeeCode: string | null;
  designation: string | null;
  submittedOn: string;
  lastWorkingDate: string;
  noticeDays: number;
  shortNoticeDays: number;
  shortNoticeAction: ShortNoticeAction | null;
  /** HR changed the terms after the first letter. */
  isRevised: boolean;
}
