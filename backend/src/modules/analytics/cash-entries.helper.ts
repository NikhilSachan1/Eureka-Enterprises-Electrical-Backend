/** What a payment was for. */
export type CashEntryKind =
  | 'CONTRACTOR'
  | 'VENDOR'
  | 'TDS'
  | 'SALARY'
  | 'EXPENSE'
  | 'FUEL'
  /** Verified GST: of our bills OUT, of vendor bills IN. */
  | 'GST'
  /** TDS the contractor deducted, verified in Form 26AS. */
  | 'TDS_CREDIT';

/** One payment behind the project's cash figures (computeProjectCash). */
export interface ICashEntry {
  kind: CashEntryKind;
  /** IN = money came to us, OUT = we paid. A refund goes the other way of its kind. */
  direction: 'IN' | 'OUT';
  date: string | null;
  amount: number;
  partyName: string | null;
  invoiceNumber: string | null;
  advanceNumber: string | null;
  /** Held GST released or received on its own. */
  isGst: boolean;
  utrNumber: string | null;
  paymentMode: string | null;
  /** Month of the salary or TDS, YYYY-MM. */
  period: string | null;
  /** Days on the site the salary is for. */
  days: number | null;
}

export interface IStaffGiven {
  userId: string;
  expenseGiven: number;
  fuelGiven: number;
}

const num = (value: unknown): number => parseFloat(String(value ?? '0')) || 0;
const round2 = (value: number): number => Math.round(value * 100) / 100;

const toEntry = (row: any, kind: CashEntryKind, amount: number): ICashEntry => ({
  kind,
  direction: row.direction === 'IN' ? 'IN' : 'OUT',
  date: row.date ?? null,
  amount: round2(amount),
  partyName: row.partyName ?? null,
  invoiceNumber: row.invoiceNumber ?? null,
  advanceNumber: row.advanceNumber ?? null,
  isGst: !!row.isGst,
  utrNumber: row.utrNumber ?? null,
  paymentMode: row.paymentMode ?? null,
  period: row.period ?? null,
  days: row.days == null ? null : num(row.days),
});

const byDate = (a: { date: string | null }, b: { date: string | null }): number =>
  (a.date ?? '').localeCompare(b.date ?? '');

/**
 * Every payment of a project, oldest first. The entries of a kind add up to its figure in
 * computeProjectCash:
 *  - staff money given after leaving the site counts, oldest first, only up to what the site owed
 *    them: `staffGiven` is that capped total;
 *  - salary shares are rounded one by one, so the paise left over go to the largest.
 */
export function buildCashEntries(input: {
  bankRows: any[];
  salaryRows: any[];
  staffRows: any[];
  staffGiven: IStaffGiven[];
  salaryPaid: number;
  /** GST and TDS settled by verification (computeVerifiedTax). */
  taxEntries: ICashEntry[];
}): ICashEntry[] {
  const bank = input.bankRows.map((row) => toEntry(row, row.kind, num(row.amount)));

  const salary = input.salaryRows.map((row) => toEntry(row, 'SALARY', num(row.amount)));
  if (salary.length) {
    const left = round2(input.salaryPaid - salary.reduce((total, e) => total + e.amount, 0));
    const largest = salary.reduce((max, e) => (e.amount > max.amount ? e : max));
    largest.amount = round2(largest.amount + left);
  }

  const room = new Map<string, number>();
  for (const given of input.staffGiven) {
    room.set(`${given.userId}:EXPENSE`, given.expenseGiven);
    room.set(`${given.userId}:FUEL`, given.fuelGiven);
  }
  const staff: ICashEntry[] = [];
  const add = (row: any, amount: number): void => {
    const key = `${row.userId}:${row.kind}`;
    room.set(key, round2((room.get(key) ?? 0) - amount));
    if (amount > 0) {
      staff.push(toEntry(row, row.kind, amount));
    }
  };
  const staffRows = [...input.staffRows].sort(byDate);
  staffRows.filter((row) => row.onSite).forEach((row) => add(row, num(row.amount)));
  staffRows
    .filter((row) => !row.onSite)
    .forEach((row) =>
      add(row, Math.max(0, Math.min(num(row.amount), room.get(`${row.userId}:${row.kind}`) ?? 0))),
    );

  return [...bank, ...salary, ...staff, ...input.taxEntries].sort(byDate);
}
