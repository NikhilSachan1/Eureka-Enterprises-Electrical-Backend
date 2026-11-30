import { PayrollRules } from './payroll-engine.types';

export type PayrollRulesVersionStatus = 'CURRENT' | 'UPCOMING' | 'PAST';

/** A payroll rules version in the version picker (no rule values). */
export interface PayrollRulesVersionSummary {
  id: string;
  effectiveFrom: string | null;
  /** Day before the next version starts (null = open-ended) */
  effectiveTo: string | null;
  status: PayrollRulesVersionStatus;
  /** Generated (not cancelled) payrolls worked out with this version */
  payrollCount: number;
  /** Upcoming and not used by any payroll */
  editable: boolean;
  createdByName: string | null;
  createdAt: string;
}

/** A version with its rules, and the rules of the version before it (to show what changed). */
export interface PayrollRulesVersionDetail extends PayrollRulesVersionSummary {
  rules: PayrollRules;
  previousRules: PayrollRules | null;
}

export interface PayrollRulesVersionsPage {
  records: PayrollRulesVersionSummary[];
  total: number;
  page: number;
  limit: number;
}

export interface PayrollRulesVersionSummaryRow {
  id: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  status: PayrollRulesVersionStatus;
  payrollCount: number;
  createdByName: string | null;
  createdAt: string;
  total?: number;
}

export interface PayrollRulesVersionDetailRow extends PayrollRulesVersionSummaryRow {
  rules: PayrollRules;
  previousRules: PayrollRules | null;
}
