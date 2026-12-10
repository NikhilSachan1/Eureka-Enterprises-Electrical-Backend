import { MCQ_SINGLE_ANSWER_SHARE } from './constants/mcq.constants';
import { McqQuestionMix } from './mcq.types';

/** Sorted, without repeats: how option-index lists are stored and compared. */
export const toIndexSet = (indexes: number[]): number[] =>
  [...new Set(indexes)].sort((a, b) => a - b);

/** All or nothing: the chosen options must be exactly the correct ones. */
export const isExactMatch = (chosen: number[] | undefined, correct: number[]): boolean => {
  if (!chosen?.length || chosen.length !== correct.length) return false;
  const expected = new Set(correct);
  return chosen.every((index) => expected.has(index));
};

/**
 * About 75% single-answer and 25% multiple when the bank has both; all of one kind when it has
 * only that kind. When one kind runs short, the other fills the gap. The caller checks the
 * total is reachable at all.
 */
export const splitQuestionCount = (
  total: number,
  singleAvailable: number,
  multipleAvailable: number,
): McqQuestionMix => {
  const singleTarget =
    singleAvailable && multipleAvailable
      ? Math.round(total * MCQ_SINGLE_ANSWER_SHARE)
      : singleAvailable
      ? total
      : 0;
  const multiple = Math.min(total - Math.min(singleTarget, singleAvailable), multipleAvailable);
  const single = Math.min(total - multiple, singleAvailable);
  return { single, multiple };
};

/** Fisher–Yates, so multi-answer questions are spread through the test, not bunched at the end. */
export const shuffle = <T>(items: T[]): T[] => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};
