import { ICashEntry } from './cash-entries.helper';

/** One GST / TDS register entry verified on the portal (getSitesVerifiedTaxQuery). */
export interface IVerifiedTaxRow {
  siteId: string;
  /** Our sales GST, vendor GST we claim back, or TDS the contractor deducted. */
  kind: 'SALES_GST' | 'GST_CREDIT' | 'CONTRACTOR_TDS';
  invoiceId: string;
  date: string | null;
  /** Date of the invoice, for an entry verified without a date. */
  invoiceDate?: string;
  amount: string | number;
  partyName: string | null;
  invoiceNumber: string | null;
}

export interface IVerifiedTax {
  /** Verified GST of our bills: gone to the government. */
  salesGst: number;
  /** Verified GST of vendor bills: back with us. */
  vendorGst: number;
  /** Contractor TDS verified in Form 26AS: our credit, as good as received. */
  tdsCredit: number;
  tdsCreditByInvoice: Map<string, number>;
  /** The same two figures entry by entry. */
  entries: ICashEntry[];
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * GST and TDS count as settled once verified in the registers, each entry on its own: GST of our
 * bills goes out, GST of vendor bills and contractor TDS come in.
 */
export function computeVerifiedTax(rows: IVerifiedTaxRow[]): IVerifiedTax {
  const entries: ICashEntry[] = [];
  const tdsCreditByInvoice = new Map<string, number>();
  let salesGst = 0;
  let vendorGst = 0;
  let tdsCredit = 0;
  const add = (row: IVerifiedTaxRow, kind: 'GST' | 'TDS_CREDIT', signedOut: number): void => {
    if (signedOut === 0) {
      return;
    }
    entries.push({
      kind,
      direction: signedOut > 0 ? 'OUT' : 'IN',
      date: row.date,
      amount: Math.abs(signedOut),
      partyName: row.partyName,
      invoiceNumber: row.invoiceNumber,
      advanceNumber: null,
      isGst: kind === 'GST',
      utrNumber: null,
      paymentMode: null,
      period: null,
      days: null,
    });
  };

  for (const row of [...rows].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))) {
    const amount = round2(Number(row.amount) || 0);
    if (row.kind === 'CONTRACTOR_TDS') {
      tdsCredit = round2(tdsCredit + amount);
      tdsCreditByInvoice.set(
        row.invoiceId,
        round2((tdsCreditByInvoice.get(row.invoiceId) ?? 0) + amount),
      );
      add(row, 'TDS_CREDIT', -amount);
      continue;
    }
    if (row.kind === 'SALES_GST') {
      salesGst = round2(salesGst + amount);
      add(row, 'GST', amount);
    } else {
      vendorGst = round2(vendorGst + amount);
      add(row, 'GST', -amount);
    }
  }
  return { salesGst, vendorGst, tdsCredit, tdsCreditByInvoice, entries };
}
