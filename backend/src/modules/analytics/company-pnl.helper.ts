import { ICashEntry } from './cash-entries.helper';

/** Figures of one project on one day. Costs and bills by their own date, money by when it moved. */
export interface ICompanyPnlFigures {
  /** Sales invoices before GST. */
  salesTaxable: number;
  /** Contractor advances retained. */
  advanceRetained: number;
  /** Vendor invoices before GST. */
  purchaseTaxable: number;
  /** GST on freelancer invoices: no credit, so a cost. */
  nonCreditableGst: number;
  advanceLoss: number;
  salary: number;
  expense: number;
  fuel: number;
  /** Received from contractors and their TDS verified, less given back. */
  cashIn: number;
  /** Paid to vendors, TDS and GST settled, salary, expenses and fuel. */
  cashOut: number;
  /** Bills of this day with GST, less TDS. */
  netReceivable: number;
  /** Settled of them as of today. */
  receivableSettled: number;
  stillToReceive: number;
  /** Vendor bills of this day not paid as of today. */
  stillToPay: number;
}

export interface ICompanyPnlRow extends ICompanyPnlFigures {
  /** Null = on no project: office staff, or staff between projects. */
  siteId: string | null;
  /** YYYY-MM-DD; salary is on the last day of its month. */
  date: string;
}

interface IDayRow {
  siteId: string;
  date: string;
  [key: string]: unknown;
}

interface ISalaryRow {
  siteId?: string;
  date: string;
  paidDate: string;
  isPaid: boolean;
  amount: string | number;
}

interface IStaffRow {
  id: string;
  kind: 'EXPENSE' | 'FUEL';
  date: string;
  amount: string | number;
}

export interface ICompanyPnlInput {
  invoices: IDayRow[];
  advances: IDayRow[];
  bank: IDayRow[];
  projectSalary: ISalaryRow[];
  /** Everyone's salary, on a project or not. */
  companySalary: ISalaryRow[];
  /** Staff money that counts on each project (buildCashEntries). */
  projectStaff: { siteId: string; entries: ICashEntry[] }[];
  /** Every payment to staff, once each. */
  companyStaff: IStaffRow[];
  /** GST and contractor TDS verified on each project (computeVerifiedTax). */
  tax: { siteId: string; entries: ICashEntry[] }[];
}

const num = (value: unknown): number => parseFloat(String(value ?? '0')) || 0;
/** Drops float noise only: paise are rounded after adding up, so sums match the project page. */
const clean = (value: number): number => Math.round(value * 1e6) / 1e6;
const emptyFigures = (): ICompanyPnlFigures => ({
  salesTaxable: 0,
  advanceRetained: 0,
  purchaseTaxable: 0,
  nonCreditableGst: 0,
  advanceLoss: 0,
  salary: 0,
  expense: 0,
  fuel: 0,
  cashIn: 0,
  cashOut: 0,
  netReceivable: 0,
  receivableSettled: 0,
  stillToReceive: 0,
  stillToPay: 0,
});

/**
 * One row per project and day that has a figure. Salary and staff money on no project are the
 * company's total less what the projects took, so the rows always add up to the company's money.
 */
export function buildCompanyPnlRows(input: ICompanyPnlInput): ICompanyPnlRow[] {
  const rows = new Map<string, ICompanyPnlRow>();
  const add = (
    siteId: string | null,
    date: string,
    key: keyof ICompanyPnlFigures,
    amount: number,
  ): void => {
    const id = `${siteId ?? ''}|${date}`;
    const row = rows.get(id) ?? { siteId, date, ...emptyFigures() };
    row[key] += amount;
    rows.set(id, row);
  };
  const addAll = (source: IDayRow[], keys: (keyof ICompanyPnlFigures)[]): void =>
    source.forEach((row) =>
      keys.forEach((key) => add(row.siteId, row.date, key, num(row[key as string]))),
    );

  addAll(input.invoices, [
    'salesTaxable',
    'netReceivable',
    'receivableSettled',
    'stillToReceive',
    'purchaseTaxable',
    'nonCreditableGst',
    'stillToPay',
  ]);
  addAll(input.advances, ['advanceLoss', 'advanceRetained']);

  for (const row of input.bank) {
    add(row.siteId, row.date, 'cashIn', num(row.contractorCash));
    add(row.siteId, row.date, 'cashOut', num(row.vendorCash) + num(row.tdsDeposited));
  }

  for (const { siteId, entries } of input.tax) {
    for (const entry of entries) {
      const date = entry.date ?? '';
      if (entry.kind === 'TDS_CREDIT') {
        add(siteId, date, 'cashIn', entry.amount);
      } else {
        // Vendor GST back with us lowers money out, as on the project page.
        add(siteId, date, 'cashOut', entry.direction === 'OUT' ? entry.amount : -entry.amount);
      }
    }
  }

  const addSalary = (siteId: string | null, row: ISalaryRow, sign: 1 | -1): void => {
    const amount = sign * num(row.amount);
    add(siteId, row.date, 'salary', amount);
    if (row.isPaid) {
      add(siteId, row.paidDate, 'cashOut', amount);
    }
  };
  input.companySalary.forEach((row) => addSalary(null, row, 1));
  for (const row of input.projectSalary) {
    addSalary(row.siteId ?? null, row, 1);
    addSalary(null, row, -1);
  }

  const addStaff = (
    siteId: string | null,
    kind: string,
    date: string | null,
    amount: number,
  ): void => {
    add(siteId, date ?? '', kind === 'FUEL' ? 'fuel' : 'expense', amount);
    add(siteId, date ?? '', 'cashOut', amount);
  };
  input.companyStaff.forEach((row) => addStaff(null, row.kind, row.date, num(row.amount)));
  for (const { siteId, entries } of input.projectStaff) {
    for (const entry of entries) {
      addStaff(siteId, entry.kind, entry.date, entry.amount);
      addStaff(null, entry.kind, entry.date, -entry.amount);
    }
  }

  return [...rows.values()]
    .map((row) => {
      const rounded = { ...row };
      (Object.keys(emptyFigures()) as (keyof ICompanyPnlFigures)[]).forEach((key) => {
        // `+ 0` turns -0 into 0.
        rounded[key] = clean(row[key]) + 0;
      });
      return rounded;
    })
    .filter((row) =>
      (Object.keys(emptyFigures()) as (keyof ICompanyPnlFigures)[]).some((key) => row[key] !== 0),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
}
