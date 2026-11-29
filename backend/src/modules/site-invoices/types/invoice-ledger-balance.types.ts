/** The period the opening / closing balance is for (YYYY-MM-DD; null = open-ended). */
export interface LedgerBalancePeriod {
  from: string | null;
  to: string | null;
}

/**
 * The party's account for the period: opening + billed − paid = closing. Positive = still owed
 * (payable to the vendor / receivable from the contractor); negative = paid in advance.
 */
export interface LedgerBalance extends LedgerBalancePeriod {
  opening: number;
  billed: number;
  paid: number;
  closing: number;
}
