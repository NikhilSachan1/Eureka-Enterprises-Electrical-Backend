/** Calendar-date helpers on 'YYYY-MM-DD' strings (no time zones involved). */

const pad = (n: number) => String(n).padStart(2, '0');

export const toDateKey = (year: number, month: number, day: number): string =>
  `${year}-${pad(month)}-${pad(day)}`;

export const daysInMonth = (month: number, year: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

export const monthStart = (month: number, year: number): string => toDateKey(year, month, 1);

export const monthEnd = (month: number, year: number): string =>
  toDateKey(year, month, daysInMonth(month, year));

export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const datesBetween = (from: string, to: string): string[] => {
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  return dates;
};

export const maxDate = (a: string, b: string): string => (a > b ? a : b);
export const minDate = (a: string, b: string): string => (a < b ? a : b);

/** Date column value (Date or string) as 'YYYY-MM-DD'; dates are stored as calendar dates. */
export const dateKeyOf = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  return toDateKey(value.getFullYear(), value.getMonth() + 1, value.getDate());
};

/** Start of the ESIC contribution period (1 Apr / 1 Oct) the month falls in. */
export const esicPeriodStart = (month: number, year: number, startMonths: readonly number[]) => {
  const sorted = [...startMonths].sort((a, b) => b - a);
  const start = sorted.find((m) => m <= month);
  return start ? monthStart(start, year) : monthStart(sorted[0], year - 1);
};
