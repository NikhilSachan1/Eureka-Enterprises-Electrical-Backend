import { buildCompanyPnlRows, ICompanyPnlInput } from './company-pnl.helper';

const empty: ICompanyPnlInput = {
  invoices: [],
  advances: [],
  bank: [],
  projectSalary: [],
  companySalary: [],
  projectStaff: [],
  companyStaff: [],
  tax: [],
};
const entry = {
  partyName: null,
  invoiceNumber: null,
  advanceNumber: null,
  isGst: false,
  utrNumber: null,
  paymentMode: null,
  period: null,
  days: null,
};

describe('buildCompanyPnlRows', () => {
  it('leaves the salary no project took as on no project', () => {
    const rows = buildCompanyPnlRows({
      ...empty,
      companySalary: [
        { date: '2026-11-30', paidDate: '2026-12-07', isPaid: true, amount: '90000' },
      ],
      projectSalary: [
        { siteId: 'a', date: '2026-11-30', paidDate: '2026-12-07', isPaid: true, amount: '60000' },
      ],
    });
    const of = (siteId: string | null, date: string) =>
      rows.find((row) => row.siteId === siteId && row.date === date);
    expect(of('a', '2026-11-30')).toMatchObject({ salary: 60000, cashOut: 0 });
    expect(of(null, '2026-11-30')).toMatchObject({ salary: 30000, cashOut: 0 });
    expect(of('a', '2026-12-07')).toMatchObject({ salary: 0, cashOut: 60000 });
    expect(of(null, '2026-12-07')).toMatchObject({ salary: 0, cashOut: 30000 });
  });

  it('counts staff money once: on its project, or on none', () => {
    const rows = buildCompanyPnlRows({
      ...empty,
      companyStaff: [
        { id: '1', kind: 'EXPENSE', date: '2026-11-05', amount: '500' },
        { id: '2', kind: 'FUEL', date: '2026-11-06', amount: '200' },
      ],
      projectStaff: [
        {
          siteId: 'a',
          entries: [
            { ...entry, kind: 'EXPENSE', direction: 'OUT', date: '2026-11-05', amount: 500 },
          ],
        },
      ],
    });
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.siteId === 'a')).toMatchObject({ expense: 500, cashOut: 500 });
    expect(rows.find((row) => row.siteId === null)).toMatchObject({
      expense: 0,
      fuel: 200,
      cashOut: 200,
    });
  });

  it('moves verified GST and TDS on the day they were verified', () => {
    const [row, next] = buildCompanyPnlRows({
      ...empty,
      bank: [
        {
          siteId: 'a',
          date: '2026-11-20',
          contractorCash: '1000',
          vendorCash: '400',
          tdsDeposited: '10',
        },
      ],
      tax: [
        {
          siteId: 'a',
          entries: [
            { ...entry, kind: 'GST', direction: 'OUT', date: '2026-11-20', amount: 180 },
            { ...entry, kind: 'GST', direction: 'IN', date: '2026-11-20', amount: 72 },
            { ...entry, kind: 'TDS_CREDIT', direction: 'IN', date: '2026-11-21', amount: 20 },
          ],
        },
      ],
    });
    expect(row).toMatchObject({ siteId: 'a', date: '2026-11-20', cashIn: 1000, cashOut: 518 });
    expect(next).toMatchObject({ siteId: 'a', date: '2026-11-21', cashIn: 20, cashOut: 0 });
  });
});
