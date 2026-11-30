import { PayrollRules } from '../types/payroll-engine.types';

const isNum = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/**
 * Checks a payroll_rules value before it is saved. Returns the problems (empty = valid), so a
 * typo in the Configurations screen can never reach a payslip.
 */
export function validatePayrollRules(value: unknown): string[] {
  const errors: string[] = [];
  const rules = value as PayrollRules;
  if (!rules || typeof rules !== 'object') return ['Payroll rules must be an object'];

  const { pf, esic, professionalTax } = rules;
  if (!pf || typeof pf.enabled !== 'boolean') errors.push('pf.enabled must be true/false');
  else {
    if (!isNum(pf.employeeRate, 0, 100)) errors.push('pf.employeeRate must be 0–100');
    if (!isNum(pf.employerEpsRate, 0, 100)) errors.push('pf.employerEpsRate must be 0–100');
    if (!isNum(pf.employerEpfRate, 0, 100)) errors.push('pf.employerEpfRate must be 0–100');
    if (!isNum(pf.wageCeiling)) errors.push('pf.wageCeiling must be 0 or more (0 = no cap)');
    if (!isNum(pf.epsWageCeiling)) errors.push('pf.epsWageCeiling must be 0 or more');
  }

  if (!esic || typeof esic.enabled !== 'boolean') errors.push('esic.enabled must be true/false');
  else {
    if (!isNum(esic.employeeRate, 0, 100)) errors.push('esic.employeeRate must be 0–100');
    if (!isNum(esic.employerRate, 0, 100)) errors.push('esic.employerRate must be 0–100');
    if (!isNum(esic.grossThreshold)) errors.push('esic.grossThreshold must be 0 or more');
  }

  if (!professionalTax || typeof professionalTax.enabled !== 'boolean') {
    errors.push('professionalTax.enabled must be true/false');
  } else if (!Array.isArray(professionalTax.slabs)) {
    errors.push('professionalTax.slabs must be a list');
  } else {
    let previous = -1;
    professionalTax.slabs.forEach((slab, i) => {
      const last = i === professionalTax.slabs.length - 1;
      if (!isNum(slab?.amount)) errors.push(`professionalTax.slabs[${i}].amount must be 0 or more`);
      if (slab?.upTo === null) {
        if (!last) errors.push('Only the last professional tax slab can be open-ended (upTo null)');
      } else if (!isNum(slab?.upTo) || slab.upTo <= previous) {
        errors.push(`professionalTax.slabs[${i}].upTo must be above the previous slab`);
      } else {
        previous = slab.upTo;
      }
    });
    if (professionalTax.enabled && professionalTax.slabs.length === 0) {
      errors.push('Professional tax is enabled but has no slabs');
    }
  }

  return errors;
}
