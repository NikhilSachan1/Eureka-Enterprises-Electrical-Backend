import { UserEntity } from '../users/entities/user.entity';
import { ResignationEntity } from './entities/resignation.entity';
import { NoticeSource, PROBATION_EMPLOYEE_TYPE } from './constants/resignation.constants';
import { NoticePolicy, NoticeTerms, OfferNoticeRow } from './resignation.types';

const DAY_MS = 24 * 60 * 60 * 1000;

const toUtc = (day: string): Date => new Date(`${day.slice(0, 10)}T00:00:00Z`);
const toKey = (date: Date): string => date.toISOString().slice(0, 10);

/** "2026-12-20" + 30 → "2027-01-19". Calendar days, so no time zone is involved. */
export const addDays = (day: string, days: number): string =>
  toKey(new Date(toUtc(day).getTime() + days * DAY_MS));

/** The same day `months` later; 31 Jan + 1 month is the last day of February. */
export const addMonths = (day: string, months: number): string => {
  const date = toUtc(day);
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months + 1, 0));
  target.setUTCDate(Math.min(date.getUTCDate(), target.getUTCDate()));
  return toKey(target);
};

/** Notice days served: the days from the resignation to the last working day. */
export const servedDays = (submittedOn: string, lastDay: string): number =>
  Math.round((toUtc(lastDay).getTime() - toUtc(submittedOn).getTime()) / DAY_MS);

/** Notice days left unserved; never negative. */
export const shortNoticeDays = (submittedOn: string, lastDay: string, noticeDays: number): number =>
  Math.max(0, noticeDays - servedDays(submittedOn, lastDay));

/** A real calendar day: "2026-02-31" is not. */
export const isCalendarDay = (day: string): boolean => {
  const date = toUtc(day);
  return !Number.isNaN(date.getTime()) && toKey(date) === day.slice(0, 10);
};

/** The configured company notice, for an employee with no offer on record. */
export const defaultNoticeTerms = (
  policy: NoticePolicy,
  employeeType: string | null,
): NoticeTerms =>
  employeeType?.trim().toLowerCase() === PROBATION_EMPLOYEE_TYPE
    ? { days: policy.probationNoticeDays, source: NoticeSource.DEFAULT_PROBATION }
    : { days: policy.noticeDays, source: NoticeSource.DEFAULT };

/** The notice the employee agreed to in the offer; the shorter one while on probation. */
export const offerNoticeTerms = (offer: OfferNoticeRow, today: string): NoticeTerms => {
  const isOnProbation =
    offer.isProbation &&
    !!offer.probationMonths &&
    today < addMonths(offer.joiningDate, offer.probationMonths);
  return isOnProbation && offer.probationNoticeDays !== null
    ? { days: Number(offer.probationNoticeDays), source: NoticeSource.OFFER_PROBATION }
    : { days: Number(offer.noticePeriodDays), source: NoticeSource.OFFER };
};

type ExitFields = Pick<UserEntity, 'lastWorkingDate'>;

/** A day as the Date a date column expects (local midnight, so it is stored unchanged). */
const toColumnDate = (day: string): Date => {
  const [year, month, date] = day.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, date);
};

/** What an accepted resignation puts on the employee record. */
export const exitFieldsFor = (
  resignation: Pick<ResignationEntity, 'lastWorkingDate'>,
): ExitFields => ({ lastWorkingDate: toColumnDate(resignation.lastWorkingDate) });

export const clearedExitFields = (): ExitFields => ({ lastWorkingDate: null });
