/** Full-month figures of a salary structure under the rules in force (stored on the structure). */
export interface SalaryEstimate {
  grossSalary: number;
  employeePf: number;
  employeeEsic: number;
  totalDeductions: number;
  netSalary: number;
  /** Employer EPS + EPF */
  employerPf: number;
  employerEsic: number;
  /** Gross + employer PF + employer ESIC */
  ctc: number;
}
