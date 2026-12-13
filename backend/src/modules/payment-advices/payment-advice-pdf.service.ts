import { Injectable, Logger } from '@nestjs/common';
import * as https from 'https';
import * as http from 'http';
import puppeteer from 'puppeteer';
import { FilesService } from 'src/modules/common/file-upload/files.service';
import { PAYMENT_ADVICE_COMPANY_DETAILS } from 'src/utils/master-constants/master-constants';
import { GST_HOLD_REMARK } from 'src/modules/book-payments/constants/book-payment.constants';
import { PaymentAdviceHistory } from './types/payment-advice-history.types';

export interface PaymentAdvicePdfData {
  referenceNumber: string;
  generatedAt: Date;
  financialYear: string;
  // Vendor
  vendorName: string;
  vendorEmail: string;
  vendorGstNumber: string | null;
  vendorAddress: string | null;
  vendorCity: string | null;
  vendorBankName: string | null;
  vendorAccountNumber: string | null;
  vendorIfscCode: string | null;
  vendorAccountHolderName: string | null;
  // Site / Company
  siteName: string;
  companyName: string;
  companyLogoKey?: string | null;
  companyAddress?: string | null;
  companyGstNumber?: string | null;
  // Transfer
  utrNumber: string;
  transferDate: string;
  transferAmount: number;
  // Book Payment
  taxableAmount: number;
  gstAmount: number;
  tdsDeductionAmount: number;
  paymentTotalAmount: number;
  gstHoldAmount?: number;
  paymentHoldAmount?: number;
  paymentHoldReason: string | null;
  // Invoice-level data for outstanding balance section
  invoiceTaxableAmount?: number;
  invoiceGstAmount?: number;
  invoiceTdsAmount?: number;
  invoicePaidTotal?: number;
  // Invoice / PO references
  invoiceNumber: string | null;
  invoiceDate: string | null;
  poNumber: string | null;
  /**
   * Advance-backed payments have no invoice, so the document identifies itself by the advance
   * instead. Null for the ordinary invoice route.
   */
  advanceNumber?: string | null;
  /**
   * GST_RELEASE: the advice pays out an invoice's held GST (no TDS, no holds) — it shows a GST
   * release summary instead of the invoice summary. Omitted for invoice / advance payments.
   */
  paymentType?: 'GST_RELEASE';
  /** GST rate of the invoice, shown on a GST release. */
  gstPercentage?: number | null;
  /** Earlier payments / advance adjustments and the balance left. Filled in at generation time. */
  history?: PaymentAdviceHistory | null;
}

@Injectable()
export class PaymentAdvicePdfService {
  private readonly logger = new Logger(PaymentAdvicePdfService.name);

  constructor(private readonly filesService: FilesService) {}

  // ─── Fetch a URL and return it as base64 data URI ────────────────────────
  private fetchUrlAsBase64(url: string): Promise<string | null> {
    return new Promise((resolve) => {
      const client = url.startsWith('https') ? https : http;
      client
        .get(url, (res) => {
          const chunks: Uint8Array[] = [];
          res.on('data', (c: Uint8Array) => chunks.push(c));
          res.on('end', () => {
            const buf = Buffer.concat(chunks);
            const contentType = res.headers['content-type'] ?? 'image/jpeg';
            resolve(`data:${contentType};base64,${buf.toString('base64')}`);
          });
        })
        .on('error', () => resolve(null));
    });
  }

