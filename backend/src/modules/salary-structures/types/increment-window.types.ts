/** Earliest date an increment of an employee can start, and why. */
export interface IncrementWindow {
  /** YYYY-MM-DD: the later of the day after the current salary starts and afterPayroll. */
  earliestEffectiveFrom: string;
  /** YYYY-MM-DD the current salary starts. */
  currentFrom: string;
  /** YYYY-MM-DD: 1st of the month after the latest month with payroll (null without payroll). */
  afterPayroll: string | null;
  lastPayroll: { month: number; year: number; status: string } | null;
}
