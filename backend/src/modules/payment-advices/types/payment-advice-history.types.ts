/** One line of the history table: the opening amount, a bank transfer or an advance adjustment. */
export interface PaymentAdviceHistoryRow {
  date: string | Date | null;
  particulars: string;
  /** UTR for a transfer, advance / invoice number for an adjustment. */
  reference: string | null;
  /** Payment advice number of a bank transfer line; null for the other lines. */
  adviceNumber?: string | null;
  amount: number;
  /** Left to pay after this line. Null where the line does not move it (advance adjusted on an advance advice). */
  balance: number | null;
  /** The transfer this advice is for. */
  isCurrent: boolean;
  /** The starting line (invoice net payable / advance amount): shown as an opening balance, not a payment. */
  isOpening?: boolean;
}

/** A bank transfer read for the history table. */
export interface PaymentAdviceTransferRow {
  id: string;
  transferDate: string;
  utrNumber: string | null;
  adviceNumber: string | null;
  amount: number;
}

/**
 * What the vendor has received so far against the document this advice pays, line by line, with
 * the balance left after each. Built from the database when the PDF is generated; null for GST
 * releases.
 */
export interface PaymentAdviceHistory {
  kind: 'INVOICE' | 'ADVANCE';
  /** Invoice number or advance number the history is about. */
  documentNumber: string | null;
  rows: PaymentAdviceHistoryRow[];
}
