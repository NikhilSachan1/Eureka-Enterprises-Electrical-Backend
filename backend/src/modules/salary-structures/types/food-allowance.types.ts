/** One employee's monthly food allowance (credited day by day to the expense wallet). */
export interface FoodAllowanceRow {
  userId: string;
  employeeId: string | null;
  employeeName: string;
  /** Own amount; null = the company amount */
  ownAmount: number | null;
  /** What is actually paid per month */
  monthlyAmount: number;
}

export interface FoodAllowanceList {
  companyAmount: number;
  records: FoodAllowanceRow[];
  total: number;
  page: number;
  limit: number;
}

export interface FoodAllowanceHistoryItem {
  id: string;
  amount: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  changedAt: string;
  changedBy: {
    name: string;
    employeeId: string | null;
  };
}
