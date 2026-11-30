/** Full-month figures of a salary structure under the rules in force (stored on the structure). */
export interface SalaryEstimate {
  grossSalary: number;
  totalDeductions: number;
  netSalary: number;
  /** Gross + employer PF + employer ESIC */
  ctc: number;
}
