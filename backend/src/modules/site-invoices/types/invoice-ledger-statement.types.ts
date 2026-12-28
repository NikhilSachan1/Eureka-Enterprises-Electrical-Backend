import { PartyType } from 'src/modules/common/financials/financial.constants';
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

/** Everything the account statement export prints: every entry of the period, oldest first. */
export interface LedgerStatementDocumentData {
  partyType: PartyType;
  statement: LedgerStatement;
  generatedAt: Date;
}

/** One statement entry as the export draws it (debit / credit already on the party's side). */
export interface LedgerStatementDocumentRow {
  date: string;
  financialYear: string;
  quarter: string;
  party: string;
  particulars: string;
  /** Lines under the particulars: a bill's basic + GST = gross, a TDS journal's rate. */
  figures: { sign: string; label: string; amount: number }[];
  /** Which bills / advances a payment, TDS journal or GST transfer went against. */
  allocations: { label: string; amount: number; po: string | null }[];
  notes: string[];
  workspaces: { companyName: string; projectName: string; location: string }[];
  poNumber: string | null;
  voucherType: string;
  voucherTone: 'bill' | 'tds' | 'payment' | 'gst';
  voucherNo: string;
  debit: number;
  credit: number;
  /** Signed balance after the entry: positive = still owed. */
  balance: number;
  /** Signed balance before the entry. */
  balanceBefore: number;
}
