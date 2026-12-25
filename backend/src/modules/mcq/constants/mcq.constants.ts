/**
 * Recruitment MCQ test: a question bank and the test each shortlisted candidate takes. HR sets
 * the test up when sending it, and its questions are picked at random from the bank.
 */

export const MCQ_PERMISSIONS = {
  VIEW: 'recruitment.mcq.view-list',
  MANAGE: 'recruitment.mcq.manage',
} as const;

export const MCQ_LIMITS = {
  QUESTION_MAX_LENGTH: 1000,
  OPTION_MAX_LENGTH: 300,
  EXPLANATION_MAX_LENGTH: 2000,
  MIN_OPTIONS: 2,
  MAX_OPTIONS: 4,
  MAX_QUESTIONS_PER_TEST: 200,
  MAX_MARKS_PER_QUESTION: 100,
  MIN_DURATION_MINUTES: 1,
  MAX_DURATION_MINUTES: 300,
  NOTE_MAX_LENGTH: 1000,
  IMPORT_MAX_ROWS: 2000,
  /** About 2 MB of CSV text. */
  IMPORT_MAX_LENGTH: 2_000_000,
} as const;

/** Answers that arrive this long after the deadline still count (slow networks). */
export const TEST_DEADLINE_GRACE_MS = 30_000;

/**
 * Leaving the test tab this many times submits the test with the answers saved so far; the
 * times before that are warnings.
 */
export const MCQ_TAB_SWITCH_LIMIT = 3;

/** Why a test was submitted for the candidate. */
export enum McqAutoSubmitReason {
  /** The timer ran out. */
  TIME_UP = 'TIME_UP',
  /** The candidate left the test tab more often than the warnings allow. */
  TAB_SWITCH = 'TAB_SWITCH',
}

/** Option letters used in the CSV and on screen. */
export const MCQ_OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

/** CSV columns, in order. option_c and option_d may be empty. */
export const MCQ_CSV_COLUMNS = [
  'question',
  'option_a',
  'option_b',
  'option_c',
  'option_d',
  'correct_option',
] as const;

/** How hard a question is. HR picks one or more when sending a test. */
export enum McqLevel {
  BASIC = 'BASIC',
  INTERMEDIATE = 'INTERMEDIATE',
  ADVANCED = 'ADVANCED',
}

/** Easiest first. */
export const MCQ_LEVELS: readonly McqLevel[] = [
  McqLevel.BASIC,
  McqLevel.INTERMEDIATE,
  McqLevel.ADVANCED,
];

/** Given to a question when no level is set, and to questions added before levels existed. */
export const MCQ_DEFAULT_LEVEL = McqLevel.BASIC;

/** What the CSV level cell may say (lower-case), common misspellings included. */
export const MCQ_CSV_LEVEL_VALUES: Record<string, McqLevel> = {
  basic: McqLevel.BASIC,
  b: McqLevel.BASIC,
  intermediate: McqLevel.INTERMEDIATE,
  intermidiate: McqLevel.INTERMEDIATE,
  i: McqLevel.INTERMEDIATE,
  advanced: McqLevel.ADVANCED,
  advance: McqLevel.ADVANCED,
  a: McqLevel.ADVANCED,
};

/** Optional column after correct_option: why the answer is correct. Files without it still import. */
export const MCQ_CSV_EXPLANATION_COLUMN = 'explanation';

/** Optional column after correct_option: Basic, Intermediate or Advanced; empty means Basic. */
export const MCQ_CSV_LEVEL_COLUMN = 'level';

/** Columns that may follow the required ones, in any order. */
export const MCQ_CSV_OPTIONAL_COLUMNS: readonly string[] = [
  MCQ_CSV_EXPLANATION_COLUMN,
  MCQ_CSV_LEVEL_COLUMN,
];

/** SINGLE: one correct option. MULTIPLE: two or more ("select all that apply"). */
export enum McqAnswerType {
  SINGLE = 'SINGLE',
  MULTIPLE = 'MULTIPLE',
}

