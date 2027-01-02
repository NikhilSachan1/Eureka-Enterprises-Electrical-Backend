import { computeVerifiedTax, IVerifiedTaxRow } from './verified-tax.helper';

const row = (
  kind: IVerifiedTaxRow['kind'],
  date: string,
  amount: number,
  invoiceId = 'i1',
): IVerifiedTaxRow => ({
  siteId: 's1',
  kind,
  invoiceId,
  date,
  amount: String(amount),
  partyName: null,
  invoiceNumber: null,
});

const netOut = (rows: IVerifiedTaxRow[]): number =>
  computeVerifiedTax(rows).entries.reduce(
    (total, e) => total + (e.direction === 'OUT' ? e.amount : -e.amount),
    0,
  );

describe('computeVerifiedTax', () => {
  it('sends GST of our bills out and brings GST of vendor bills in', () => {
    const rows = [row('SALES_GST', '2026-12-01', 108000), row('GST_CREDIT', '2026-12-05', 54000)];
    expect(computeVerifiedTax(rows)).toMatchObject({ salesGst: 108000, vendorGst: 54000 });
    expect(netOut(rows)).toBe(54000);
  });

  it('moves each entry on its own, whichever is verified first', () => {
    const rows = [row('GST_CREDIT', '2026-12-01', 54000)];
    expect(computeVerifiedTax(rows)).toMatchObject({ salesGst: 0, vendorGst: 54000 });
    expect(netOut(rows)).toBe(-54000);
  });

  it('adds contractor TDS up per invoice, as money in', () => {
    const tax = computeVerifiedTax([
      row('CONTRACTOR_TDS', '2026-12-01', 8000, 'a'),
      row('CONTRACTOR_TDS', '2026-12-02', 4000, 'b'),
    ]);
    expect(tax.tdsCredit).toBe(12000);
    expect(tax.tdsCreditByInvoice.get('a')).toBe(8000);
    expect(tax.entries.every((e) => e.direction === 'IN')).toBe(true);
  });
});
