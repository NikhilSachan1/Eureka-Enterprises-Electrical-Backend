import { DEFAULT_PAYROLL_RULES } from '../constants/payroll-rules.constants';
import { splitGross } from './salary-split';

describe('splitGross', () => {
  it('uses the slab the gross falls in', () => {
    expect(splitGross(25000, DEFAULT_PAYROLL_RULES)).toEqual({
      basic: 17500,
      hra: 3750,
      specialAllowance: 3750,
    });
    expect(splitGross(40000, DEFAULT_PAYROLL_RULES)).toEqual({
      basic: 20000,
      hra: 10000,
      specialAllowance: 10000,
    });
  });

  it('gives the rounding remainder to special so the parts add up to the gross', () => {
    const { basic, hra, specialAllowance } = splitGross(19003, DEFAULT_PAYROLL_RULES);
    expect(basic + hra + specialAllowance).toBe(19003);
  });

  it('returns zeros for no gross', () => {
    expect(splitGross(0, DEFAULT_PAYROLL_RULES)).toEqual({ basic: 0, hra: 0, specialAllowance: 0 });
  });
});
