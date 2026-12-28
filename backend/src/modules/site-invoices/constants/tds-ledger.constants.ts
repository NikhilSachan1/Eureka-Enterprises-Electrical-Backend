/**
 * Where one TDS entry stands. Vendor (PURCHASE) TDS: PENDING until its challan is deposited,
 * then DEPOSITED, then VERIFIED once seen in 26Q. Contractor (SALE) TDS has no challan: PENDING
 * until it is seen in 26AS, then VERIFIED.
 */
export const TDS_LEDGER_STATUSES = ['PENDING', 'DEPOSITED', 'VERIFIED'] as const;
export type TdsLedgerStatus = (typeof TDS_LEDGER_STATUSES)[number];

/** Sortable columns of the TDS ledger (API field → SQL column of the `entries` CTE). */
export const TDS_LEDGER_SORT_COLUMNS: Record<string, string> = {
  invoiceDate: '"invoiceDate"',
  invoiceNumber: '"invoiceNumber"',
  taxableAmount: '"taxableAmount"',
  tdsAmount: '"tdsAmount"',
  depositedOn: '"depositedOn"',
  verifiedAt: '"verifiedAt"',
};
