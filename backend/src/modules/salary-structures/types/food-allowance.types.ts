/** One employee's monthly food allowance (credited day by day to the expense wallet). */
export interface FoodAllowanceRow {
  userId: string;
  employeeId: string | null;
  employeeName: string;
  designation: string | null;
  /** Own amount; null = the company amount */
  ownAmount: number | null;
  /** What is actually paid per month */
  monthlyAmount: number;
}

export interface FoodAllowanceList {
  companyAmount: number;
  records: FoodAllowanceRow[];
}

export interface FoodAllowanceHistoryItem {
  id: string;
  amount: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  changedAt: string;
  remarks: string | null;
  changedBy: {
    name: string;
    employeeId: string | null;
  };
}
