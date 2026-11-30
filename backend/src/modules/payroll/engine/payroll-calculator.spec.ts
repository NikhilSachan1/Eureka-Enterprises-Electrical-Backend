import { calculatePayroll } from './payroll-calculator';
import { DEFAULT_PAYROLL_RULES } from '../constants/payroll-rules.constants';
import {
  AttendanceCounts,
  PayrollRules,
  PayrollSegment,
  SalaryComponents,
} from '../types/payroll-engine.types';

const counts = (c: Partial<AttendanceCounts>): AttendanceCounts => ({
  present: 0,
  halfDay: 0,
  paidLeave: 0,
  holiday: 0,
  absent: 0,
  unpaidLeave: 0,
  ...c,
});

const components = (c: Partial<SalaryComponents>): SalaryComponents => ({
  basic: 0,
  hra: 0,
  conveyanceAllowance: 0,
  medicalAllowance: 0,
  specialAllowance: 0,
  ...c,
});

const segment = (
  c: Partial<SalaryComponents>,
  attendance: Partial<AttendanceCounts>,
  pfApplicable = true,
): PayrollSegment => ({
  salaryStructureId: 's1',
  from: '2026-10-01',
  to: '2026-10-31',
  components: components(c),
  pfApplicable,
  counts: counts(attendance),
});

const run = (
  segments: PayrollSegment[],
  options: { esic?: boolean; tds?: number; holidayBonus?: number; rules?: PayrollRules } = {},
) =>
  calculatePayroll({
    daysInMonth: 31,
    segments,
    rules: options.rules ?? DEFAULT_PAYROLL_RULES,
    esicApplicable: options.esic ?? false,
    tds: options.tds ?? 0,
    holidayBonus: options.holidayBonus ?? 0,
  });

describe('calculatePayroll', () => {
  it('pays the full salary for a full month', () => {
    const result = run([
      segment({ basic: 19000, hra: 9500, specialAllowance: 9500 }, { present: 31 }),
    ]);
    expect(result.payDays).toBe(31);
    expect(result.earnings.gross).toBe(38000);
    expect(result.lopAmount).toBe(0);
  });

  it('cuts absent days once only (no second LOP deduction)', () => {
    // Shashi Kant, Oct 2026: 16 present, 4 leave, 11 absent.
    const result = run([
      segment(
        { basic: 19000, hra: 9500, specialAllowance: 9500 },
        { present: 16, paidLeave: 4, absent: 11 },
      ),
    ]);
    expect(result.payDays).toBe(20);
    expect(result.lopDays).toBe(11);
    expect(result.earnings.gross).toBe(24516); // 38000 × 20 / 31
    expect(result.deductions.employeePf).toBe(1471); // 12% × 12258 earned basic
    expect(result.netPayable).toBe(24516 - 1471);
    expect(result.lopAmount).toBe(38000 - 24516);
  });

  it('counts a half day as half paid and half LOP', () => {
    const result = run([segment({ basic: 31000 }, { present: 30, halfDay: 1 })]);
    expect(result.payDays).toBe(30.5);
    expect(result.lopDays).toBe(0.5);
    expect(result.earnings.basic).toBe(30500);
  });

  it('pays holidays as paid days', () => {
    const result = run([segment({ basic: 31000 }, { present: 30, holiday: 1 })]);
    expect(result.earnings.basic).toBe(31000);
  });

  it('caps PF wages at ₹15,000 and splits the employer share', () => {
    const result = run([segment({ basic: 23500, hra: 23500 }, { present: 31 })]);
    expect(result.pfWage).toBe(15000);
    expect(result.deductions.employeePf).toBe(1800);
    expect(result.employer.pfEps).toBe(1250);
    expect(result.employer.pfEpf).toBe(550);
  });

  it('takes PF on the actual basic when it is below the ceiling', () => {
    const result = run([segment({ basic: 11900, hra: 5100 }, { present: 31 })]);
    expect(result.deductions.employeePf).toBe(1428);
  });

  it('takes no PF when the structure has none', () => {
    const result = run([segment({ basic: 18620, hra: 7980 }, { present: 31 })], {});
    const withoutPf = run([segment({ basic: 18620, hra: 7980 }, { present: 31 }, false)]);
    expect(result.deductions.employeePf).toBe(1800);
    expect(withoutPf.deductions.employeePf).toBe(0);
    expect(withoutPf.employer.pfEps + withoutPf.employer.pfEpf).toBe(0);
  });

  it('takes ESIC on earned gross only when covered, rounded up', () => {
    const covered = run([segment({ basic: 11900, hra: 5100 }, { present: 31 })], { esic: true });
    expect(covered.deductions.esic).toBe(128); // ceil(0.75% × 17000)
    expect(covered.employer.esic).toBe(553); // ceil(3.25% × 17000)
    const notCovered = run([segment({ basic: 11900, hra: 5100 }, { present: 31 })], {
      esic: false,
    });
    expect(notCovered.deductions.esic).toBe(0);
  });

  it('splits the month at a mid-month increment', () => {
    const result = run([
      { ...segment({ basic: 31000 }, { present: 15 }), from: '2026-10-01', to: '2026-10-15' },
      { ...segment({ basic: 62000 }, { present: 16 }), from: '2026-10-16', to: '2026-10-31' },
    ]);
    expect(result.earnings.basic).toBe(15000 + 32000);
    expect(result.payDays).toBe(31);
  });

  it('pays a mid-month joiner only for the days employed', () => {
    // Joined 22 Oct: attendance exists for 10 days only.
    const result = run([segment({ basic: 31000 }, { present: 10 })]);
    expect(result.earnings.basic).toBe(10000);
    expect(result.lopAmount).toBe(0);
  });

  it('adds the holiday bonus to gross and keeps TDS as entered', () => {
    const result = run([segment({ basic: 31000 }, { present: 31 })], {
      holidayBonus: 1000,
      tds: 500,
    });
    expect(result.earnings.gross).toBe(32000);
    expect(result.deductions.tds).toBe(500);
    expect(result.netPayable).toBe(32000 - result.deductions.employeePf - 500);
  });

  it('takes professional tax from the slab when enabled', () => {
    const rules: PayrollRules = {
      ...DEFAULT_PAYROLL_RULES,
      professionalTax: {
        enabled: true,
        slabs: [
          { upTo: 15000, amount: 0 },
          { upTo: 25000, amount: 150 },
          { upTo: null, amount: 200 },
        ],
      },
    };
    expect(
      run([segment({ basic: 12000 }, { present: 31 })], { rules }).deductions.professionalTax,
    ).toBe(0);
    expect(
      run([segment({ basic: 20000 }, { present: 31 })], { rules }).deductions.professionalTax,
    ).toBe(150);
    expect(
      run([segment({ basic: 40000 }, { present: 31 })], { rules }).deductions.professionalTax,
    ).toBe(200);
  });

  it('uses the rules it is given (an older version for an older month)', () => {
    const older: PayrollRules = {
      ...DEFAULT_PAYROLL_RULES,
      pf: { ...DEFAULT_PAYROLL_RULES.pf, wageCeiling: 6500, epsWageCeiling: 6500 },
    };
    expect(
      run([segment({ basic: 20000 }, { present: 31 })], { rules: older }).deductions.employeePf,
    ).toBe(780);
  });
});
