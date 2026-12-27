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
  /**
   * Net billing in the period: basic + GST (held or not) − TDS. TDS runs through the TDS Bank
   * Account (26AS / 26Q), never the party's bank, so it is no settlement of its own.
   */
  billed: number;
  billedBasic: number;
  billedGst: number;
  billedTds: number;
  /**
   * Settled in the period: bank transfers − advance refunds / write-offs (they give back what an
   * advance transfer had settled ahead).
   */
  paid: number;
  paidTransfers: number;
  /** Approved advance refunds and write-offs in the period. */
  recovered: number;
  closing: number;
  /**
   * Advances paid by the period end and not yet adjusted against an invoice: in the closing, on
   * no invoice row. Bridges the invoice-wise outstanding to the closing.
   */
  advanceUnadjusted: number;
}
