import {
  MCQ_CSV_COLUMNS,
  MCQ_CSV_EXPLANATION_COLUMN,
  MCQ_ERRORS,
  MCQ_LIMITS,
  MCQ_OPTION_LETTERS,
} from './constants/mcq.constants';
import { McqImportCandidate, McqImportRowError } from './mcq.types';
import { toIndexSet } from './mcq-answer.util';

interface CsvRecord {
  /** Line the record starts on, from 1. */
  line: number;
  cells: string[];
}

interface ParsedCsv {
  records: CsvRecord[];
  unclosedQuoteLine: number | null;
}

/** Lower-case, single-spaced: two questions that differ only in spacing or case are the same. */
export const normalizeQuestion = (text: string): string =>
  text.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * RFC 4180 CSV: commas, double-quoted cells, "" for a quote inside a cell, and line breaks
 * inside quoted cells. Accepts a UTF-8 BOM and CRLF line ends (Excel's "CSV UTF-8").
 */
export const parseCsv = (text: string): ParsedCsv => {
  const source = text.replace(/^﻿/, '');
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const endRecord = (): void => {
    cells.push(cell);
    if (cells.some((value) => value.trim() !== '')) {
      records.push({ line: recordLine, cells });
    }
    cells = [];
    cell = '';
  };

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (inQuotes) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        if (char === '\n') line += 1;
        cell += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      endRecord();
      line += 1;
      recordLine = line;
    } else {
      cell += char;
    }
  }
  if (inQuotes) return { records, unclosedQuoteLine: recordLine };
  endRecord();
  return { records, unclosedQuoteLine: null };
};

/** The six required columns, then optionally `explanation`. */
const isHeaderValid = (cells: string[]): boolean => {
  const read = (index: number): string => (cells[index] ?? '').trim().toLowerCase();
  const extra = read(MCQ_CSV_COLUMNS.length);
  return (
    MCQ_CSV_COLUMNS.every((column, index) => read(index) === column) &&
    (!extra || extra === MCQ_CSV_EXPLANATION_COLUMN)
  );
};

/**
 * "B", "A;C", "A, C", "A C" or "AC" → option indexes. Null when empty, when anything but the
 * letters and separators is there, or when a letter points past the filled options.
 */
const readCorrectLetters = (value: string, optionCount: number): number[] | null => {
  const compact = value.toUpperCase().replace(/[\s,;|/]+/g, '');
  if (!compact || !/^[A-D]+$/.test(compact)) return null;
  const indexes = toIndexSet(
    [...compact].map((letter) =>
      MCQ_OPTION_LETTERS.indexOf(letter as (typeof MCQ_OPTION_LETTERS)[number]),
    ),
  );
  return indexes.every((index) => index < optionCount) ? indexes : null;
};

/** Checks one data row; returns the question to save, or why it cannot be used. */
const toCandidate = (record: CsvRecord): McqImportCandidate | McqImportRowError => {
  const [question = '', a = '', b = '', c = '', d = '', correct = '', explanation = ''] =
    record.cells.map((value) => value.trim());
  const fail = (message: string): McqImportRowError => ({ row: record.line, message });

  if (!question) return fail(MCQ_ERRORS.CSV_QUESTION_REQUIRED);
  if (question.length > MCQ_LIMITS.QUESTION_MAX_LENGTH)
    return fail(MCQ_ERRORS.CSV_QUESTION_TOO_LONG);
  if (!a || !b) return fail(MCQ_ERRORS.CSV_OPTIONS_REQUIRED);
  if (!c && d) return fail(MCQ_ERRORS.CSV_OPTION_GAP);

  const options = [a, b, c, d].filter(Boolean);
  if (options.some((option) => option.length > MCQ_LIMITS.OPTION_MAX_LENGTH)) {
    return fail(MCQ_ERRORS.CSV_OPTION_TOO_LONG);
  }
  if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
    return fail(MCQ_ERRORS.DUPLICATE_OPTIONS);
  }
  const correctIndexes = readCorrectLetters(correct, options.length);
  if (!correctIndexes) return fail(MCQ_ERRORS.CSV_CORRECT_OPTION);
  if (explanation.length > MCQ_LIMITS.EXPLANATION_MAX_LENGTH) {
    return fail(MCQ_ERRORS.CSV_EXPLANATION_TOO_LONG);
  }
  return {
    row: record.line,
    question,
    options,
    correctIndexes,
    explanation: explanation || null,
    normalizedQuestion: normalizeQuestion(question),
  };
};

const isRowError = (value: McqImportCandidate | McqImportRowError): value is McqImportRowError =>
  'message' in value;

/**
 * Reads the whole file. Rows repeated inside the file are dropped after the first; whether a
 * question is already in the bank is checked by the caller.
 */
export const readQuestionsCsv = (
  text: string,
): { questions: McqImportCandidate[]; repeated: number; errors: McqImportRowError[] } => {
  const { records, unclosedQuoteLine } = parseCsv(text);
  if (unclosedQuoteLine !== null) {
    return {
      questions: [],
      repeated: 0,
      errors: [{ row: unclosedQuoteLine, message: MCQ_ERRORS.CSV_UNCLOSED_QUOTE }],
    };
  }
  const [header, ...rows] = records;
  if (!header || !isHeaderValid(header.cells)) {
    return { questions: [], repeated: 0, errors: [{ row: 1, message: MCQ_ERRORS.CSV_HEADER }] };
  }
  if (!rows.length) {
    return { questions: [], repeated: 0, errors: [{ row: 2, message: MCQ_ERRORS.CSV_EMPTY }] };
  }
  if (rows.length > MCQ_LIMITS.IMPORT_MAX_ROWS) {
    return { questions: [], repeated: 0, errors: [{ row: 1, message: MCQ_ERRORS.CSV_TOO_MANY }] };
  }

  const results = rows.map(toCandidate);
  const errors = results.filter(isRowError);
  const seen = new Set<string>();
  const questions = results
    .filter((result): result is McqImportCandidate => !isRowError(result))
    .filter((candidate) => {
      if (seen.has(candidate.normalizedQuestion)) return false;
      seen.add(candidate.normalizedQuestion);
      return true;
    });
  const valid = results.length - errors.length;
  return { questions, repeated: valid - questions.length, errors };
};
