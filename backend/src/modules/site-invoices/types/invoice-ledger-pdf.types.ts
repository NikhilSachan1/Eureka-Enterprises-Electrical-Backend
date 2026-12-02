import { PartyType } from 'src/modules/common/financials/financial.constants';
import { LedgerBalance } from './invoice-ledger-balance.types';

/** One invoice row as the ledger page query returns it, amounts already numbers. */
export interface LedgerPdfRow {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  financialYear: string | null;
  quarter: string | null;
  isGstHold: boolean;
  gstPercentage: number | null;
  tdsPercentage: number | null;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  gstAmount: number;
  grossAmount: number;
  tdsAmount: number;
  advanceAdjusted: number;
  /** Paid / received outside the chosen period, up to its end; 0 without a period filter. */
  paidEarlier: number;
  paidAmount: number;
  outstandingAmount: number;
  paymentStatus: string;
  /** Listed only because it was paid / received in the period; its invoice date is outside it. */
  isOutsidePeriod: boolean;
  /** Where that invoice date falls: BEFORE / AFTER the period, BETWEEN chosen quarters, UNDATED. */
  outsidePeriodSide: string | null;
  poNumber: string | null;
  siteName: string;
  siteCity: string | null;
  siteState: string | null;
  companyName: string | null;
  partyName: string | null;
  payments: { date: string; amount: number }[];
}

/** A built export, sent straight back to the browser. */
export interface LedgerDocumentFile {
  buffer: Buffer;
  fileName: string;
  contentType: string;
}

/** Optional amount columns in the PDF table; one left out when it would be all zero. */
export interface LedgerPdfColumns {
  advance: boolean;
  cgstSgst: boolean;
  igst: boolean;
}

/** Everything the ledger PDF prints. */
export interface LedgerPdfData {
  partyType: PartyType;
  rows: LedgerPdfRow[];
  totals: Record<string, number>;
  /** Opening / billed / paid / closing for the filters the export was made with. */
  balance?: LedgerBalance;
  generatedAt: Date;
}
