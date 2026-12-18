import { LedgerBalancePeriod } from './invoice-ledger-balance.types';

/**
 * What one statement line is: a bill, its TDS, a payment / receipt, a GST transfer, or an advance
 * balance the vendor refunded (REFUND, a bank transfer received) or booked as loss (LOSS).
 */
export type LedgerStatementKind = 'BILL' | 'TDS' | 'PAYMENT' | 'GST' | 'REFUND' | 'LOSS';

/** One voucher of the account statement, with the balance after it (positive = still owed). */
export interface LedgerStatementEntry {
  date: string;
  kind: LedgerStatementKind;
  /** Invoice number for a bill / TDS, UTR for a payment. */
  ref: string | null;
  party: string | null;
  /** Adds to what is owed: a bill's gross value, an advance refund or write-off. */
  amountIn: number;
  /** Settles it: TDS, payments, GST transfers. */
  amountOut: number;
  balance: number;
  /** Narration details; the shape depends on `kind`. */
  info: Record<string, unknown>;
}

/** The account statement for the filters: opening, one page of vouchers, totals, closing. */
export interface LedgerStatement extends LedgerBalancePeriod {
  opening: number;
  totalIn: number;
  totalOut: number;
  closing: number;
  totalRecords: number;
  records: LedgerStatementEntry[];
}
