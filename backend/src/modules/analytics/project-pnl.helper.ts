/**
 * Project P&L — one simple formula, used by the profitability page and the project list:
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
  netProfit: number;
  /** Net on money in. */
  profitMarginPercentage: number;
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
  };
}
