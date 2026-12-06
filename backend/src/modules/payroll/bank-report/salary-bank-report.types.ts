/** One employee to be credited. */
export interface SalaryBankReportRow {
  id: string;
  status: string;
  netPayable: number;
  employeeId: string | null;
  name: string;
  bankHolderName: string | null;
  bankName: string | null;
  accountNumber: string | null;
  ifscCode: string | null;
}

/** Company account the salaries are debited from. */
export interface SalaryDebitAccount {
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string | null;
}

/** Everything the salary bank report is printed from. */
export interface SalaryBankReportData {
  company: { name: string; address: string; email: string; phone: string };
  monthName: string;
  year: number;
  generatedOn: string;
  debitAccount: SalaryDebitAccount | null;
  rows: SalaryBankReportRow[];
  total: number;
  totalInWords: string;
  missingBankDetails: number;
  draftsLeftOut: number;
}
