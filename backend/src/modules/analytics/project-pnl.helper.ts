/**
 * Three figures per project, used by the profitability page and the project list.
 *
 * 1) Position after all dues (netProfit) — the client's formula, as if every bill, TDS and GST
 * due were already settled:
 *
 *   Money in   = received in bank from the contractor (not counting contractor advances)
 *              + TDS the contractor deducted (our credit in Form 26AS)
 *              + contractor advances adjusted against our invoices
 *              + contractor advances retained (approved)
 *   Costs      = purchases at taxable value (vendor invoices before GST; the TDS we deduct is
 *                part of it, we deposit that part with the government)
 *              + GST on freelancer invoices (no input credit, so it is a cost)
 *              + vendor advances written off as loss
 *              + salary + money given to site staff for expenses and fuel (reimbursements)
 *   Sales GST  = GST on our sales invoices, owed in full from the day an invoice is raised
 *   Net        = money in − costs − sales GST
 *
 * Vendor GST is left out of costs because it comes back as input credit against the sales GST.
 * A purchase counts when the vendor invoice is booked, paid or not (held GST included); an advance
 * still lying with a vendor is not a cost until an invoice adjusts it. The mirror on the sales
 * side: a contractor advance is not money in when it reaches the bank, only when an invoice adjusts
 * it or it is retained.
 * Negative while the project runs (we pay first, the contractor later); it moves up by what the
 * contractor pays and ends at the invoice profit once everything due is received.
 *
 * 2) Profit on invoices (invoiceProfit) — the project's real profit:
 *   sales at taxable value + contractor advances retained − the same costs.
 * GST is out on both sides: it is the government's money passing through us.
 *
 * 3) Cash invested (computeProjectCash) — our money in the project today, only what moved:
 *   paid to vendors (GST and advances included, less refunds) + vendor TDS deposited + salary paid
 *   + money given to site staff − received from the contractor (advances included, less given back).
 *   GST and contractor TDS move when verified in the registers (computeVerifiedTax): verified GST is
 *   paid to the government, verified TDS is credit received.
 */
export interface IProjectPnlInput {
  bankReceived: number;
  contractorTds: number;
  /** Contractor advances adjusted against sales invoices. */
  contractorAdvanceAdjusted: number;
  /** Contractor advances retained (approved), no invoice. */
  contractorAdvanceRetained: number;
  purchaseTaxable: number;
  nonCreditableGst: number;
  advanceLoss: number;
  employeeCost: number;
  expenseGiven: number;
  fuelGiven: number;
  salesGst: number;
  /** Sales invoices at taxable value (before GST). */
  salesTaxable: number;
}

export interface IProjectPnl {
  moneyIn: {
    bankReceived: number;
    contractorTds: number;
    contractorAdvanceAdjusted: number;
    contractorAdvanceRetained: number;
    total: number;
  };
  costs: {
    /** Vendor invoices at taxable value (before GST). */
    purchaseTaxable: number;
    /** GST on freelancer invoices: no credit, so it is a cost. */
    nonCreditableGst: number;
    /** Vendor advances written off. */
    advanceLoss: number;
    employeeCost: number;
    expenseGiven: number;
    fuelGiven: number;
    total: number;
  };
  /** GST on our sales invoices. */
  salesGst: number;
  /** Position after all dues: money in − costs − sales GST. */
  netProfit: number;
  /** Net on money in. */
  profitMarginPercentage: number;
  invoiceProfit: {
    salesTaxable: number;
    contractorAdvanceRetained: number;
    /** salesTaxable + contractorAdvanceRetained. */
    revenue: number;
    costs: number;
    profit: number;
    /** Profit on revenue. */
    marginPercentage: number;
  };
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function computeProjectPnl(input: IProjectPnlInput): IProjectPnl {
  const moneyInTotal = round2(
    input.bankReceived +
      input.contractorTds +
      input.contractorAdvanceAdjusted +
      input.contractorAdvanceRetained,
  );
  const costsTotal = round2(
    input.purchaseTaxable +
      input.nonCreditableGst +
      input.advanceLoss +
      input.employeeCost +
      input.expenseGiven +
      input.fuelGiven,
  );
  const salesGst = round2(input.salesGst);
  const netProfit = round2(moneyInTotal - costsTotal - salesGst);
  const revenue = round2(input.salesTaxable + input.contractorAdvanceRetained);
  const invoiceProfit = round2(revenue - costsTotal);
  return {
    moneyIn: {
      bankReceived: round2(input.bankReceived),
      contractorTds: round2(input.contractorTds),
      contractorAdvanceAdjusted: round2(input.contractorAdvanceAdjusted),
      contractorAdvanceRetained: round2(input.contractorAdvanceRetained),
      total: moneyInTotal,
    },
    costs: {
      purchaseTaxable: round2(input.purchaseTaxable),
      nonCreditableGst: round2(input.nonCreditableGst),
      advanceLoss: round2(input.advanceLoss),
      employeeCost: round2(input.employeeCost),
      expenseGiven: round2(input.expenseGiven),
      fuelGiven: round2(input.fuelGiven),
      total: costsTotal,
    },
    salesGst,
    netProfit,
    profitMarginPercentage:
      moneyInTotal > 0 ? Math.round((netProfit / moneyInTotal) * 100 * 100) / 100 : 0,
    invoiceProfit: {
      salesTaxable: round2(input.salesTaxable),
      contractorAdvanceRetained: round2(input.contractorAdvanceRetained),
      revenue,
      costs: costsTotal,
      profit: invoiceProfit,
      marginPercentage: revenue > 0 ? Math.round((invoiceProfit / revenue) * 100 * 100) / 100 : 0,
    },
  };
}

export interface IProjectCashInput {
  /** Received from the contractor, advances included, less what we gave back. */
  contractorCash: number;
  vendorPaid: number;
  vendorRefunded: number;
  tdsDeposited: number;
  /** Verified GST of our bills less verified GST of vendor bills (negative: vendor GST is more). */
  gstPaid: number;
  /** Contractor TDS verified in Form 26AS. */
  tdsCredit: number;
  /** Salary already paid (not just approved), at company cost. */
  salaryPaid: number;
  expenseGiven: number;
  fuelGiven: number;
}

export interface IProjectCash {
  /** From the contractor, verified TDS included. */
  cashIn: number;
  /** The verified TDS in cashIn. */
  tdsCredit: number;
  cashOut: {
    /** Paid to vendors, GST and advances included, less refunds. */
    vendors: number;
    tdsDeposited: number;
    gstPaid: number;
    salaryPaid: number;
    expenseGiven: number;
    fuelGiven: number;
    total: number;
  };
  /** cashOut − cashIn: our money in the project now (negative: more came in than went out). */
  invested: number;
}

export function computeProjectCash(input: IProjectCashInput): IProjectCash {
  const cashIn = round2(input.contractorCash + input.tdsCredit);
  const vendors = round2(input.vendorPaid - input.vendorRefunded);
  const total = round2(
    vendors +
      input.tdsDeposited +
      input.gstPaid +
      input.salaryPaid +
      input.expenseGiven +
      input.fuelGiven,
  );
  return {
    cashIn,
    tdsCredit: round2(input.tdsCredit),
    cashOut: {
      vendors,
      tdsDeposited: round2(input.tdsDeposited),
      gstPaid: round2(input.gstPaid),
      salaryPaid: round2(input.salaryPaid),
      expenseGiven: round2(input.expenseGiven),
      fuelGiven: round2(input.fuelGiven),
      total,
    },
    invested: round2(total - cashIn),
  };
}
