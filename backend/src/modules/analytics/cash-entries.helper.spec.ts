import { buildCashEntries } from './cash-entries.helper';

const staffRow = (date: string, amount: number, onSite: boolean) => ({
  kind: 'EXPENSE',
  userId: 'u1',
  date,
  amount: String(amount),
  onSite,
});

describe('buildCashEntries', () => {
  it('counts money given after leaving only up to what the site owed, oldest first', () => {
    const entries = buildCashEntries({
      bankRows: [],
      salaryRows: [],
      salaryPaid: 0,
      staffRows: [
        staffRow('2026-03-01', 500, false),
        staffRow('2026-02-01', 300, false),
        staffRow('2026-01-01', 1000, true),
      ],
      taxEntries: [],
      staffGiven: [{ userId: 'u1', expenseGiven: 1400, fuelGiven: 0 }],
    });
    expect(entries.map((e) => e.amount)).toEqual([1000, 300, 100]);
  });

  it('makes the salary entries add up to the salary paid', () => {
    const entries = buildCashEntries({
      bankRows: [],
      salaryRows: [{ amount: '33.333' }, { amount: '33.333' }, { amount: '33.334' }],
      salaryPaid: 100,
      staffRows: [],
      staffGiven: [],
      taxEntries: [],
    });
    expect(Math.round(entries.reduce((t, e) => t + e.amount, 0) * 100) / 100).toBe(100);
  });

  it('keeps the direction of a refund and sorts by date', () => {
    const entries = buildCashEntries({
      bankRows: [
        { kind: 'VENDOR', direction: 'IN', date: '2026-02-01', amount: '10.00' },
        { kind: 'VENDOR', direction: 'OUT', date: '2026-01-01', amount: '50.00' },
      ],
      salaryRows: [],
      salaryPaid: 0,
      staffRows: [],
      staffGiven: [],
      taxEntries: [],
    });
    expect(entries.map((e) => [e.direction, e.amount])).toEqual([
      ['OUT', 50],
      ['IN', 10],
    ]);
  });
});
