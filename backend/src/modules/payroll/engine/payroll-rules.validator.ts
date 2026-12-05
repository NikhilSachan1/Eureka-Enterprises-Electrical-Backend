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

  const { pf, esic, salarySplit } = rules;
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

  const slabs = salarySplit?.slabs;
  if (!Array.isArray(slabs) || slabs.length === 0) {
    errors.push('salarySplit.slabs must list at least one slab');
  } else {
    let previous = -1;
    slabs.forEach((slab, i) => {
      const at = `salarySplit.slabs[${i}]`;
      const last = i === slabs.length - 1;
      if (slab?.upTo === null) {
        if (!last) errors.push(`${at}: only the last slab can be open-ended (upTo null)`);
      } else if (!isNum(slab?.upTo) || slab.upTo <= previous) {
        errors.push(
          `Salary split slab ${i + 1}: "up to" (${String(
            slab?.upTo,
          )}) must be more than the previous slab's (${previous < 0 ? 0 : previous})`,
        );
      } else {
        previous = slab.upTo;
        if (last) errors.push(`${at}: the last slab must be open-ended (upTo null)`);
      }
      const parts = [slab?.basicPercent, slab?.hraPercent, slab?.specialAllowancePercent];
      if (!parts.every((p) => isNum(p, 0, 100))) {
        errors.push(`${at}: basic / HRA / special percentages must be 0–100`);
      } else if (Math.abs(parts.reduce((sum, p) => sum + p, 0) - 100) > 0.001) {
        errors.push(`${at}: basic + HRA + special must add up to 100%`);
      }
    });
  }

  return errors;
}
