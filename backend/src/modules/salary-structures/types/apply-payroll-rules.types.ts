export interface PayrollRulesSkippedEmployee {
  employeeName: string;
  employeeId: string | null;
  reason: string;
}

export interface PayrollRulesApplyResult {
  /** Structures revised (a new structure, or the not-yet-started one updated) */
  revised: number;
  /** Already matching the rules */
  unchanged: number;
  skipped: PayrollRulesSkippedEmployee[];
}

export interface FoodAllowanceResetResult {
  reset: number;
}
