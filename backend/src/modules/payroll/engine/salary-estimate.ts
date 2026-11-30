import { calculatePayroll } from './payroll-calculator';
import { PayrollRules, SalaryComponents } from '../types/payroll-engine.types';
import { SalaryEstimate } from '../types/salary-estimate.types';

const FULL_MONTH_DAYS = 30;

/**
 * Full-month view of a salary structure under a rules version (what the salary screen shows):
 * same calculator as payroll, a whole month present. ESIC is assumed when the gross is within
 * the threshold; the real month uses the contribution-period rule.
 */
export function estimateMonthlySalary(
  components: SalaryComponents,
  pfApplicable: boolean,
  tds: number,
  rules: PayrollRules | null,
): SalaryEstimate {
  const gross = Object.values(components).reduce((sum, v) => sum + Number(v || 0), 0);
  if (!rules) {
    const deductions = Math.round(Number(tds || 0));
    return {
      grossSalary: gross,
      employeePf: 0,
      employeeEsic: 0,
      totalDeductions: deductions,
      netSalary: gross - deductions,
      employerPf: 0,
      employerEsic: 0,
      ctc: gross,
    };
  }

  const result = calculatePayroll({
    daysInMonth: FULL_MONTH_DAYS,
    segments: [
      {
        salaryStructureId: '',
        from: '',
        to: '',
        components,
        pfApplicable,
        counts: {
          present: FULL_MONTH_DAYS,
          halfDay: 0,
          paidLeave: 0,
          holiday: 0,
          absent: 0,
          unpaidLeave: 0,
        },
      },
    ],
    rules,
    esicApplicable: gross > 0 && gross <= rules.esic.grossThreshold,
    tds: Number(tds || 0),
    holidayBonus: 0,
  });

  const employerPf = result.employer.pfEps + result.employer.pfEpf;
  return {
    grossSalary: result.earnings.gross,
    employeePf: result.deductions.employeePf,
    employeeEsic: result.deductions.esic,
    totalDeductions: result.deductions.total,
    netSalary: result.netPayable,
    employerPf,
    employerEsic: result.employer.esic,
    ctc: result.earnings.gross + employerPf + result.employer.esic,
  };
}