/** When the bank has both kinds, about this share of a test is single-answer; the rest multiple. */
export const MCQ_SINGLE_ANSWER_SHARE = 0.75;

/** SQL test for a question's kind, on the query alias `q`. */
export const MCQ_ANSWER_TYPE_SQL: Record<McqAnswerType, string> = {
  [McqAnswerType.SINGLE]: 'jsonb_array_length("q"."correctIndexes") = 1',
  [McqAnswerType.MULTIPLE]: 'jsonb_array_length("q"."correctIndexes") > 1',
};

export enum McqQuestionSortFields {
  CREATED_AT = 'createdAt',
  UPDATED_AT = 'updatedAt',
}

/**
 * SENT: waiting for the candidate. IN_PROGRESS: started, the timer runs. SUBMITTED: scored,
 * waiting for HR. PASSED / FAILED: HR's decision. CANCELLED: HR cancelled it, or the
 * application was rejected or withdrawn.
 */
export enum ApplicationTestStatus {
  SENT = 'SENT',
  IN_PROGRESS = 'IN_PROGRESS',
  SUBMITTED = 'SUBMITTED',
  PASSED = 'PASSED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}

/** Not finished: blocks sending another test to the same application. */
export const OPEN_TEST_STATUSES: readonly ApplicationTestStatus[] = [
  ApplicationTestStatus.SENT,
  ApplicationTestStatus.IN_PROGRESS,
  ApplicationTestStatus.SUBMITTED,
];

/** Can still be cancelled (once submitted, HR passes or fails it instead). */
export const CANCELLABLE_TEST_STATUSES: readonly ApplicationTestStatus[] = [
  ApplicationTestStatus.SENT,
  ApplicationTestStatus.IN_PROGRESS,
];

/** HR has passed or failed it; the result can be corrected. */
export const DECIDED_TEST_STATUSES: readonly ApplicationTestStatus[] = [
  ApplicationTestStatus.PASSED,
  ApplicationTestStatus.FAILED,
];

/** Has a score. */
export const SCORED_TEST_STATUSES: readonly ApplicationTestStatus[] = [
  ApplicationTestStatus.SUBMITTED,
  ApplicationTestStatus.PASSED,
  ApplicationTestStatus.FAILED,
];

export enum TestDecision {
  PASSED = 'PASSED',
  FAILED = 'FAILED',
}

export const MCQ_ERRORS = {
  QUESTION_NOT_FOUND: 'Question not found.',
  TEST_NOT_FOUND: 'Test not found.',
  APPLICATION_NOT_FOUND: 'Application not found.',
  DUPLICATE_QUESTION: 'This question is already in the bank.',
  OPTION_COUNT: `Give ${MCQ_LIMITS.MIN_OPTIONS} to ${MCQ_LIMITS.MAX_OPTIONS} options.`,
  EMPTY_OPTION: 'Options cannot be empty.',
  DUPLICATE_OPTIONS: 'Two options are the same.',
  CORRECT_OPTION: 'Choose at least one correct answer, and only from the options given.',
  PASS_MARKS: 'Pass marks cannot be more than the total marks.',
  NOT_ENOUGH_QUESTIONS: (needed: number, available: number) =>
    `The bank has only ${available} active questions; this test needs ${needed}.`,
  NOT_SHORTLISTED: 'Send a test only to a shortlisted application.',
  TEST_ALREADY_OPEN: 'This application already has a test that is not finished.',
  TEST_ALREADY_PASSED: 'The candidate has already passed a test for this application.',
  ANSWER_ALL: 'Answer every question before you submit.',
  CANNOT_CANCEL: 'Only a test that is not yet submitted can be cancelled.',
  NOT_SUBMITTED: 'You can pass or fail a test only after the candidate submits it.',
  REASON_REQUIRED: 'Add a reason.',
  CANNOT_CHANGE_RESULT: 'Only a passed or failed test can have its result changed.',
  SAME_RESULT: 'The test already has this result.',
  NOT_LATEST_TEST: 'Only the latest test can have its result changed.',
  INTERVIEWS_STARTED:
    'Interview rounds were scheduled after this test. Cancel them before changing the test result.',
  APPLICATION_CLOSED: 'This application is rejected or withdrawn. Reopen it first.',
  ALREADY_STARTED: 'This test has already been started.',
  NOT_STARTED: 'Start the test first.',
  NOT_IN_PROGRESS: 'This test is no longer open.',
  TIME_UP: 'Time is up. Your saved answers were submitted.',
  TAB_SWITCH_SUBMITTED:
    'You left the test tab too many times, so your saved answers were submitted.',
  INVALID_ANSWER: 'One of the answers is not valid for this test.',
  CSV_EMPTY: 'The file has no questions.',
  CSV_HEADER: `The first row must be: ${MCQ_CSV_COLUMNS.join(
    ',',
  )}, optionally followed by ${MCQ_CSV_OPTIONAL_COLUMNS.join(' and ')}.`,
  CSV_LEVEL: 'level must be Basic, Intermediate or Advanced (or left empty for Basic).',
  INVALID_LEVEL: `Invalid level. Choose one of: ${MCQ_LEVELS.join(', ')}`,
  NOT_ENOUGH_QUESTIONS_AT_LEVELS: (needed: number, available: number, levels: string) =>
    `The bank has only ${available} active ${levels} questions; this test needs ${needed}.`,
  CSV_EXPLANATION_TOO_LONG: `Explanation is longer than ${MCQ_LIMITS.EXPLANATION_MAX_LENGTH} characters.`,
  CSV_TOO_MANY: `A file can have at most ${MCQ_LIMITS.IMPORT_MAX_ROWS} questions.`,
  CSV_QUESTION_REQUIRED: 'Question is empty.',
  CSV_QUESTION_TOO_LONG: `Question is longer than ${MCQ_LIMITS.QUESTION_MAX_LENGTH} characters.`,
  CSV_OPTION_TOO_LONG: `An option is longer than ${MCQ_LIMITS.OPTION_MAX_LENGTH} characters.`,
  CSV_OPTIONS_REQUIRED: 'option_a and option_b are required.',
  CSV_OPTION_GAP: 'Fill option_c before option_d.',
  CSV_CORRECT_OPTION:
    'correct_option must be one or more of A, B, C, D (for example "B" or "A;C"), and those options must be filled.',
  CSV_UNCLOSED_QUOTE: 'A quote (") is not closed.',
  INVALID_STATUS: `Invalid status. Choose one of: ${Object.values(ApplicationTestStatus).join(
    ', ',
  )}`,
  INVALID_DECISION: `Invalid decision. Choose one of: ${Object.values(TestDecision).join(', ')}`,
} as const;

export const MCQ_RESPONSES = {
  QUESTION_CREATED: 'Question added.',
  QUESTION_UPDATED: 'Question updated.',
  QUESTION_DELETED: 'Question deleted.',
  QUESTION_ACTIVATED: 'Question is active. New tests can pick it.',
  QUESTION_DEACTIVATED: 'Question is inactive. New tests will not pick it.',
  IMPORTED: (imported: number, skipped: number, updated: number) =>
    [
      `${imported} questions imported.`,
      skipped ? `${skipped} already in the bank were skipped.` : '',
      updated ? `${updated} of those took the level or explanation from the file.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  IMPORT_FAILED: 'Nothing was imported. Fix the rows below and upload again.',
  TEST_SENT: 'Test sent. The candidate can take it from My applications.',
  TEST_CANCELLED: 'Test cancelled.',
  TEST_PASSED: 'Marked as passed.',
  TEST_FAILED: 'Marked as failed.',
  RESULT_CHANGED: 'Result changed.',
  TEST_STARTED: 'Test started.',
  ANSWERS_SAVED: 'Answers saved.',
  TEST_SUBMITTED: 'Test submitted.',
} as const;

/** Postgres error code for a unique index violation. */
export const POSTGRES_UNIQUE_VIOLATION = '23505';
