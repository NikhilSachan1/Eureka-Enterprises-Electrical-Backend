import { computeProjectCash, computeProjectPnl } from './project-pnl.helper';

describe('project P&L figures', () => {
  // Everything billed and received; one vendor bill, some TDS and the sales GST still to be paid.
  const pnl = computeProjectPnl({
    bankReceived: 116000,
    contractorTds: 4000,
    contractorAdvanceAdjusted: 116000,
    contractorAdvanceRetained: 0,
    purchaseTaxable: 245000,
    nonCreditableGst: 44100,
    advanceLoss: 0,
    employeeCost: 0,
    expenseGiven: 0,
    fuelGiven: 0,
    salesGst: 36000,
    salesTaxable: 200000,
  });

  it('counts every due in the position after all dues', () => {
    expect(pnl.netProfit).toBe(-89100);
    expect(pnl.invoiceProfit.profit).toBe(-89100);
  });

  it('counts only money that moved in cash invested', () => {
    const cash = computeProjectCash({
      contractorCash: 270545,
      vendorPaid: 272800,
      vendorRefunded: 0,
      tdsDeposited: 4800,
      gstPaid: 0,
      tdsCredit: 0,
      salaryPaid: 0,
      expenseGiven: 0,
      fuelGiven: 0,
    });
    expect(cash.cashOut.total).toBe(277600);
    expect(cash.invested).toBe(7055);
  });

  it('takes refunds off vendor payments and goes negative on a surplus', () => {
    const cash = computeProjectCash({
      contractorCash: 1000.1,
      vendorPaid: 500,
      vendorRefunded: 100,
      tdsDeposited: 10,
      gstPaid: 0,
      tdsCredit: 0,
      salaryPaid: 200,
      expenseGiven: 50,
      fuelGiven: 40.2,
    });
    expect(cash.cashOut.vendors).toBe(400);
    expect(cash.invested).toBe(-299.9);
  });

  it('counts verified GST as paid and verified TDS as received', () => {
    const cash = computeProjectCash({
      contractorCash: 1000,
      vendorPaid: 500,
      vendorRefunded: 0,
      tdsDeposited: 0,
      gstPaid: 90,
      tdsCredit: 20,
      salaryPaid: 0,
      expenseGiven: 0,
      fuelGiven: 0,
    });
    expect(cash.cashIn).toBe(1020);
    expect(cash.cashOut.total).toBe(590);
    expect(cash.invested).toBe(-430);
  });
});
