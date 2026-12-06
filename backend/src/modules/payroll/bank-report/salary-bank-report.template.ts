import { SalaryBankReportData } from './salary-bank-report.types';

const escape = (value: string | number | null | undefined): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const money = (amount: number): string =>
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    amount,
  );

const missing = '<span class="missing">Missing</span>';

/** Salary transfer letter to the bank: debit account, one row per employee, total in words. */
export const generateSalaryBankReportHTML = (data: SalaryBankReportData): string => {
  const { company, debitAccount: debit, rows } = data;
  const period = `${data.monthName} ${data.year}`;

  const bodyRows = rows
    .map(
      (row, index) => `
        <tr class="${row.accountNumber && row.ifscCode ? '' : 'row-missing'}">
          <td class="num">${index + 1}</td>
          <td>
            <div class="emp">${escape(row.name)}</div>
            <div class="sub">${escape(row.employeeId)}</div>
          </td>
          <td>${row.bankHolderName ? escape(row.bankHolderName) : escape(row.name)}</td>
          <td>${row.bankName ? escape(row.bankName) : missing}</td>
          <td class="mono">${row.accountNumber ? escape(row.accountNumber) : missing}</td>
          <td class="mono">${row.ifscCode ? escape(row.ifscCode) : missing}</td>
          <td class="amt">${money(row.netPayable)}</td>
        </tr>`,
    )
    .join('');

  const debitLine = debit
    ? `Please debit our account <b>${escape(debit.accountNumber)}</b> (${escape(
        debit.accountHolderName,
      )}, IFSC ${escape(debit.ifscCode)}) with`
    : 'Please debit our account with';

  const notes = [
    data.missingBankDetails
      ? `<li class="warn">${data.missingBankDetails} employee(s) have no bank account or IFSC on record (marked “Missing”). Fill them in before sending this letter.</li>`
      : '',
    data.draftsLeftOut
      ? `<li>${data.draftsLeftOut} draft payslip(s) of ${period} are not included: only approved and paid payslips are listed.</li>`
      : '',
  ].join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Salary bank report - ${escape(period)}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #1e293b; font-size: 11.5px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 12px; border-bottom: 2px solid #0f3460; }
  .company { font-size: 18px; font-weight: 700; color: #0f3460; }
  .muted { color: #64748b; }
  .doc { text-align: right; }
  .doc h1 { font-size: 15px; color: #0f3460; letter-spacing: .04em; text-transform: uppercase; }
  .letter { margin: 16px 0 12px; line-height: 1.6; }
  .letter p + p { margin-top: 8px; }
  .subject { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th { background: #0f3460; color: #fff; font-size: 10.5px; text-align: left; padding: 7px 8px; font-weight: 600; }
  td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #f8fafc; }
  .num { width: 28px; color: #64748b; }
  .emp { font-weight: 600; }
  .sub { font-size: 10px; color: #64748b; }
  .mono { font-family: Consolas, 'Courier New', monospace; letter-spacing: .02em; }
  .amt, th.amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .row-missing td { background: #fef2f2 !important; }
  .missing { color: #dc2626; font-weight: 700; font-family: 'Segoe UI', Arial, sans-serif; }
  tfoot td { font-weight: 700; border-top: 2px solid #0f3460; border-bottom: 0; background: #eef2ff; }
  .words { margin-top: 10px; padding: 8px 10px; border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc; }
  .notes { margin: 12px 0 0 16px; color: #475569; line-height: 1.5; }
  .notes .warn { color: #b91c1c; font-weight: 600; }
  .sign { margin-top: 48px; display: flex; justify-content: space-between; align-items: flex-end; }
  .sign .box { text-align: center; min-width: 200px; }
  .sign .line { border-top: 1px solid #1e293b; margin-bottom: 4px; }
  tr { page-break-inside: avoid; }
</style>
</head>
<body>
  <div class="head">
    <div>
      <div class="company">${escape(company.name)}</div>
      <div class="muted">${escape(company.address)}</div>
      <div class="muted">${escape(company.email)} · ${escape(company.phone)}</div>
    </div>
    <div class="doc">
      <h1>Salary transfer</h1>
      <div><b>${escape(period)}</b></div>
      <div class="muted">Date: ${escape(data.generatedOn)}</div>
    </div>
  </div>

  <div class="letter">
    <p>To,<br>The Branch Manager,<br>${
      debit
        ? `${escape(debit.bankName)}${debit.branchName ? `, ${escape(debit.branchName)}` : ''}`
        : '____________________'
    }</p>
    <p class="subject">Subject: Salary transfer for ${escape(period)}</p>
    <p>Dear Sir / Madam,</p>
    <p>${debitLine} <b>₹ ${money(data.total)}</b> and credit the accounts of the ${
    rows.length
  } employee(s) listed below towards their salary for ${escape(period)}.</p>
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Employee</th>
        <th>Account holder</th>
        <th>Bank</th>
        <th>Account number</th>
        <th>IFSC</th>
        <th class="amt">Amount (₹)</th>
      </tr>
    </thead>
    <tbody>${bodyRows}</tbody>
    <tfoot>
      <tr>
        <td colspan="6">Total (${rows.length} employee${rows.length === 1 ? '' : 's'})</td>
        <td class="amt">${money(data.total)}</td>
      </tr>
    </tfoot>
  </table>

  <div class="words"><b>Amount in words:</b> ${escape(data.totalInWords)}</div>
  ${notes ? `<ul class="notes">${notes}</ul>` : ''}

  <div class="sign">
    <div class="muted">Thanking you,</div>
    <div class="box">
      <div class="line"></div>
      <div><b>For ${escape(company.name)}</b></div>
      <div class="muted">Authorised signatory</div>
    </div>
  </div>
</body>
</html>`;
};
