import { LedgerBalancePeriod } from './invoice-ledger-balance.types';
import { TdsLedgerStatus } from '../constants/tds-ledger.constants';

/** One TDS register entry, with its invoice, party, project and where the TDS stands. */
export interface TdsLedgerRecord {
  id: string;
  invoiceId: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  siteId: string;
  siteName: string | null;
  siteCity: string | null;
  siteState: string | null;
  companyName: string | null;
  partyName: string | null;
  taxableAmount: number;
  tdsPercentage: number | null;
  tdsAmount: number;
  status: TdsLedgerStatus;
  /** Challan deposit date and UTR (vendor TDS only; null until deposited). */
  depositedOn: string | null;
  challanUtr: string | null;
  isVerified: boolean;
  verifiedAt: string | null;
}

/** Sums over every entry matching the filters, not just the page. */
export interface TdsLedgerTotals {
  entries: number;
  taxableAmount: number;
  tdsAmount: number;
  pendingAmount: number;
  depositedAmount: number;
  verifiedAmount: number;
}

/** The TDS ledger: entries and totals only; a TDS account has no opening or closing here. */
export interface TdsLedger extends LedgerBalancePeriod {
  totalRecords: number;
  totals: TdsLedgerTotals;
  records: TdsLedgerRecord[];
}
