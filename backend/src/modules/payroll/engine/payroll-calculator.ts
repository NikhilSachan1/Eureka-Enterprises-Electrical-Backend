import {
  AttendanceCounts,
  PayrollCalculation,
  PayrollCalculationInput,
  PayrollRules,
  SalaryComponents,
} from '../types/payroll-engine.types';
import { SALARY_COMPONENT_KEYS } from '../constants/payroll-rules.constants';

const rupees = (value: number): number => Math.round(value);
const paise = (value: number): number => Math.round(value * 100) / 100;

const sumComponents = (components: SalaryComponents): number =>
  SALARY_COMPONENT_KEYS.reduce((sum, key) => sum + Number(components[key] || 0), 0);

export const payDaysOf = (c: AttendanceCounts): number =>
  c.present + c.halfDay * 0.5 + c.paidLeave + c.holiday;

export const lopDaysOf = (c: AttendanceCounts): number =>
  c.absent + c.unpaidLeave + c.halfDay * 0.5;

const addCounts = (a: AttendanceCounts, b: AttendanceCounts): AttendanceCounts => ({
  present: a.present + b.present,
  halfDay: a.halfDay + b.halfDay,
  paidLeave: a.paidLeave + b.paidLeave,
  holiday: a.holiday + b.holiday,
  absent: a.absent + b.absent,
  unpaidLeave: a.unpaidLeave + b.unpaidLeave,
});

const ZERO_COUNTS: AttendanceCounts = {
  present: 0,
  halfDay: 0,
  paidLeave: 0,
  holiday: 0,
  absent: 0,
  unpaidLeave: 0,
};

export const professionalTaxFor = (gross: number, rules: PayrollRules): number => {
  if (!rules.professionalTax.enabled || gross <= 0) return 0;
  const slab = rules.professionalTax.slabs.find((s) => s.upTo === null || gross <= s.upTo);
  return slab?.amount ?? 0;
};

/**
 * One month's salary. Pure: everything it needs comes in, so it is unit-tested on its own.
 *
 *   earned component = monthly component × pay days ÷ days in month   (per salary segment)
 *   pay days         = present + half day × 0.5 + paid leave + holiday
 * Absent / unpaid days are simply not paid — there is no second "LOP deduction"; the LOP amount
 * is only reported. Statutory contributions follow the rules version in force:
 *   PF   = employee % × min(earned basic, wage ceiling), when the structure has PF
 *   EPS  = EPS % × min(PF wage, EPS ceiling); EPF = employer total − EPS
 *   ESIC = rate × earned gross (rounded up), when covered for the contribution period
 *   PT   = slab on earned gross
 *   TDS  = the structure's monthly amount, as entered
 */
export function calculatePayroll(input: PayrollCalculationInput): PayrollCalculation {
  const { daysInMonth, segments, rules } = input;

  const earned: SalaryComponents = {
    basic: 0,
    hra: 0,
    conveyanceAllowance: 0,
    medicalAllowance: 0,
    specialAllowance: 0,
  };
  let counts = { ...ZERO_COUNTS };
  let monthlyGross = 0;
  let fullShareGross = 0;
  let pfBasic = 0;

  for (const segment of segments) {
    const payDays = payDaysOf(segment.counts);
    const segmentDays = payDays + lopDaysOf(segment.counts);
    counts = addCounts(counts, segment.counts);
    monthlyGross = Math.max(monthlyGross, sumComponents(segment.components));
    fullShareGross += (sumComponents(segment.components) * segmentDays) / daysInMonth;

    for (const key of SALARY_COMPONENT_KEYS) {
      const value = (Number(segment.components[key] || 0) * payDays) / daysInMonth;
      earned[key] += value;
      if (key === 'basic' && segment.pfApplicable) pfBasic += value;
    }
  }

  for (const key of SALARY_COMPONENT_KEYS) earned[key] = rupees(earned[key]);
  const holidayBonus = rupees(input.holidayBonus);
  const componentGross = sumComponents(earned);
  const gross = componentGross + holidayBonus;

  // PF
  const pfWage = rules.pf.enabled
    ? rupees(rules.pf.wageCeiling > 0 ? Math.min(pfBasic, rules.pf.wageCeiling) : pfBasic)
    : 0;
  const employeePf = rupees((pfWage * rules.pf.employeeRate) / 100);
  const employerPfTotal = rupees(
    (pfWage * (rules.pf.employerEpsRate + rules.pf.employerEpfRate)) / 100,
  );
  const pfEps = Math.min(
    rupees((Math.min(pfWage, rules.pf.epsWageCeiling) * rules.pf.employerEpsRate) / 100),
    employerPfTotal,
  );
  const pfEpf = employerPfTotal - pfEps;

  // ESIC
  const esicWage = rules.esic.enabled && input.esicApplicable ? gross : 0;
  const esic = esicWage > 0 ? Math.ceil((esicWage * rules.esic.employeeRate) / 100) : 0;
  const employerEsic = esicWage > 0 ? Math.ceil((esicWage * rules.esic.employerRate) / 100) : 0;

  const professionalTax = professionalTaxFor(gross, rules);
  const tds = rupees(input.tds);
  const totalDeductions = employeePf + esic + professionalTax + tds;

  return {
    payDays: paise(payDaysOf(counts)),
    lopDays: paise(lopDaysOf(counts)),
    counts,
    monthlyGross: rupees(monthlyGross),
    lopAmount: Math.max(rupees(fullShareGross) - componentGross, 0),
    pfWage,
    esicWage,
    earnings: { ...earned, holidayBonus, gross },
    deductions: { employeePf, esic, professionalTax, tds, total: totalDeductions },
    employer: { pfEps, pfEpf, esic: employerEsic },
    netPayable: gross - totalDeductions,
  };
}
