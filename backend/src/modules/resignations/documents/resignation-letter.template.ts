import { ShortNoticeAction } from '../constants/resignation.constants';
import { ResignationLetterData } from '../resignation.types';

/** Names come from user input: never let them turn into markup. */
const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const days = (count: number): string => `${count} day${count === 1 ? '' : 's'}`;

const detailRow = (label: string, value: string | null, isHighlighted = false): string =>
  value
    ? `<div class="detail-row">
      <span class="detail-label">${label}</span>
      <span class="detail-value${isHighlighted ? ' highlight' : ''}">${escapeHtml(value)}</span>
    </div>`
    : '';

const noticeText = (data: ResignationLetterData): string => {
  if (data.noticeDays === 0) return '';
  if (data.shortNoticeDays === 0) {
    return `<p>With this, your notice period of <strong>${days(
      data.noticeDays,
    )}</strong> is fully served.</p>`;
  }
  const decision =
    data.shortNoticeAction === ShortNoticeAction.WAIVE
      ? 'The company has waived these days, and nothing will be deducted for them.'
      : 'Salary for these days will be deducted in your full and final settlement.';
  return `<p>Your notice period is <strong>${days(data.noticeDays)}</strong>, of which
    <strong>${days(data.shortNoticeDays)}</strong> will not be served. ${decision}</p>`;
};

/** The acceptance of a resignation, on one page. The same look as the appointment letter. */
export const getResignationLetterTemplate = (data: ResignationLetterData): string => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Acceptance of Resignation</title>
  <link href="https://fonts.googleapis.com/css2?family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&family=Source+Sans+Pro:wght@400;600;700&display=swap" rel="stylesheet">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Source Sans Pro', 'Segoe UI', Arial, sans-serif;
      font-size: 13px;
      line-height: 1.6;
      color: #2c3e50;
      padding: 0 10px;
      background: #fff;
    }
    .letterhead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 12px;
      border-bottom: 2px solid #1a3a5c;
      margin-bottom: 18px;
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
    .title {
      text-align: center;
      font-family: 'Libre Baskerville', Georgia, serif;
      font-size: 16px;
      font-weight: 700;
      color: #1a3a5c;
      margin: 16px 0 20px;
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
    .salutation { font-weight: 600; color: #1a3a5c; font-size: 14px; }
    .content p { margin-bottom: 12px; }
    .content strong { color: #1a3a5c; font-weight: 600; }
    .key-details { margin: 14px 0; padding: 12px 15px; background: #f8fafb; border-left: 3px solid #1a3a5c; }
    .detail-row { display: flex; margin-bottom: 4px; }
    .detail-label { width: 170px; color: #5a6c7d; font-weight: 600; }
    .detail-value { flex: 1; color: #2c3e50; }
    .detail-value.highlight { font-weight: 700; color: #1a3a5c; }
    .footer { margin-top: 32px; break-inside: avoid; }
    .for-company { font-weight: 600; color: #1a3a5c; margin-bottom: 44px; }
    .signature-block { width: 220px; }
    .signature-line { border-top: 1px solid #1a3a5c; margin-bottom: 8px; }
    .signatory-name { font-weight: 700; color: #1a3a5c; }
    .signatory-title { font-size: 11px; color: #5a6c7d; margin-top: 2px; }
    .watermark { position: fixed; bottom: 30px; right: 30px; font-size: 9px; color: #c0c8d0; letter-spacing: 0.5px; }
  </style>
</head>
<body>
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
  </div>

  <div class="title">Acceptance of Resignation</div>

  <div class="content">
    <p class="salutation">Dear ${escapeHtml(data.employeeFirstName)},</p>
    <p>
      We have received your resignation dated <strong>${data.submittedOn}</strong> from
      <strong>${escapeHtml(data.companyName)}</strong>, and we accept it. Your last working day
      will be <strong>${data.lastWorkingDate}</strong>.${
  data.isRevised ? ' This letter replaces the one issued to you earlier.' : ''
}
    </p>

    <div class="key-details">
      ${detailRow('Name', data.employeeName, true)}
      ${detailRow('Employee Code', data.employeeCode)}
      ${detailRow('Designation', data.designation)}
      ${detailRow('Date of Resignation', data.submittedOn)}
      ${detailRow('Last Working Day', data.lastWorkingDate, true)}
    </div>

    ${noticeText(data)}
    <p>
      Please hand over your work and return all company property, such as assets, vehicles, cards
      and documents, on or before your last working day. Your full and final settlement will be
      made after this. Please continue to keep all company information confidential after you leave.
    </p>
    <p>We thank you for your work with us and wish you the very best.</p>
  </div>

  <div class="footer">
    <div class="for-company">For ${escapeHtml(data.companyName)}</div>
    <div class="signature-block">
      <div class="signature-line"></div>
      <div class="signatory-name">Authorized Signatory</div>
      <div class="signatory-title">Human Resources Department</div>
    </div>
  </div>

  <div class="watermark">This is a computer-generated document</div>
</body>
</html>
`;
