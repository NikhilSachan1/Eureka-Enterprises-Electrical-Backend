/**
 * Project P&L — one simple formula, used by the profitability page and the project list:
 *
 *   Money in   = received in bank from the contractor + TDS the contractor deducted
 *                (our credit in Form 26AS)
 *   Money out  = paid to vendors by bank (advances included, refunds taken back)
 *              + salary + money given to site staff for expenses and fuel
 *   Govt dues  = GST on our sales invoices − GST credit on vendor invoices
 *              + TDS we deducted from vendors (we deposit it)
 *   Net        = money in − money out − govt dues
 *
 * GST counts in full as soon as a sales invoice is raised, whether the contractor has paid or not:
 * from that day we owe it to the government. A freelancer (not GST-registered) gives no GST
 * credit, so the GST we pay them simply stays in what we paid.
 */
export interface IProjectPnlInput {
  bankReceived: number;
  contractorTds: number;
  vendorPaid: number;
  vendorRefunded: number;
  employeeCost: number;
  expenseGiven: number;
  fuelGiven: number;
  outputGst: number;
  inputGstCredit: number;
  vendorTds: number;
}

export interface IProjectPnl {
  moneyIn: { bankReceived: number; contractorTds: number; total: number };
  moneyOut: {
    /** Paid to vendors by bank less refunds received back. */
    vendorPaid: number;
    vendorRefunded: number;
    employeeCost: number;
    expenseGiven: number;
    fuelGiven: number;
    total: number;
  };
  govtDues: {
    outputGst: number;
    inputGstCredit: number;
    /** outputGst − inputGstCredit; negative when vendor credit is more. */
    gstPayable: number;
    vendorTds: number;
    total: number;
  };
  netProfit: number;
  /** Net on money in. */
  profitMarginPercentage: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function computeProjectPnl(input: IProjectPnlInput): IProjectPnl {
  const moneyInTotal = round2(input.bankReceived + input.contractorTds);
  const vendorPaid = round2(input.vendorPaid - input.vendorRefunded);
  const moneyOutTotal = round2(
    vendorPaid + input.employeeCost + input.expenseGiven + input.fuelGiven,
  );
  const gstPayable = round2(input.outputGst - input.inputGstCredit);
  const govtTotal = round2(gstPayable + input.vendorTds);
  const netProfit = round2(moneyInTotal - moneyOutTotal - govtTotal);
  return {
    moneyIn: {
      bankReceived: round2(input.bankReceived),
      contractorTds: round2(input.contractorTds),
      total: moneyInTotal,
    },
    moneyOut: {
      vendorPaid,
      vendorRefunded: round2(input.vendorRefunded),
      employeeCost: round2(input.employeeCost),
      expenseGiven: round2(input.expenseGiven),
      fuelGiven: round2(input.fuelGiven),
      total: moneyOutTotal,
    },
    govtDues: {
      outputGst: round2(input.outputGst),
      inputGstCredit: round2(input.inputGstCredit),
      gstPayable,
      vendorTds: round2(input.vendorTds),
      total: govtTotal,
    },
    netProfit,
    profitMarginPercentage:
      moneyInTotal > 0 ? Math.round((netProfit / moneyInTotal) * 100 * 100) / 100 : 0,
  };
}
