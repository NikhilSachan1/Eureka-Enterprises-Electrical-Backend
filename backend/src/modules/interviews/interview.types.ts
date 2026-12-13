import {
  ApplicationActorType,
  ApplicationHistoryKind,
} from '../job-applications/constants/job-application.constants';
import { ActionNote, ResultChangeInfo } from '../mcq/mcq.types';
import {
  InterviewMode,
  InterviewRoundType,
  InterviewStatus,
} from './constants/interview.constants';
import { ApplicationInterviewEntity } from './entities/application-interview.entity';

/** The where, when and who of a schedule or reschedule, ready to save. */
export type InterviewPlace = Pick<
  ApplicationInterviewEntity,
  | 'scheduledAt'
  | 'durationMinutes'
  | 'mode'
  | 'location'
  | 'meetingLink'
  | 'interviewerUserId'
  | 'interviewerName'
  | 'candidateNote'
>;

/** A result corrected by HR. */
export interface InterviewResultChangeEntry {
  at: Date;
  by: string;
  from: InterviewStatus;
  to: InterviewStatus;
  reason: string;
}

/** A correction with the name of whoever made it. */
export interface InterviewResultChangeView {
  at: Date;
  byName: string;
  from: InterviewStatus;
  to: InterviewStatus;
  reason: string;
}

/** One reschedule, as stored on the interview. */
export interface InterviewRescheduleEntry {
  at: Date;
  by: string;
  reason: string;
  previousScheduledAt: Date;
  scheduledAt: Date;
}

/** A reschedule with the name of whoever did it. */
export interface InterviewRescheduleView {
  at: Date;
  byName: string;
  reason: string;
  previousScheduledAt: Date;
  scheduledAt: Date;
}

/** The details both HR and the candidate see. */
export interface InterviewDetails {
  id: string;
  roundNumber: number;
  roundType: InterviewRoundType;
  status: InterviewStatus;
  scheduledAt: Date;
  durationMinutes: number;
  mode: InterviewMode;
  location: string | null;
  meetingLink: string | null;
  interviewerName: string;
  candidateNote: string | null;
}

/** HR's view of one round, with the internal feedback. */
export interface HrInterviewView extends InterviewDetails {
  interviewerUserId: string | null;
  scheduledByName: string | null;
  createdAt: Date;
  reschedules: InterviewRescheduleView[];
  cancelledAt: Date | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  completedAt: Date | null;
  rating: number | null;
  feedback: string | null;
  feedbackAt: Date | null;
  feedbackByName: string | null;
  /** The on-hold step, kept after a final result. */
  hold: ActionNote | null;
  /** Pass or fail, with HR's note (the note may be empty). */
  result: InterviewResultNote | null;
  /** HR's corrections of the result, oldest first. */
  resultChanges: InterviewResultChangeView[];
  /** The latest round that was not cancelled, passed or failed, on an open application. */
  canChangeResult: boolean;
}

/** A result with an optional note, who gave it and when. */
export interface InterviewResultNote {
  note: string | null;
  byName: string;
  at: Date;
}

/** The candidate's view: no rating or feedback. */
export interface CandidateInterviewView extends InterviewDetails {
  /** When the round was scheduled; a skip after it is still in force. */
  createdAt: Date;
  /** The latest reschedule. */
  rescheduled: { reason: string; byName: string; at: Date } | null;
  cancelled: { reason: string | null; byName: string | null; at: Date } | null;
  /** The current result: on hold, passed or failed. */
  result: InterviewResultNote | null;
}

/** The round behind a history row. */
export interface InterviewHistoryInfo {
  roundNumber: number;
  roundType: InterviewRoundType;
  mode: InterviewMode;
  durationMinutes: number;
  interviewerName: string;
  /** The time at this step: the new time for a reschedule. */
  scheduledAt: Date;
  /** Only for a reschedule. */
  previousScheduledAt: Date | null;
  /** Only for the completed step. */
  rating: number | null;
}

/** A step of one interview, for the application history. */
export interface InterviewHistoryEvent {
  id: string;
  kind: ApplicationHistoryKind;
  actorType: ApplicationActorType;
  actorName: string | null;
  at: Date;
  note: string | null;
  interview: InterviewHistoryInfo;
  /** Only for a result change. */
  resultChange: ResultChangeInfo | null;
}
