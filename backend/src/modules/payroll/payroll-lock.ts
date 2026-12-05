import { BadRequestException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { PAYROLL_ERRORS } from './constants/payroll.constants';
import { buildPayrollLockQuery } from './queries/payroll.queries';
import { dateKeyOf } from './engine/payroll-dates';

/**
 * Attendance and leave of a month are frozen once the employee's payroll for it exists (any
 * status but cancelled): the payslip was worked out from them. Cancel the payroll to change them.
 *
 * A plain function on the connection rather than a service, so attendance and leave can call it
 * without importing the payroll module.
 */
export async function assertPayrollMonthsOpen(
  db: DataSource | EntityManager,
  userId: string,
  dates: (Date | string | null | undefined)[],
): Promise<void> {
  const months = new Map<string, { month: number; year: number }>();
  for (const value of dates) {
    const key = dateKeyOf(value ?? null);
    if (!key) continue;
    const [year, month] = key.split('-').map(Number);
    months.set(`${year}-${month}`, { month, year });
  }
  if (!months.size) return;

  const { query, params } = buildPayrollLockQuery(userId, [...months.values()]);
  const [locked] = await db.query(query, params);
  if (locked) {
    throw new BadRequestException(
      PAYROLL_ERRORS.MONTH_LOCKED.replace('{month}', String(locked.month))
        .replace('{year}', String(locked.year))
        .replace('{status}', String(locked.status).toLowerCase()),
    );
  }
}

/** Every calendar month between two dates (a leave can span months). */
export function monthsSpanned(from: Date | string, to: Date | string): string[] {
  const start = dateKeyOf(from);
  const end = dateKeyOf(to) ?? start;
  if (!start || !end) return [];
  const result: string[] = [];
  let [y, m] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    result.push(`${y}-${String(m).padStart(2, '0')}-01`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return result;
}
