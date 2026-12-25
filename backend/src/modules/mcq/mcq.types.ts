import {
  ApplicationActorType,
  ApplicationHistoryKind,
} from '../job-applications/constants/job-application.constants';
import { ApplicationTestStatus, McqAutoSubmitReason, McqLevel } from './constants/mcq.constants';

/** Question id → the option indexes the candidate chose (one, or several for multi-answer). */
export type TestAnswers = Record<string, number[]>;

/** A pass or fail corrected by HR. */
export interface TestResultChangeEntry {
  at: Date;
  by: string;
  from: ApplicationTestStatus;
  to: ApplicationTestStatus;
  reason: string;
}

/** A correction with the name of whoever made it. */
export interface TestResultChangeView {
  at: Date;
  byName: string;
  from: ApplicationTestStatus;
  to: ApplicationTestStatus;
  reason: string;
}

/** What a result-changed history row moved between. */
export interface ResultChangeInfo {
  from: string;
  to: string;
}

/** A question as copied into a test. */
export interface TestQuestionSnapshot {
  id: string;
  question: string;
  options: string[];
  /** One or more; a question scores only when the chosen options match exactly. */
  correctIndexes: number[];
  /** Why the answer is correct; absent on tests sent before explanations existed. */
  explanation?: string | null;
  /** Absent on tests sent before levels existed. */
  level?: McqLevel;
}

export interface McqImportRowError {
  /** Line number in the file, counting the header as 1. */
  row: number;
  message: string;
}

export interface McqImportResult {
  message: string;
  imported: number;
  skipped: number;
  errors: McqImportRowError[];
}

/** A parsed, checked CSV row ready to save. */
export interface McqImportCandidate {
  row: number;
  question: string;
  options: string[];
  correctIndexes: number[];
  explanation: string | null;
  /** Null when the file has no level for the row: new questions get Basic, old ones keep theirs. */
  level: McqLevel | null;
  normalizedQuestion: string;
}

/** How many questions a test can draw from. */
export interface McqBankCount {
  activeQuestionCount: number;
  /** Active questions with one correct option. */
  singleCount: number;
  /** Active questions with two or more correct options. */
  multipleCount: number;
}

/** Active questions at one level. */
export interface McqLevelBankCount extends McqBankCount {
  level: McqLevel;
}

/** The whole active bank, and the same counts per level (every level listed, easiest first). */
export interface McqBankSize extends McqBankCount {
  levels: McqLevelBankCount[];
}

/** How many of each kind a test takes. */
export interface McqQuestionMix {
  single: number;
  multiple: number;
}

/** One question of a scored test with the right and chosen options; HR and the candidate see it. */
export interface TestQuestionReview {
  id: string;
  question: string;
  options: string[];
  correctIndexes: number[];
  /** Empty when not answered. */
  chosenIndexes: number[];
  isCorrect: boolean;
  /** Why the answer is correct, when the question has one. */
  explanation: string | null;
  /** Null on tests sent before levels existed. */
  level: McqLevel | null;
}

/** HR's view of a test. */
export interface HrApplicationTestView {
  id: string;
  status: ApplicationTestStatus;
  questionCount: number;
  marksPerQuestion: number;
  totalMarks: number;
  passMarks: number;
  durationMinutes: number;
  /** The levels the questions came from; null on tests sent before levels existed. */
  levels: McqLevel[] | null;
  sentAt: Date;
  startedAt: Date | null;
  deadlineAt: Date | null;
  submittedAt: Date | null;
  isAutoSubmitted: boolean;
  autoSubmitReason: McqAutoSubmitReason | null;
  answeredCount: number;
  correctCount: number | null;
  score: number | null;
  decidedAt: Date | null;
  decidedByName: string | null;
  sentByName: string | null;
  note: string | null;
  cancelledAt: Date | null;
  /** Times the candidate left the test tab while it ran. */
  tabSwitchCount: number;
  /** HR's corrections of the pass or fail, oldest first. */
  resultChanges: TestResultChangeView[];
  /** The latest test that was not cancelled, passed or failed, on an open application. */
  canChangeResult: boolean;
  /** Only once scored. */
  review: TestQuestionReview[];
}

/** HR's first pass, fail or cancel on a test, with its note; corrections come separately. */
export interface CandidateTestDecision {
  status: ApplicationTestStatus;
  note: string | null;
  byName: string;
  at: Date;
}

/** A result correction as the candidate sees it. */
export interface CandidateTestResultChange {
  from: ApplicationTestStatus;
  to: ApplicationTestStatus;
  reason: string;
  byName: string;
  at: Date;
}

/** The short form shown on the candidate's application card. */
export interface CandidateTestSummary {
  id: string;
  status: ApplicationTestStatus;
  questionCount: number;
  durationMinutes: number;
  totalMarks: number;
  score: number | null;
  sentAt: Date;
  deadlineAt: Date | null;
  /** The note written when the test was passed, failed or cancelled, with who and when. */
  actionNote: ActionNote | null;
  submittedAt: Date | null;
  /** Submitted for the candidate: the time ran out, or they left the test tab too often. */
  isAutoSubmitted: boolean;
  autoSubmitReason: McqAutoSubmitReason | null;
  /** Times the candidate left the test tab; HR sees it too. */
  tabSwitchCount: number;
  /** Leaving the tab this many times submits the test. */
  tabSwitchLimit: number;
  startedAt: Date | null;
  /** The first decision, as it was made; a later correction does not relabel it. */
  decision: CandidateTestDecision | null;
  /** Corrections after the decision, oldest first. */
  resultChanges: CandidateTestResultChange[];
}

/** A note left with an action, shown with the name of whoever took it. */
export interface ActionNote {
  note: string;
  byName: string;
  at: Date;
}

/** A question as the candidate sees it: no correct answer. */
export interface CandidateTestQuestion {
  id: string;
  question: string;
  options: string[];
  /** More than one correct option: the page says "Select all that apply". */
  isMultiple: boolean;
}

/** The test page. Questions only while it is in progress; the score once submitted. */
export interface CandidateTestView extends CandidateTestSummary {
  jobTitle: string;
  marksPerQuestion: number;
  startedAt: Date | null;
  /** Server time, so the page can correct the candidate's clock. */
  serverNow: Date;
  questions: CandidateTestQuestion[];
  answers: TestAnswers;
  answeredCount: number;
  correctCount: number | null;
  /** Once submitted: every question with the candidate's and the correct answer. */
  review: TestQuestionReview[];
}

/** What leaving the test tab did. */
export interface CandidateAwayResult {
  tabSwitchCount: number;
  /** True when this time went past the warnings and the test was submitted. */
  isSubmitted: boolean;
}

/** The test behind a history row. */
export interface TestHistoryInfo {
  /** 1 for the first test of the application, 2 for the retest, and so on. */
  number: number;
  questionCount: number;
  durationMinutes: number;
  totalMarks: number;
  passMarks: number;
  score: number | null;
  autoSubmitReason: McqAutoSubmitReason | null;
  tabSwitchCount: number;
}

/** A step of one test, for the application history. */
export interface TestHistoryEvent {
  id: string;
  kind: ApplicationHistoryKind;
  actorType: ApplicationActorType;
  /** Null when it is the candidate; the caller fills in their name. */
  actorName: string | null;
  at: Date;
  note: string | null;
  test: TestHistoryInfo;
  /** Only for a result change. */
  resultChange: ResultChangeInfo | null;
}
