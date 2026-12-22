import { OFFER_LIMITS } from '../offers/constants/offer.constants';
import { RESIGNATION_LIMITS } from './constants/resignation.constants';
import { NoticePolicy } from './resignation.types';

const isWhole = (value: unknown, min: number, max: number): boolean =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

/** Checks a `notice_and_probation` value before it is saved. Returns the problems (empty = valid). */
export const validateNoticePolicy = (value: unknown): string[] => {
  const policy = (value ?? {}) as Partial<NoticePolicy>;
  const maxDays = RESIGNATION_LIMITS.MAX_NOTICE_DAYS;
  const maxMonths = OFFER_LIMITS.MAX_PROBATION_MONTHS;
  return [
    isWhole(policy.noticeDays, 0, maxDays)
      ? null
      : `noticeDays must be a whole number, 0–${maxDays}`,
    isWhole(policy.probationNoticeDays, 0, maxDays)
      ? null
      : `probationNoticeDays must be a whole number, 0–${maxDays}`,
    isWhole(policy.probationMonths, 1, maxMonths)
      ? null
      : `probationMonths must be a whole number, 1–${maxMonths}`,
  ].filter((problem): problem is string => problem !== null);
};
