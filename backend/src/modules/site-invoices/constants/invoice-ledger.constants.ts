/** Indian FY quarters: Q1 = Apr–Jun, Q2 = Jul–Sep, Q3 = Oct–Dec, Q4 = Jan–Mar. */
export const LEDGER_QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'] as const;
export type LedgerQuarter = (typeof LEDGER_QUARTERS)[number];

/**
 * Where the invoice payment stands, after advances:
 * PAID = nothing left to pay / receive, PARTIAL = some received, UNPAID = nothing received yet.
 */
export const LEDGER_PAYMENT_STATUSES = ['PAID', 'PARTIAL', 'UNPAID'] as const;
export type LedgerPaymentStatus = (typeof LEDGER_PAYMENT_STATUSES)[number];

/** Amount columns on a ledger row and in the totals; all sent as numbers rounded to paise. */
export const LEDGER_AMOUNT_FIELDS = [
  'taxableAmount',
  'cgstAmount',
  'sgstAmount',
  'igstAmount',
  'gstAmount',
  'grossAmount',
  'tdsAmount',
  'netPayable',
  'advanceAdjusted',
  /** With a period filter: paid / received against the invoice outside the period, up to its end. */
  'paidEarlier',
  /** Paid / received — inside the period when a period filter is set, else everything so far. */
  'paidAmount',
  'outstandingAmount',
] as const;

/** What a ledger export produces: a PDF, or one interactive HTML file with its own filters. */
export enum LedgerExportFormat {
  PDF = 'pdf',
  INTERACTIVE = 'interactive',
}

/** Most invoices one export may hold; past this the user narrows the filters. */
export const LEDGER_EXPORT_MAX_ROWS = 2000;

export const LEDGER_EXPORT_MESSAGES = {
  NO_ROWS: 'No invoices match these filters, so there is nothing to export.',
  TOO_MANY_ROWS: `More than ${LEDGER_EXPORT_MAX_ROWS} invoices match these filters. Narrow them (for example by financial year or project) and export again.`,
} as const;

/** Most account statement entries one export may hold; past this the user narrows the filters. */
export const LEDGER_STATEMENT_EXPORT_MAX_ROWS = 5000;

export const LEDGER_STATEMENT_EXPORT_MESSAGES = {
  NO_ROWS: 'No entries in this account for these filters, so there is nothing to export.',
  TOO_MANY_ROWS: `More than ${LEDGER_STATEMENT_EXPORT_MAX_ROWS} entries in this account for these filters. Narrow them (for example by financial year or project) and export again.`,
} as const;

/** Client sort fields → ledger CTE columns. Anything else sorts by invoice date, oldest first. */
export const LEDGER_SORT_COLUMNS: Record<string, string> = {
  invoiceDate: '"invoiceDate"',
  invoiceNumber: '"invoiceNumber"',
  taxableAmount: '"taxableAmount"',
  grossAmount: '"grossAmount"',
  tdsAmount: '"tdsAmount"',
  paidAmount: '"paidAmount"',
  outstandingAmount: '"outstandingAmount"',
};

/** First and last calendar month (1-12) of each FY quarter; Q4 falls in the next calendar year. */
export const LEDGER_QUARTER_MONTHS: Record<LedgerQuarter, { from: number; to: number }> = {
  Q1: { from: 4, to: 6 },
  Q2: { from: 7, to: 9 },
  Q3: { from: 10, to: 12 },
  Q4: { from: 1, to: 3 },
};
