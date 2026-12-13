import { JoiningLetterData, JoiningLetterSalaryLine } from '../joining.types';
import { LETTER_TITLES, LetterKind } from '../constants/joining.constants';

const MONTHS_PER_YEAR = 12;

const formatCurrency = (amount: number): string =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);

/** Names and addresses come from the candidate: never let them turn into markup. */
const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const plural = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? '' : 's'}`;

const salaryRows = (lines: JoiningLetterSalaryLine[]): string =>
  lines
    .map(
      (line) => `
        <tr>
          <td>${escapeHtml(line.label)}</td>
          <td>${formatCurrency(line.monthly)}</td>
          <td>${formatCurrency(line.monthly * MONTHS_PER_YEAR)}</td>
        </tr>`,
    )
    .join('');

const totalRow = (label: string, monthly: number): string => `
        <tr class="subtotal">
          <td>${label}</td>
          <td>${formatCurrency(monthly)}</td>
          <td>${formatCurrency(monthly * MONTHS_PER_YEAR)}</td>
        </tr>`;

const probationText = (data: JoiningLetterData): string => {
  if (!data.isProbation || !data.probationMonths) {
    return `Your employment is confirmed from your date of joining, without a probation period.
      Either side may end the employment by giving <strong>${plural(
        data.noticePeriodDays,
        'day',
      )}</strong> of written notice, or salary in lieu of it.`;
  }
  const probationNotice =
    data.probationNoticeDays === null
      ? ''
      : ` During probation, either side may end the employment by giving <strong>${plural(
          data.probationNoticeDays,
          'day',
        )}</strong> of written notice.`;
  return `You will be on probation for <strong>${plural(
    data.probationMonths,
    'month',
  )}</strong> from your date of joining. Your confirmation depends on your performance and conduct
    during this period.${probationNotice} After confirmation, the notice period is
    <strong>${plural(
      data.noticePeriodDays,
      'day',
    )}</strong> from either side, or salary in lieu of it.`;
};

const letterhead = (data: JoiningLetterData): string => `
  <div class="letterhead">
    <div class="company-info">
      ${
        data.companyLogo
          ? `<img src="${data.companyLogo}" alt="Company Logo" class="company-logo">`
          : ''
      }
      <div class="company-details">
        <div class="company-name">${escapeHtml(data.companyName)}</div>
        <div class="company-address">${escapeHtml(data.companyAddress)}</div>
      </div>
    </div>
    <div class="document-meta">
      <div><strong>Ref:</strong> ${escapeHtml(data.refNumber)}</div>
      <div><strong>Date:</strong> ${data.letterDate}</div>
    </div>
  </div>`;

/** The opening paragraph: an offer invites, an appointment confirms. */
const openingText = (
  data: JoiningLetterData,
  designation: string,
  location: string | null,
): string => {
  const company = `<strong>${escapeHtml(data.companyName)}</strong>`;
  const at = location ? `, based at <strong>${location}</strong>` : '';
  if (data.kind === LetterKind.OFFER) {
    const validity = data.validUntil
      ? ` This offer is valid until <strong>${data.validUntil}</strong>. Please accept it, or ask for
      changes, on the careers portal by then.`
      : '';
    return `We are pleased to offer you the position of <strong>${designation}</strong> with
      ${company}${at}, on the terms set out below. Your date of joining will be
      <strong>${data.joiningDate}</strong>.${validity}`;
  }
  return `Further to your acceptance of our offer, we are pleased to appoint you as
      <strong>${designation}</strong> with ${company}${at}, on the terms set out below, with effect
      from <strong>${data.joiningDate}</strong>, your date of joining.`;
};

/** Free text HR added to the offer: kept as written, line by line. */
const otherTermsText = (text: string): string =>
  escapeHtml(text)
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .join('<br>');

/** Annexure B: every active policy section, in order. The HTML was cleaned when it was saved. */
const policyAnnexure = (data: JoiningLetterData): string =>
  data.policies.length
    ? `
  <div class="page-break"></div>
  ${letterhead(data)}
  <div class="title">Annexure B · Company Policies</div>
  <p class="fine-print policy-intro">
    These policies form part of this letter. The current version is always available in the
    ERP under Company Policy.
  </p>
  ${data.policies
    .map(
      (policy, index) => `
  <div class="policy">
    <div class="section-title">${index + 1}. ${escapeHtml(policy.title)}</div>
    <div class="policy-content">${policy.content}</div>
  </div>`,
    )
    .join('')}`
    : '';

/**
 * The offer letter or the appointment letter: page one, the salary annexure, then the company
 * policies. The same look as the FnF letters.
 */
export const getJoiningLetterTemplate = (data: JoiningLetterData): string => {
  const name = escapeHtml(data.candidateName);
  const firstName = escapeHtml(data.candidateFirstName);
  const designation = escapeHtml(data.designation);
  const location = data.workLocation ? escapeHtml(data.workLocation) : null;
  const title = LETTER_TITLES[data.kind];
  const annexures = data.policies.length
    ? 'this letter, its salary annexure (Annexure A) and the company policies (Annexure B)'
    : 'this letter and its salary annexure (Annexure A)';
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <link href="https://fonts.googleapis.com/css2?family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&family=Source+Sans+Pro:wght@400;600;700&display=swap" rel="stylesheet">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }

    body {
      font-family: 'Source Sans Pro', 'Segoe UI', Arial, sans-serif;
      font-size: 12px;
      line-height: 1.5;
      color: #2c3e50;
      padding: 0 10px;
      background: #fff;
    }

    .page-break { page-break-before: always; }

    .letterhead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 12px;
      border-bottom: 2px solid #1a3a5c;
      margin-bottom: 14px;
    }

    .company-info { display: flex; align-items: center; gap: 20px; }
    .company-logo { max-width: 80px; max-height: 60px; }
    .company-details { border-left: 2px solid #1a3a5c; padding-left: 20px; }

    .company-name {
      font-family: 'Libre Baskerville', Georgia, serif;
      font-size: 22px;
      font-weight: 700;
      color: #1a3a5c;
      letter-spacing: 0.5px;
    }

    .company-address { font-size: 11px; color: #5a6c7d; margin-top: 3px; letter-spacing: 0.3px; }

    .document-meta { text-align: right; font-size: 12px; color: #5a6c7d; }
    .document-meta div { margin-bottom: 4px; }
    .document-meta strong { color: #1a3a5c; }

    .draft-banner {
      margin-bottom: 15px;
      padding: 6px 12px;
      border: 1px dashed #c62828;
      color: #c62828;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 1px;
      text-align: center;
      text-transform: uppercase;
    }

    .title {
      text-align: center;
      font-family: 'Libre Baskerville', Georgia, serif;
      font-size: 16px;
      font-weight: 700;
      color: #1a3a5c;
      margin: 10px 0 14px 0;
      letter-spacing: 3px;
      text-transform: uppercase;
    }

    .title::after {
      content: '';
      display: block;
      width: 50px;
      height: 2px;
      background: #1a3a5c;
      margin: 8px auto 0;
    }

    .addressee { margin-bottom: 10px; font-size: 12px; }
    .addressee .name { font-weight: 700; color: #1a3a5c; font-size: 13px; }
    .addressee .line { color: #5a6c7d; }

    .salutation { font-weight: 600; color: #1a3a5c; margin-bottom: 8px; font-size: 13px; }

    .content { text-align: justify; }
    .content p { margin-bottom: 8px; }
    .content strong { color: #1a3a5c; font-weight: 600; }

    .terms { margin: 6px 0 8px; padding-left: 18px; }
    .terms li { margin-bottom: 5px; }
    .terms .term-title { font-weight: 700; color: #1a3a5c; }

    .key-details { margin: 8px 0; padding: 8px 15px; background: #f8fafb; border-left: 3px solid #1a3a5c; }
    .detail-row { display: flex; margin-bottom: 2px; font-size: 12px; }
    .detail-label { width: 170px; color: #5a6c7d; font-weight: 600; }
    .detail-value { color: #2c3e50; }
    .detail-value.highlight { font-weight: 700; color: #1a3a5c; }

    .note {
      margin: 15px 0;
      padding: 10px 15px;
      background: #f8fafb;
      border-left: 3px solid #1a3a5c;
      font-size: 12px;
    }

    /* Signature and acceptance side by side, never split across pages. */
    .footer {
      margin-top: 16px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 24px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .for-company { font-weight: 600; color: #1a3a5c; margin-bottom: 36px; }
    .signature-block { width: 220px; }
    .signature-line { border-top: 1px solid #1a3a5c; margin-bottom: 8px; }
    .signatory-name { font-weight: 700; color: #1a3a5c; font-size: 13px; }
    .signatory-title { font-size: 11px; color: #5a6c7d; margin-top: 2px; }

    .acceptance {
      flex: 1;
      max-width: 55%;
      padding: 10px 14px;
      border: 1px solid #c8d3dc;
      border-radius: 4px;
    }
    .acceptance-title { font-weight: 700; color: #1a3a5c; margin-bottom: 6px; letter-spacing: 1px; text-transform: uppercase; font-size: 11px; }
    .acceptance-stamp { color: #2e7d32; font-weight: 700; }
    .acceptance-pending { color: #5a6c7d; font-style: italic; }

    .section-title {
      font-size: 11px;
      font-weight: 700;
      color: #1a3a5c;
      letter-spacing: 1px;
      text-transform: uppercase;
      margin: 18px 0 6px;
    }

    .statement-table { width: 100%; border-collapse: collapse; }
    .statement-table th {
      background: #1a3a5c;
      color: white;
      padding: 6px 10px;
      text-align: left;
      font-size: 10px;
      font-weight: 600;
    }
    .statement-table th:not(:first-child) { text-align: right; width: 120px; }
    .statement-table td { padding: 6px 10px; border-bottom: 1px solid #e8ecef; font-size: 10px; }
    .statement-table td:not(:first-child) { text-align: right; font-weight: 600; }
    .statement-table tr:nth-child(even) { background: #fafbfc; }
    .statement-table .subtotal { background: #f0f4f7 !important; }
    .statement-table .subtotal td { border-top: 2px solid #1a3a5c; font-weight: 700; color: #1a3a5c; }

    .ctc-band {
      background: #1a3a5c;
      color: white;
      padding: 12px 20px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin: 18px 0 6px;
    }
    .ctc-label { font-size: 13px; font-weight: 700; letter-spacing: 1px; }
    .ctc-amount { font-size: 20px; font-weight: 700; }
    .ctc-words { font-size: 11px; color: #5a6c7d; font-style: italic; margin-bottom: 12px; }

    .fine-print { font-size: 10px; color: #5a6c7d; margin-top: 10px; }

    .policy-intro { margin: 0 0 4px; }
    .policy { break-inside: auto; }
    .policy .section-title { margin-top: 14px; break-after: avoid; }
    .policy-content { font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
    .policy-content p { margin: 0 0 5px; }
    .policy-content ul, .policy-content ol { margin: 3px 0 6px; padding-left: 18px; }
    .policy-content li { margin-bottom: 3px; }
    .policy-content h1, .policy-content h2, .policy-content h3 {
      font-size: 12px; color: #1a3a5c; margin: 6px 0 4px;
    }
    .policy-content strong { color: #1a3a5c; }
    .policy-content .ql-align-center { text-align: center; }
    .policy-content .ql-align-right { text-align: right; }
    .policy-content .ql-align-justify { text-align: justify; }

    .watermark {
      position: fixed;
      bottom: 30px;
      right: 30px;
      font-size: 9px;
      color: #c0c8d0;
      letter-spacing: 0.5px;
    }
  </style>
</head>
<body>
  ${letterhead(data)}

  ${data.isDraft ? '<div class="draft-banner">Draft · for HR review · not sent</div>' : ''}

  <div class="title">${title}</div>

  <div class="addressee">
    <div class="name">${name}</div>
    ${data.addressLines.map((line) => `<div class="line">${escapeHtml(line)}</div>`).join('')}
    <div class="line">${escapeHtml(data.candidateEmail)} · ${escapeHtml(data.candidatePhone)}</div>
  </div>

  <div class="content">
    <p class="salutation">Dear ${firstName},</p>

    <p>
      ${openingText(data, designation, location)}
    </p>

    <div class="key-details">
      <div class="detail-row">
        <span class="detail-label">Designation</span>
        <span class="detail-value highlight">${designation}</span>
      </div>
      ${
        location
          ? `<div class="detail-row">
        <span class="detail-label">Work Location</span>
        <span class="detail-value">${location}</span>
      </div>`
          : ''
      }
      <div class="detail-row">
        <span class="detail-label">Date of Joining</span>
        <span class="detail-value highlight">${data.joiningDate}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Annual CTC</span>
        <span class="detail-value highlight">${formatCurrency(
          data.ctcMonthly * MONTHS_PER_YEAR,
        )}</span>
      </div>
    </div>

    <ol class="terms">
      <li>
        <span class="term-title">Remuneration.</span>
        Your monthly gross salary is <strong>${formatCurrency(
          data.grossMonthly,
        )}</strong> and your cost to the company is
        <strong>${formatCurrency(data.ctcMonthly * MONTHS_PER_YEAR)}</strong> a year. The break-up
        is given in Annexure A. Statutory deductions are made as per law and company rules.
      </li>
      <li>
        <span class="term-title">Probation and notice.</span>
        ${probationText(data)}
      </li>
      <li>
        <span class="term-title">Documents.</span>
        On your joining day, please bring the originals of your identity, address, education and
        previous employment documents for verification, along with two passport-size photographs.
      </li>
      <li>
        <span class="term-title">Conduct and policies.</span>
        You will follow the rules, policies and code of conduct of the company as they stand
        from time to time${
          data.policies.length ? ' (the current policies are given in Annexure B)' : ''
        }, and keep all company information confidential during and after your employment.
      </li>${
        data.otherTerms
          ? `
      <li>
        <span class="term-title">Other terms.</span>
        ${otherTermsText(data.otherTerms)}
      </li>`
          : ''
      }
    </ol>

    <p>
      We welcome you to the team and look forward to a long and rewarding association.
    </p>
  </div>

  <div class="footer">
    <div>
      <div class="for-company">For ${escapeHtml(data.companyName)}</div>
      <div class="signature-block">
        <div class="signature-line"></div>
        <div class="signatory-name">Authorized Signatory</div>
        <div class="signatory-title">Human Resources Department</div>
      </div>
    </div>

  <div class="acceptance">
    <div class="acceptance-title">Acceptance</div>
    ${
      data.acceptance
        ? `<div>I have read and accept the terms of ${annexures}.</div>
    <div class="acceptance-stamp">Accepted electronically by ${escapeHtml(
      data.acceptance.name,
    )} on ${data.acceptance.at}</div>`
        : `<div class="acceptance-pending">To be accepted by ${name} on the careers portal.</div>`
    }
  </div>
  </div>

  <div class="page-break"></div>

  ${letterhead(data)}

  <div class="title">Annexure A · Salary Structure</div>

  <div class="key-details">
    <div class="detail-row">
      <span class="detail-label">Name</span>
      <span class="detail-value highlight">${name}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Designation</span>
      <span class="detail-value">${designation}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Effective From</span>
      <span class="detail-value">${data.joiningDate}</span>
    </div>
  </div>

  <div class="section-title">Earnings</div>
  <table class="statement-table">
    <thead><tr><th>Component</th><th>Monthly</th><th>Yearly</th></tr></thead>
    <tbody>
      ${salaryRows(data.earnings)}
      ${totalRow('Gross Salary', data.grossMonthly)}
    </tbody>
  </table>

  ${
    data.deductions.length
      ? `<div class="section-title">Deductions</div>
  <table class="statement-table">
    <thead><tr><th>Component</th><th>Monthly</th><th>Yearly</th></tr></thead>
    <tbody>
      ${salaryRows(data.deductions)}
      ${totalRow('Take-home Salary', data.netMonthly)}
    </tbody>
  </table>`
      : ''
  }

  ${
    data.employerContributions.length
      ? `<div class="section-title">Paid by the Company on Top</div>
  <table class="statement-table">
    <thead><tr><th>Component</th><th>Monthly</th><th>Yearly</th></tr></thead>
    <tbody>
      ${salaryRows(data.employerContributions)}
    </tbody>
  </table>`
      : ''
  }

  <div class="ctc-band">
    <span class="ctc-label">COST TO COMPANY (CTC)</span>
    <span class="ctc-amount">${formatCurrency(data.ctcMonthly * MONTHS_PER_YEAR)} / year</span>
  </div>
  <div class="ctc-words">${escapeHtml(data.ctcAnnualInWords)}</div>

  <p class="fine-print">
    PF and ESIC are worked out under the payroll rules in force on the date of this letter and
    may change with the law. Income tax is deducted at source as applicable.
  </p>

  ${policyAnnexure(data)}

  <div class="watermark">This is a computer-generated document</div>
</body>
</html>
`;
};
