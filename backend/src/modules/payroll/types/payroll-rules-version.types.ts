import { PayrollRules } from './payroll-engine.types';

export type PayrollRulesVersionStatus = 'CURRENT' | 'UPCOMING' | 'PAST';

/** One payroll rules version as listed on the Payroll Rules page. */
export interface PayrollRulesVersionItem {
  id: string;
  effectiveFrom: string | null;
  /** Day before the next version starts (null = open-ended) */
  effectiveTo: string | null;
  status: PayrollRulesVersionStatus;
  rules: PayrollRules;
  /** Generated (not cancelled) payrolls worked out with this version */
  payrollCount: number;
  /** Upcoming and not used by any payroll */
  editable: boolean;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PayrollRulesVersionRow {
  id: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  rules: PayrollRules;
  createdAt: string;
  updatedAt: string;
  createdByName: string;
  payrollCount: number;
}
