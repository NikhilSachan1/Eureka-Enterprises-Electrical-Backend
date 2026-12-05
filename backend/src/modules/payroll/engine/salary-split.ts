import { PayrollRules, SalaryComponents } from '../types/payroll-engine.types';

export type SplitComponents = Pick<SalaryComponents, 'basic' | 'hra' | 'specialAllowance'>;

/**
 * Basic / HRA / Special for a gross under the rules' salary split slab (same as the salary form):
 * basic and HRA rounded to the rupee, special takes the rest so the three add up to the gross.
 */
export function splitGross(gross: number, rules: PayrollRules): SplitComponents {
  const slab = rules.salarySplit.slabs.find((s) => s.upTo === null || gross <= s.upTo);
  if (gross <= 0 || !slab) return { basic: 0, hra: 0, specialAllowance: 0 };

  const basic = Math.round((gross * slab.basicPercent) / 100);
  const hra = Math.round((gross * slab.hraPercent) / 100);
  return { basic, hra, specialAllowance: gross - basic - hra };
}
