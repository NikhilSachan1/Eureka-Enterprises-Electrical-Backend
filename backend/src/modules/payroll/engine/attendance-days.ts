import {
  PAYROLL_FINAL_ATTENDANCE,
  PAYROLL_DAY_PRIORITY,
} from '../constants/payroll-rules.constants';
import {
  AttendanceCounts,
  AttendanceDayRow,
  PayrollDayStatus,
  ResolvedAttendance,
} from '../types/payroll-engine.types';
import { datesBetween } from './payroll-dates';

const FINAL_STATUSES = new Set<string>(Object.values(PAYROLL_FINAL_ATTENDANCE));
const SETTLED_APPROVAL = new Set(['approved', 'not_applicable']);

/**
 * One status per calendar day. A day can have several active rows (more than one check-in
 * session); the best one counts (present over half day over leave …). A day is unsettled while
 * any of its rows is still open (checked in, waiting for approval, …) — payroll waits for it.
 */
export function resolveAttendanceDays(
  rows: AttendanceDayRow[],
  from: string,
  to: string,
): ResolvedAttendance {
  const byDate = new Map<string, AttendanceDayRow[]>();
  for (const row of rows) {
    if (row.date < from || row.date > to) continue;
    const list = byDate.get(row.date) ?? [];
    list.push(row);
    byDate.set(row.date, list);
  }

  const days = new Map<string, PayrollDayStatus>();
  const missingDates: string[] = [];
  const pendingDates: string[] = [];

  for (const date of datesBetween(from, to)) {
    const dayRows = byDate.get(date);
    if (!dayRows?.length) {
      missingDates.push(date);
      continue;
    }
    const open = dayRows.some(
      (r) => !FINAL_STATUSES.has(r.status) || !SETTLED_APPROVAL.has(r.approvalStatus),
    );
    if (open) {
      pendingDates.push(date);
      continue;
    }
    const best = dayRows
      .map((r) => r.status as PayrollDayStatus)
      .sort((a, b) => PAYROLL_DAY_PRIORITY.indexOf(a) - PAYROLL_DAY_PRIORITY.indexOf(b))[0];
    days.set(date, best);
  }

  return { days, missingDates, pendingDates };
}

/** Counts of a resolved stretch of days (used per salary-structure segment). */
export function countDays(
  days: Map<string, PayrollDayStatus>,
  from: string,
  to: string,
): AttendanceCounts {
  const counts: AttendanceCounts = {
    present: 0,
    halfDay: 0,
    paidLeave: 0,
    holiday: 0,
    absent: 0,
    unpaidLeave: 0,
  };
  for (const date of datesBetween(from, to)) {
    switch (days.get(date)) {
      case PAYROLL_FINAL_ATTENDANCE.PRESENT:
        counts.present++;
        break;
      case PAYROLL_FINAL_ATTENDANCE.HALF_DAY:
        counts.halfDay++;
        break;
      case PAYROLL_FINAL_ATTENDANCE.LEAVE:
        counts.paidLeave++;
        break;
      case PAYROLL_FINAL_ATTENDANCE.HOLIDAY:
        counts.holiday++;
        break;
      case PAYROLL_FINAL_ATTENDANCE.LEAVE_WITHOUT_PAY:
        counts.unpaidLeave++;
        break;
      case PAYROLL_FINAL_ATTENDANCE.ABSENT:
        counts.absent++;
        break;
    }
  }
  return counts;
}

/** Holidays on which the employee worked (present or half day). */
export function holidaysWorkedOn(
  days: Map<string, PayrollDayStatus>,
  holidayDates: string[],
): number {
  return holidayDates.filter((date) => {
    const status = days.get(date);
    return (
      status === PAYROLL_FINAL_ATTENDANCE.PRESENT || status === PAYROLL_FINAL_ATTENDANCE.HALF_DAY
    );
  }).length;
}
