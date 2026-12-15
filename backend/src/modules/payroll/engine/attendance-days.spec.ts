import { countDays, holidaysWorkedOn, resolveAttendanceDays } from './attendance-days';
import { datesBetween, esicPeriodStart, monthEnd } from './payroll-dates';
import { validatePayrollRules } from './payroll-rules.validator';
import { estimateMonthlySalary } from './salary-estimate';
import { monthsSpanned } from '../payroll-lock';
import {
  DEFAULT_PAYROLL_RULES,
  ESIC_PERIOD_START_MONTHS,
} from '../constants/payroll-rules.constants';

const row = (date: string, status: string, approvalStatus = 'approved') => ({
  date,
  status,
  approvalStatus,
});

describe('resolveAttendanceDays', () => {
  it('takes the best status when a day has two sessions', () => {
    const { days } = resolveAttendanceDays(
      [row('2026-11-05', 'absent'), row('2026-11-05', 'present')],
      '2026-11-05',
      '2026-11-05',
    );
    expect(days.get('2026-11-05')).toBe('present');
  });

  it('lists days with no attendance and days still open', () => {
    const result = resolveAttendanceDays(
      [
        row('2026-11-01', 'present'),
        row('2026-11-02', 'checkedOut'),
        row('2026-11-03', 'absent', 'pending'),
      ],
      '2026-11-01',
      '2026-11-04',
    );
    expect(result.pendingDates).toEqual(['2026-11-02', '2026-11-03']);
    expect(result.missingDates).toEqual(['2026-11-04']);
    expect(result.days.size).toBe(1);
  });

  it('counts a stretch and the holidays worked', () => {
    const { days } = resolveAttendanceDays(
      [
        row('2026-10-01', 'present'),
        row('2026-10-02', 'halfDay'),
        row('2026-10-03', 'leave'),
        row('2026-10-04', 'holiday'),
        row('2026-10-05', 'leaveWithoutPay'),
        row('2026-10-06', 'absent'),
        row('2026-10-07', 'present', 'not_applicable'),
      ],
      '2026-10-01',
      '2026-10-07',
    );
    expect(countDays(days, '2026-10-01', '2026-10-07')).toEqual({
      present: 2,
      halfDay: 1,
      paidLeave: 1,
      holiday: 1,
      absent: 1,
      unpaidLeave: 1,
    });
    expect(holidaysWorkedOn(days, ['2026-10-01', '2026-10-04'])).toBe(1);
  });
});

describe('payroll dates', () => {
  it('walks calendar days across a month end', () => {
    expect(datesBetween('2026-02-27', '2026-03-02')).toEqual([
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
    expect(monthEnd(2, 2028)).toBe('2028-02-29');
  });

  it('finds the ESIC contribution period start', () => {
    expect(esicPeriodStart(11, 2026, ESIC_PERIOD_START_MONTHS)).toBe('2026-10-01');
    expect(esicPeriodStart(2, 2027, ESIC_PERIOD_START_MONTHS)).toBe('2026-10-01');
    expect(esicPeriodStart(4, 2026, ESIC_PERIOD_START_MONTHS)).toBe('2026-04-01');
  });

  it('lists every month a leave spans', () => {
    expect(monthsSpanned('2026-12-30', '2027-01-02')).toEqual(['2026-12-01', '2027-01-01']);
  });
});

describe('validatePayrollRules', () => {
  it('accepts the default rules', () => {
    expect(validatePayrollRules(DEFAULT_PAYROLL_RULES)).toEqual([]);
  });

  it('rejects a salary split that does not add up to 100%', () => {
    const broken = {
      ...DEFAULT_PAYROLL_RULES,
      salarySplit: {
        slabs: [{ upTo: null, basicPercent: 60, hraPercent: 20, specialAllowancePercent: 10 }],
      },
    };
    expect(validatePayrollRules(broken)).toEqual([
      'salarySplit.slabs[0]: basic + HRA + special must add up to 100%',
    ]);
  });

  it('rejects broken rules', () => {
    const broken = {
      ...DEFAULT_PAYROLL_RULES,
      pf: { ...DEFAULT_PAYROLL_RULES.pf, employeeRate: 120 },
      esic: { ...DEFAULT_PAYROLL_RULES.esic, employerRate: -1 },
    };
    expect(validatePayrollRules(broken).length).toBeGreaterThanOrEqual(2);
    expect(validatePayrollRules(null)).toHaveLength(1);
  });
});

describe('estimateMonthlySalary', () => {
  const components = {
    basic: 11900,
    hra: 5100,
    conveyanceAllowance: 0,
    medicalAllowance: 0,
    specialAllowance: 0,
  };

  it('shows the full-month deductions and CTC under the rules', () => {
    expect(estimateMonthlySalary(components, true, DEFAULT_PAYROLL_RULES)).toEqual({
      grossSalary: 17000,
      employeePf: 1428,
      employeeEsic: 90, // ceil(0.75% × 11900 basic)
      totalDeductions: 1428 + 90,
      netSalary: 17000 - 1518,
      employerPf: 1428,
      employerEsic: 387, // ceil(3.25% × 11900 basic)
      ctc: 17000 + 1428 + 387,
    });
  });

  it('covers ESIC by basic, even when gross is above the limit', () => {
    const result = estimateMonthlySalary(
      { ...components, basic: 15000, hra: 10000 },
      true,
      DEFAULT_PAYROLL_RULES,
    );
    expect(result.grossSalary).toBe(25000);
    expect(result.employeeEsic).toBe(113); // ceil(0.75% × 15000)
    const aboveLimit = estimateMonthlySalary(
      { ...components, basic: 22000 },
      true,
      DEFAULT_PAYROLL_RULES,
    );
    expect(aboveLimit.employeeEsic).toBe(0);
  });

  it('deducts nothing when no rules are in force', () => {
    expect(estimateMonthlySalary(components, true, null).totalDeductions).toBe(0);
  });
});