  async generate(data: PaymentAdvicePdfData): Promise<string> {
    // Fetch company logo from URL defined in master constants
    const logoBase64 = await this.fetchUrlAsBase64(PAYMENT_ADVICE_COMPANY_DETAILS.LOGO_URL).catch(
      () => null,
    );

    const html = this.buildHtml(data, logoBase64);
    let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;

    try {
      browser = await puppeteer.launch({
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-zygote',
          '--disable-features=VizDisplayCompositor',
        ],
      });
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const pdfBuffer = Buffer.from(
        await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '20px', bottom: '20px', left: '30px', right: '30px' },
        }),
      );

      const key = `payment-advices/${data.financialYear}/${data.referenceNumber.replace(
        /\//g,
        '-',
      )}.pdf`;
      await this.filesService.uploadFile(pdfBuffer, key, 'application/pdf');
      return key;
    } catch (err) {
      this.logger.error(`PDF generation failed for ${data.referenceNumber}: ${err}`);
      throw err;
    } finally {
      if (browser) await browser.close();
    }
  }

  // ─── Number to words (Indian rupee format) ────────────────────────────────
  private numberToWords(amount: number): string {
    const ones = [
      '',
      'One',
      'Two',
      'Three',
      'Four',
      'Five',
      'Six',
      'Seven',
      'Eight',
      'Nine',
      'Ten',
      'Eleven',
      'Twelve',
      'Thirteen',
      'Fourteen',
      'Fifteen',
      'Sixteen',
      'Seventeen',
      'Eighteen',
      'Nineteen',
    ];
    const tens = [
      '',
      '',
      'Twenty',
      'Thirty',
      'Forty',
      'Fifty',
      'Sixty',
      'Seventy',
      'Eighty',
      'Ninety',
    ];

    const toWords = (n: number): string => {
      if (n === 0) return '';
      if (n < 20) return ones[n] + ' ';
      if (n < 100)
        return tens[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + ones[n % 10] + ' ' : ' ');
      return ones[Math.floor(n / 100)] + ' Hundred ' + (n % 100 !== 0 ? toWords(n % 100) : '');
    };

    const intPart = Math.floor(Math.abs(amount));
    const decPart = Math.round((Math.abs(amount) - intPart) * 100);

    let result = '';
    let n = intPart;

    if (n >= 10_000_000) {
      result += toWords(Math.floor(n / 10_000_000)).trim() + ' Crore ';
      n = n % 10_000_000;
    }
    if (n >= 100_000) {
      result += toWords(Math.floor(n / 100_000)).trim() + ' Lakh ';
      n = n % 100_000;
    }
    if (n >= 1_000) {
      result += toWords(Math.floor(n / 1_000)).trim() + ' Thousand ';
      n = n % 1_000;
    }
    result += toWords(n);

    result = result.trim() || 'Zero';

    if (decPart > 0) {
      result += ' and ' + toWords(decPart).trim() + ' Paise';
    }

    return result + ' Only';
  }

  private buildHtml(d: PaymentAdvicePdfData, logoBase64: string | null = null): string {
    const fmt = (n: number) =>
      new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        minimumFractionDigits: 2,
      }).format(n);

    const fmtN = (n: number) =>
      new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(n);

    const fmtDate = (v: Date | string | null | undefined) => {
      if (!v) return '-';
      return new Date(v).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    };

    const taxableAmount = Number(d.taxableAmount);
    const gstAmount = Number(d.gstAmount);
    const tdsAmount = Number(d.tdsDeductionAmount);
    const payHoldAmt = Number(d.paymentHoldAmount ?? 0);
    const gstHoldAmt = Number(d.gstHoldAmount ?? 0);

    // Gross = full invoice value (invoice taxable + invoice GST)
    const invTaxable = Number(d.invoiceTaxableAmount ?? taxableAmount);
    const invGst = Number((d as any).invoiceGstAmount ?? gstHoldAmt ?? gstAmount);
    const grossAmount = invTaxable + invGst;
    // Total Deduction = TDS only
    const totalDeduction = tdsAmount;
    // Net Amount = Gross − TDS (before holds; actual transfer shown in payment message)
    const netAmount = grossAmount - totalDeduction;

    const inWords = this.numberToWords(d.transferAmount);
    const isGstRelease = d.paymentType === 'GST_RELEASE';
    const gstRateText =
      d.gstPercentage !== null && d.gstPercentage !== undefined
        ? `${Number(d.gstPercentage)}%`
        : '-';

    // ── Left info column ─────────────────────────────────
    const leftRows: string[] = [];
    leftRows.push(
      `<tr><td class="lbl">Vendor Name</td><td class="sep">:</td><td class="val"><strong>${d.vendorName}</strong></td></tr>`,
    );
    if (d.vendorAddress)
      leftRows.push(
        `<tr><td class="lbl">Address</td><td class="sep">:</td><td class="val">${d.vendorAddress}</td></tr>`,
      );
    if (d.vendorCity)
      leftRows.push(
        `<tr><td class="lbl">City</td><td class="sep">:</td><td class="val">${d.vendorCity}</td></tr>`,
      );
    if (d.vendorGstNumber)
      leftRows.push(
        `<tr><td class="lbl">GST No.</td><td class="sep">:</td><td class="val">${d.vendorGstNumber}</td></tr>`,
      );
    if (d.vendorIfscCode)
      leftRows.push(
        `<tr><td class="lbl">Bank IFSC</td><td class="sep">:</td><td class="val">${d.vendorIfscCode}</td></tr>`,
      );
    if (d.vendorAccountNumber)
      leftRows.push(
        `<tr><td class="lbl">Bank A/c No.</td><td class="sep">:</td><td class="val">${d.vendorAccountNumber}</td></tr>`,
      );
    if (d.vendorAccountHolderName)
      leftRows.push(
        `<tr><td class="lbl">A/c Holder</td><td class="sep">:</td><td class="val">${d.vendorAccountHolderName}</td></tr>`,
      );

    // ── Right info column ────────────────────────────────
    const rightRows: string[] = [];
    rightRows.push(
      `<tr><td class="lbl">Document No.</td><td class="sep">:</td><td class="val"><strong>${d.referenceNumber}</strong></td></tr>`,
    );
    rightRows.push(
      `<tr><td class="lbl">Date</td><td class="sep">:</td><td class="val">${fmtDate(
        d.generatedAt,
      )}</td></tr>`,
    );
    rightRows.push(
      `<tr><td class="lbl">UTR No.</td><td class="sep">:</td><td class="val">${d.utrNumber}</td></tr>`,
    );
    if (d.poNumber)
      rightRows.push(
        `<tr><td class="lbl">PO Number</td><td class="sep">:</td><td class="val">${d.poNumber}</td></tr>`,
      );
    if (d.invoiceNumber)
      rightRows.push(
        `<tr><td class="lbl">Vendor Bill No.</td><td class="sep">:</td><td class="val">${d.invoiceNumber}</td></tr>`,
      );
    // An advance is paid against the PO, not a bill — so it names the advance in the bill's place.
    if (d.advanceNumber) {
      rightRows.push(
        `<tr><td class="lbl">Advance No.</td><td class="sep">:</td><td class="val">${d.advanceNumber}</td></tr>`,
      );
      rightRows.push(
        `<tr><td class="lbl">Payment Type</td><td class="sep">:</td><td class="val">Advance Payment</td></tr>`,
      );
    }
    if (isGstRelease) {
      rightRows.push(
        `<tr><td class="lbl">Payment Type</td><td class="sep">:</td><td class="val">GST Release</td></tr>`,
      );
    }
    rightRows.push(
      `<tr><td class="lbl">Site</td><td class="sep">:</td><td class="val">${d.siteName}</td></tr>`,
    );
    rightRows.push(
      `<tr><td class="lbl">Financial Year</td><td class="sep">:</td><td class="val">FY ${d.financialYear.slice(
        0,
        2,
      )}-${d.financialYear.slice(2)}</td></tr>`,
    );

    // ── Deduction Details table (legacy — only if TDS > 0 at book-payment level) ──
    const deductionTableHtml =
      tdsAmount > 0
        ? `
      <div class="section-label">Deduction Details</div>
      <table>
        <thead>
          <tr>
            <th>Invoice Reference</th>
            <th class="r">Gross Amount (Rs.)</th>
            <th>Deduction Remarks</th>
            <th class="r">TDS / TCS Amount (Rs.)</th>
            <th class="r">Deduction Amount (Rs.)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${d.invoiceNumber ?? d.advanceNumber ?? '-'}</td>
            <td class="r">${fmtN(grossAmount)}</td>
            <td>TDS Deduction</td>
            <td class="r">${fmtN(tdsAmount)}</td>
            <td class="r">${fmtN(tdsAmount)}</td>
          </tr>
        </tbody>
      </table>`
        : '';

    // ── Hold Details table + Remarks ─────────────────────
    const hasHold = gstHoldAmt > 0 || payHoldAmt > 0;
    let holdSection = '';
    if (hasHold) {
      const holdRows: string[] = [];
      const remarkLines: string[] = [];
      let serial = 1;

      if (gstHoldAmt > 0) {
        holdRows.push(
          `<tr><td>${serial}</td><td>GST Hold</td><td class="r">${fmtN(gstHoldAmt)}</td></tr>`,
        );
        remarkLines.push(`<p><strong>${serial}. GST Hold:</strong> ${GST_HOLD_REMARK}</p>`);
        serial++;
      }
      if (payHoldAmt > 0) {
        holdRows.push(
          `<tr><td>${serial}</td><td>Payment Hold</td><td class="r">${fmtN(payHoldAmt)}</td></tr>`,
        );
        if (d.paymentHoldReason) {
          remarkLines.push(
            `<p><strong>${serial}. Payment Hold:</strong> ${d.paymentHoldReason}</p>`,
          );
        }
      }

      holdSection = `
      <div class="section-label">Hold Details</div>
      <table>
        <thead>
          <tr>
            <th style="width:40px">S.No</th>
            <th>Hold Type</th>
            <th class="r">Amount (Rs.)</th>
          </tr>
        </thead>
        <tbody>${holdRows.join('')}</tbody>
      </table>
      <div class="remarks-block">
        <strong>Remarks:</strong>
        ${remarkLines.join('')}
      </div>`;
    }

    // ── Payment history ──────────────────────────────────
    const history = d.history;
    const historySection = history?.rows.length
      ? `
      <div class="section-label">Payment History — ${
        history.kind === 'ADVANCE' ? 'Advance' : 'Invoice'
      } ${history.documentNumber ?? ''}</div>
      <table>
        <thead>
          <tr>
            <th style="width:40px">S.No</th>
            <th>Date</th>
            <th>Particulars</th>
            <th>Reference / UTR</th>
            <th>Advice No.</th>
            <th class="r">Amount (Rs.)</th>
            <th class="r">Balance (Rs.)</th>
          </tr>
        </thead>
        <tbody>
          ${(() => {
            // The opening line is the starting balance, not a payment: no serial number and no
            // amount, so the Amount column only ever holds money that actually moved.
            let serial = 0;
            return history.rows
              .map((r) => {
                const cls = r.isOpening ? ' class="opening"' : r.isCurrent ? ' class="emph"' : '';
                const sno = r.isOpening ? '' : String(++serial);
                const amount = r.isOpening ? '-' : fmtN(r.amount);
                const balance = r.balance === null ? '-' : fmtN(r.balance);
                // This payment's own advice is the document being printed.
                const advice = r.adviceNumber ?? (r.isCurrent ? d.referenceNumber : null) ?? '-';
                return `<tr${cls}><td>${sno}</td><td>${fmtDate(r.date)}</td><td>${
                  r.particulars
                }</td><td>${
                  r.reference ?? '-'
                }</td><td>${advice}</td><td class="r">${amount}</td><td class="r">${balance}</td></tr>`;
              })
              .join('');
          })()}
        </tbody>
      </table>`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #000; background: #fff; }
  .page { padding: 28px 36px; }

  /* ── Header ──────────────────────────────────────────── */
  .header { border-bottom: 2px solid #000; padding-bottom: 10px; margin-bottom: 16px; }
  .header-top { display: flex; align-items: center; gap: 14px; }
  .header-logo { flex-shrink: 0; }
  .header-logo img { height: 60px; width: auto; object-fit: contain; }
  .header-details { flex: 1; }
  .header .company { font-size: 16px; font-weight: bold; text-transform: uppercase; letter-spacing: 0.5px; }
  .header .company-gst { font-size: 10px; color: #333; margin-top: 2px; }
  .header .doc-title { font-size: 13px; font-weight: bold; text-align: center; letter-spacing: 1px; margin-top: 8px; }

  /* ── Info block ──────────────────────────────────────── */
  .info-block { width: 100%; border-collapse: collapse; margin-bottom: 16px; border-bottom: 1px solid #ccc; }
  .info-block td { vertical-align: top; padding: 8px 10px; border: none; }
  .info-block .divider { border-left: 1px solid #ddd; width: 1px; padding: 0; border-top: none; border-bottom: none; border-right: none; }
  .info-cell table { width: 100%; border-collapse: collapse; }
  .info-cell table td { border: none; padding: 0 0 4px 0; vertical-align: top; }
  .info-cell table .lbl { white-space: nowrap; color: #555; padding-right: 6px; width: 110px; }
  .info-cell table .sep { padding: 0 4px 0 0; color: #555; }

  /* ── Body text ───────────────────────────────────────── */
  .greeting { margin-bottom: 10px; }
  .payment-msg { margin-bottom: 14px; line-height: 1.6; }
  .amount-highlight { font-weight: bold; }

  /* ── Section labels ──────────────────────────────────── */
  .section-label { font-weight: bold; font-size: 11px; margin-bottom: 4px; text-decoration: underline; }

  /* ── Tables ──────────────────────────────────────────── */
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 10px; }
  th { background: #e8e8e8; border: 1px solid #000; padding: 6px 8px; text-align: left; font-weight: bold; font-size: 10px; }
  th.r { text-align: right; }
  td { border: 1px solid #000; padding: 5px 8px; }
  td.r { text-align: right; }
  tr.emph td { font-weight: bold; background: #f3f3f3; }
  tr.opening td { font-style: italic; color: #333; background: #fafafa; border-bottom: 2px solid #000; }

  /* ── Remarks block ───────────────────────────────────── */
  .remarks-block { font-size: 10px; border: 1px solid #ddd; background: #fafafa; padding: 8px 10px; margin-bottom: 14px; line-height: 1.6; }
  .remarks-block p { margin-bottom: 6px; }
  .remarks-block p:last-child { margin-bottom: 0; }

  /* ── Footer ──────────────────────────────────────────── */
  .footer { margin-top: 24px; }
  .regards { margin-bottom: 36px; line-height: 1.8; }
  .system-note { text-align: center; font-size: 9px; color: #666; border-top: 1px solid #ccc; padding-top: 8px; margin-top: 16px; }
</style>
</head>
<body>
<div class="page">

  <!-- ── Header ─────────────────────────────────────────── -->
  <div class="header">
    <div class="header-top">
      ${logoBase64 ? `<div class="header-logo"><img src="${logoBase64}" alt="logo"/></div>` : ''}
      <div class="header-details">
        <div class="company">${PAYMENT_ADVICE_COMPANY_DETAILS.NAME}</div>
        <div class="company-gst">GSTIN: ${PAYMENT_ADVICE_COMPANY_DETAILS.GSTIN}</div>
      </div>
    </div>
    <div class="doc-title">PAYMENT ADVICE</div>
  </div>

  <!-- ── Info Block ─────────────────────────────────────── -->
  <table class="info-block">
    <tr>
      <td class="info-cell" style="width:49%">
        <table>${leftRows.join('')}</table>
      </td>
      <td class="divider"></td>
      <td class="info-cell" style="width:49%">
        <table>${rightRows.join('')}</table>
      </td>
    </tr>
  </table>

  <!-- ── Greeting & Payment Message ────────────────────── -->
  <div class="greeting">Dear SIR / MADAM,</div>
  <div class="payment-msg">
    ${
      isGstRelease
        ? `This is to inform you that the GST withheld on the invoice below has been released for`
        : `This is to inform you that payment has been released for`
    }
    <span class="amount-highlight">${fmt(d.transferAmount)}</span>
    (${inWords}).
  </div>

  ${
    isGstRelease
      ? `
  <!-- ── GST Release Summary ───────────────────────────── -->
  <div class="section-label">GST Release Summary</div>
  <table>
    <thead>
      <tr>
        <th>Invoice Reference</th>
        <th>Invoice Date</th>
        <th class="r">Taxable Amount (Rs.)</th>
        <th class="r">GST Rate</th>
        <th class="r">GST Released (Rs.)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${d.invoiceNumber ?? '-'}</td>
        <td>${fmtDate(d.invoiceDate)}</td>
        <td class="r">${fmtN(taxableAmount)}</td>
        <td class="r">${gstRateText}</td>
        <td class="r">${fmtN(d.transferAmount)}</td>
      </tr>
    </tbody>
  </table>`
      : `
  <!-- ── Invoice Summary ───────────────────────────────── -->
  <div class="section-label">Invoice Summary</div>
  <table>
    <thead>
      <tr>
        <th>Invoice Reference</th>
        <th>Invoice Date</th>
        <th class="r">Gross Amount (Rs.)</th>
        <th class="r">Total Deduction (Rs.)</th>
        <th class="r">Amount to be Paid (Rs.)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${d.invoiceNumber ?? d.advanceNumber ?? '-'}</td>
        <td>${fmtDate(d.invoiceDate)}</td>
        <td class="r">${fmtN(grossAmount)}</td>
        <td class="r">${fmtN(totalDeduction)}</td>
        <td class="r">${fmtN(netAmount)}</td>
      </tr>
    </tbody>
  </table>

  ${deductionTableHtml}

  ${holdSection}`
  }

  ${historySection}

  <!-- ── Footer ─────────────────────────────────────────── -->
  <div class="footer">
    <div class="regards">
      Thanks and Regards,<br/>
      <strong>${PAYMENT_ADVICE_COMPANY_DETAILS.NAME}</strong>
    </div>
  </div>

  <div class="system-note">
    This is a system generated document &nbsp;|&nbsp; Reference: ${
      d.referenceNumber
    } &nbsp;|&nbsp; Generated: ${fmtDate(d.generatedAt)}
  </div>

</div>
</body>
</html>`;
  }
}
