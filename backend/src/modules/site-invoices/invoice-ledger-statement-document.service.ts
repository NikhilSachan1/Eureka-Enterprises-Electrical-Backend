import { Injectable } from '@nestjs/common';
import { PartyType } from 'src/modules/common/financials/financial.constants';
import { PAYMENT_ADVICE_COMPANY_DETAILS } from 'src/utils/master-constants/master-constants';
import { InvoiceLedgerDocumentService } from './invoice-ledger-document.service';
import { LedgerDocumentFile } from './types/invoice-ledger-pdf.types';
import {
  LedgerStatementDocumentData,
  LedgerStatementDocumentRow,
  LedgerStatementEntry,
} from './types/invoice-ledger-statement.types';
import { LEDGER_DOCUMENT_CSS } from './constants/invoice-ledger-document.styles';
import { LEDGER_INTERACTIVE_CSS } from './constants/invoice-ledger-interactive.constants';
import {
  LEDGER_STATEMENT_DOCUMENT_CSS,
  LEDGER_STATEMENT_INTERACTIVE_SCRIPT,
  LEDGER_STATEMENT_TYPE_ORDER,
} from './constants/invoice-ledger-statement-document.constants';

/** Narration details of a statement entry, as the statement query builds them. */
interface StatementInfo {
  basic?: number;
  gst?: number;
  gstPercentage?: number | null;
  gstType?: string;
  isGstHold?: boolean;
  poNumber?: string | null;
  released?: boolean;
  bank?: string | null;
  against?: {
    ref: string | null;
    amount: number;
    po?: string | null;
    basic?: number;
    tdsPercentage?: number | null;
  }[];
  sites?: StatementSite[];
  siteName?: string;
  siteCity?: string | null;
  siteState?: string | null;
  companyName?: string | null;
}

interface StatementSite {
  siteName?: string;
  siteCity?: string | null;
  siteState?: string | null;
  companyName?: string | null;
}

/**
 * Contractor / vendor account statement (Marg / Tally style) as a document, the same two forms as
 * the invoice-wise ledger export:
 *  - PDF (landscape A4): company header, opening / debit / credit / closing, entries by voucher
 *    type, and every entry in date order with the running Dr / Cr balance, then the signatory.
 *  - Interactive file (one HTML file): the same document plus a filter bar (financial year,
 *    quarter, voucher type, date, search). Period filters move the opening and closing to the
 *    chosen window; voucher type and search only narrow the entries listed.
 * Debit and credit are on the party's side as the page shows them: a vendor is a creditor (bills
 * credit the account), a contractor a debtor (bills debit it).
 */
@Injectable()
export class InvoiceLedgerStatementDocumentService {
  constructor(private readonly ledgerDocument: InvoiceLedgerDocumentService) {}

  async generatePdf(data: LedgerStatementDocumentData): Promise<LedgerDocumentFile> {
    const html = this.buildHtml(data, await this.ledgerDocument.logo(), false);
    return this.ledgerDocument.renderPdf(
      html,
      `${this.side(data)} account statement`,
      data.generatedAt,
      this.fileName(data, 'pdf'),
    );
  }

  async generateInteractive(data: LedgerStatementDocumentData): Promise<LedgerDocumentFile> {
    const html = this.buildHtml(data, await this.ledgerDocument.logo(), true);
    return {
      buffer: Buffer.from(html, 'utf8'),
      fileName: this.fileName(data, 'html'),
      contentType: 'text/html; charset=utf-8',
    };
  }

  // ─── Formatting ───

  private side(data: LedgerStatementDocumentData): 'contractor' | 'vendor' {
    return data.partyType === PartyType.SALE ? 'contractor' : 'vendor';
  }

  private isVendor(data: LedgerStatementDocumentData): boolean {
    return data.partyType !== PartyType.SALE;
  }

  /** e.g. "vendor-statement-2026-12-23.html". */
  private fileName(data: LedgerStatementDocumentData, extension: 'pdf' | 'html'): string {
    return `${this.side(data)}-statement-${data.generatedAt
      .toISOString()
      .slice(0, 10)}.${extension}`;
  }

  private esc(s: unknown): string {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** Escaped, with break points after / - _ so codes like "EE/26-27/004" wrap at a separator. */
  private code(s: unknown): string {
    return this.esc(s ?? '—').replace(/([/\-_])/g, '$1<wbr>');
  }

  private amount(n: number): string {
    return Number(n ?? 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  private money(n: number): string {
    return `₹${this.amount(n)}`;
  }

  private fmtDate(v: Date | string | null | undefined): string {
    if (!v) return '—';
    const d = typeof v === 'string' ? new Date(`${v.slice(0, 10)}T00:00:00`) : v;
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  /** "Dr" / "Cr" for a signed balance (positive = still owed); blank when settled. */
  private balanceSide(balance: number, isVendor: boolean): string {
    if (Math.abs(balance) < 0.005) return '';
    return balance > 0 === isVendor ? 'Cr' : 'Dr';
  }

  /** "₹1,200.00 Cr". */
  private balanceText(balance: number, isVendor: boolean): string {
    const side = this.balanceSide(balance, isVendor);
    return `${this.money(Math.abs(balance))}${side ? ` ${side}` : ''}`;
  }

  /** Indian FY of a date: 2026-02-10 → "2025-26". */
  private financialYear(date: string): string {
    const year = Number(date.slice(0, 4));
    const start = Number(date.slice(5, 7)) >= 4 ? year : year - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
  }

  /** FY quarter of a date: Apr–Jun Q1 … Jan–Mar Q4. */
  private quarter(date: string): string {
    const month = Number(date.slice(5, 7));
    return `Q${Math.floor(((month + 8) % 12) / 3) + 1}`;
  }

  /** "idfc_first_bank" → "IDFC First Bank"; short words (sbi, rbl, hdfc) are upper-cased. */
  private bankLabel(bank: string | null | undefined): string {
    if (!bank) return '';
    return bank
      .split(/[_\s]+/)
      .filter(Boolean)
      .map((w) => (w.length <= 4 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
      .join(' ');
  }

  // ─── Rows ───

  /** A voucher's transfers, summed per bill and PO (one bill can get two transfers in one voucher). */
  private allocationsOf(info: StatementInfo): LedgerStatementDocumentRow['allocations'] {
    const totals = new Map<string, { label: string; amount: number; po: string | null }>();
    for (const part of info.against ?? []) {
      const label = part.ref ?? 'On account';
      const key = `${label}|${part.po ?? ''}`;
      const line = totals.get(key) ?? { label, amount: 0, po: part.po ?? null };
      line.amount += Number(part.amount) || 0;
      totals.set(key, line);
    }
    return [...totals.values()];
  }

  /** Client and project: one for a bill or TDS line, one per project for a payment. */
  private workspacesOf(info: StatementInfo): LedgerStatementDocumentRow['workspaces'] {
    const sites: StatementSite[] = info.sites?.length ? info.sites : [info];
    const seen = new Set<string>();
    return sites.flatMap((site) => {
      const projectName = site.siteName?.trim();
      if (!projectName || seen.has(projectName)) return [];
      seen.add(projectName);
      return [
        {
          companyName: site.companyName ?? '—',
          projectName,
          location: [site.siteCity, site.siteState].filter(Boolean).join(', '),
        },
      ];
    });
  }

  /** A bill's GST: IGST whole, or CGST and SGST at half the rate each (SGST takes the odd paisa). */
  private gstLines(info: StatementInfo): LedgerStatementDocumentRow['figures'] {
    const gst = Number(info.gst) || 0;
    if (!gst) return [];
    const rate = Number(info.gstPercentage) || 0;
    if (info.gstType === 'IGST') {
      return [{ sign: '+', label: `IGST${rate ? ` @ ${rate}%` : ''}`, amount: gst }];
    }
    const half = rate ? ` @ ${rate / 2}%` : '';
    const cgst = Math.round((gst / 2) * 100) / 100;
    return [
      { sign: '+', label: `CGST${half}`, amount: cgst },
      { sign: '+', label: `SGST${half}`, amount: Math.round((gst - cgst) * 100) / 100 },
    ];
  }

  /** Invoice number for a bill, UTR for a payment, the challan for a released TDS journal. */
  private voucherNoOf(entry: LedgerStatementEntry, info: StatementInfo): string {
    const ref = entry.ref ?? '—';
    switch (entry.kind) {
      case 'PAYMENT':
      case 'GST':
      case 'REFUND':
        return `UTR ${ref}`;
      case 'LOSS':
        return `Advance ${ref}`;
      case 'TDS':
        return info.released ? `Challan ${ref}` : ref;
      default:
        return ref;
    }
  }

  /** Particulars, voucher type and the lines drawn under the particulars; same as the page. */
  private describe(
    entry: LedgerStatementEntry,
    info: StatementInfo,
    isVendor: boolean,
  ): Pick<
    LedgerStatementDocumentRow,
    'particulars' | 'figures' | 'allocations' | 'notes' | 'voucherType' | 'voucherTone'
  > {
    switch (entry.kind) {
      case 'BILL': {
        const basic = Number(info.basic) || 0;
        const gst = Number(info.gst) || 0;
        return {
          particulars: isVendor ? 'Purchase bill' : 'Sales bill',
          figures: [
            { sign: '', label: 'Basic value', amount: basic },
            ...this.gstLines(info),
            { sign: '=', label: 'Gross bill', amount: Math.round((basic + gst) * 100) / 100 },
          ],
          allocations: [],
          notes: info.isGstHold && gst ? ['GST on hold'] : [],
          voucherType: isVendor ? 'Purchase' : 'Sales',
          voucherTone: 'bill',
        };
      }
      case 'TDS': {
        const bills = info.against ?? [];
        const [only] = bills;
        const rate = Number(only?.tdsPercentage) || 0;
        return {
          particulars: info.released ? 'TDS released' : 'TDS deducted',
          figures:
            bills.length === 1
              ? [
                  { sign: '', label: 'On basic value', amount: Number(only.basic) || 0 },
                  { sign: '=', label: rate ? `TDS @ ${rate}%` : 'TDS', amount: entry.amountOut },
                ]
              : [],
          allocations: bills.length > 1 ? this.allocationsOf(info) : [],
          notes: info.released ? [] : ['Not released yet: on the bill date'],
          voucherType: 'TDS journal',
          voucherTone: 'tds',
        };
      }
      case 'GST':
        return {
          particulars: this.bankLabel(info.bank) || 'Bank',
          figures: [],
          allocations: this.allocationsOf(info),
          notes: [isVendor ? 'Held GST released' : 'GST received'],
          voucherType: isVendor ? 'GST release' : 'GST receipt',
          voucherTone: 'gst',
        };
      case 'REFUND':
        return {
          particulars: this.bankLabel(info.bank) || 'Bank',
          figures: [],
          allocations: this.allocationsOf(info),
          notes: [
            isVendor ? 'Advance refunded by the vendor' : 'Advance refunded to the contractor',
          ],
          voucherType: isVendor ? 'Refund receipt' : 'Refund payment',
          voucherTone: 'payment',
        };
      case 'LOSS':
        return {
          particulars: isVendor ? 'Advance loss (not recovered)' : 'Advance retained',
          figures: [],
          allocations: this.allocationsOf(info),
          notes: [
            isVendor
              ? 'Advance balance that will not come back'
              : 'Contractor advance balance kept by us',
          ],
          voucherType: isVendor ? 'Loss journal' : 'Retained journal',
          voucherTone: 'gst',
        };
      default:
        return {
          particulars: this.bankLabel(info.bank) || 'Bank',
          figures: [],
          allocations: this.allocationsOf(info),
          notes: [],
          voucherType: isVendor ? 'Payment' : 'Receipt',
          voucherTone: 'payment',
        };
    }
  }

  private toRow(entry: LedgerStatementEntry, isVendor: boolean): LedgerStatementDocumentRow {
    const info = entry.info as StatementInfo;
    return {
      date: entry.date,
      financialYear: this.financialYear(entry.date),
      quarter: this.quarter(entry.date),
      party: entry.party ?? '—',
      ...this.describe(entry, info, isVendor),
      workspaces: this.workspacesOf(info),
      // A bill's PO; a one-bill TDS journal takes its bill's (several are shown per bill).
      poNumber: info.poNumber ?? (info.against?.length === 1 ? info.against[0].po ?? null : null),
      voucherNo: this.voucherNoOf(entry, info),
      debit: isVendor ? entry.amountOut : entry.amountIn,
      credit: isVendor ? entry.amountIn : entry.amountOut,
      balance: entry.balance,
      balanceBefore: Math.round((entry.balance - entry.amountIn + entry.amountOut) * 100) / 100,
    };
  }

  // ─── HTML ───

  /** "purchase-bill" style key for a voucher type, used by the interactive file's counters. */
  private typeKey(voucherType: string): string {
    return voucherType.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  }

  private entryRow(r: LedgerStatementDocumentRow, idx: number, isVendor: boolean): string {
    const figures = r.figures.length
      ? `<dl class="st-break">${r.figures
          .map(
            (f) =>
              `<div class="${f.sign === '=' ? 'tot' : ''}"><dt><b>${this.esc(f.sign)}</b>${this.esc(
                f.label,
              )}</dt><dd>${this.amount(f.amount)}</dd></div>`,
          )
          .join('')}</dl>`
      : '';
    const allocations = r.allocations.length
      ? `<ul class="st-alloc">${r.allocations
          .map(
            (a) =>
              `<li><span>${this.code(a.label)}${
                a.po ? ` <i class="st-po">PO ${this.code(a.po)}</i>` : ''
              }</span><span class="a">${this.amount(a.amount)}</span></li>`,
          )
          .join('')}</ul>`
      : '';
    const notes = r.notes.length ? `<div class="muted">${this.esc(r.notes.join(' · '))}</div>` : '';
    const workspaces = r.workspaces.length
      ? r.workspaces
          .map(
            (w) =>
              `<div class="st-ws"><div class="strong">${this.esc(
                w.companyName,
              )}</div><div>${this.esc(w.projectName)}</div>${
                w.location ? `<div class="muted">${this.esc(w.location)}</div>` : ''
              }</div>`,
          )
          .join('')
      : '<span class="zero">—</span>';
    const side = this.balanceSide(r.balance, isVendor);

    // What the interactive file's filters and totals read.
    const search = [
      r.voucherNo,
      r.party,
      r.poNumber,
      r.particulars,
      ...r.allocations.map((a) => `${a.label} ${a.po ?? ''}`),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    const dataAttrs = [
      ['date', r.date],
      ['fy', r.financialYear],
      ['q', r.quarter],
      ['type', r.voucherType],
      ['tkey', this.typeKey(r.voucherType)],
      ['text', search],
      ['dr', r.debit],
      ['cr', r.credit],
      ['bal', r.balance],
      ['prev', r.balanceBefore],
    ]
      .map(([k, v]) => `data-${k}="${this.esc(v)}"`)
      .join(' ');

    return `
      <tr data-row ${dataAttrs}>
        <td class="c sno">${idx + 1}</td>
        <td><div class="nowrap">${this.fmtDate(r.date)}</div><div class="qtr">${this.esc(
      r.financialYear,
    )} · ${this.esc(r.quarter)}</div></td>
        <td class="party">${this.esc(r.party)}</td>
        <td>${workspaces}</td>
        <td>
          <div class="st-title">${this.esc(r.particulars)}</div>
          ${r.poNumber ? `<span class="st-po">PO ${this.code(r.poNumber)}</span>` : ''}
          ${figures}${allocations}${notes}
        </td>
        <td class="c"><span class="st-badge st-${r.voucherTone}">${this.esc(
      r.voucherType,
    )}</span></td>
        <td class="inv">${this.code(r.voucherNo)}</td>
        <td class="r s-out">${
          r.debit ? `<span class="t-out">${this.amount(r.debit)}</span>` : ''
        }</td>
        <td class="r s-rcv">${
          r.credit ? `<span class="t-rcv">${this.amount(r.credit)}</span>` : ''
        }</td>
        <td class="r st-bal">${this.amount(Math.abs(r.balance))}${
      side ? ` <b class="st-side st-side-${side.toLowerCase()}">${side}</b>` : ''
    }</td>
      </tr>`;
  }

  /** Opening, debit, credit and closing for the period; the interactive file moves them. */
  private summaryBlock(
    data: LedgerStatementDocumentData,
    debit: number,
    credit: number,
    interactive: boolean,
  ): string {
    const s = data.statement;
    const isVendor = this.isVendor(data);
    const from = s.from ? this.fmtDate(s.from) : null;
    const to = s.to ? this.fmtDate(s.to) : this.fmtDate(data.generatedAt);
    const period = from ? `${from} – ${to}` : `From the beginning – ${to}`;

    const box = (
      sign: string,
      label: string,
      key: string,
      value: string,
      hint: string,
      tone: string,
    ) => `
      <div class="bal-box bal-${tone}">
        ${sign ? `<div class="bal-sign">${sign}</div>` : ''}
        <div>
          <div class="bal-label">${this.esc(label)}</div>
          <div class="bal-value" data-k="${key}">${value}</div>
          <div class="bal-hint" data-k="${key}-hint">${this.esc(hint)}</div>
        </div>
      </div>`;

    // What adds to the balance owed comes first: bills — a vendor's are credits, a contractor's
    // debits. So it reads opening + bills − settlements = closing on either side.
    const debitBox = (sign: string) =>
      box(sign, 'Debit', 's-dr', this.money(debit), 'total of the entries listed', 'bill');
    const creditBox = (sign: string) =>
      box(sign, 'Credit', 's-cr', this.money(credit), 'total of the entries listed', 'paid');
    const adds = isVendor ? creditBox('+') : debitBox('+');
    const settles = isVendor ? debitBox('−') : creditBox('−');

    const meaning = isVendor
      ? 'Cr = payable to the vendor · Dr = advance paid to the vendor. Bills are credited; payments, TDS and GST released are debited.'
      : 'Dr = receivable from the contractor · Cr = received in advance. Bills are debited; receipts, TDS and GST received are credited.';
    const scope = interactive
      ? ' Financial year, quarter and dates move the opening and closing; voucher type and search only narrow the entries listed.'
      : ' Party, company, project and period filters apply; payment status and search do not.';

    return `
  <div class="balance">
    <div class="bal-head"><span>Account summary</span><span class="bal-period" data-k="s-period">${this.esc(
      period,
    )}</span></div>
    <div class="bal-row">
      ${box(
        '',
        'Opening balance',
        's-open',
        this.balanceText(s.opening, isVendor),
        from ? `as on ${from}` : 'nothing before the period',
        'open',
      )}
      ${adds}
      ${settles}
      ${box(
        '=',
        'Closing balance',
        's-close',
        this.balanceText(s.closing, isVendor),
        `as on ${to}`,
        'close',
      )}
    </div>
    <div class="bal-note">${this.esc(meaning + scope)}</div>
    <div class="bal-note st-narrow" data-k="s-narrow" style="display:none">Voucher type or search is narrowing the entries, so opening + ${
      isVendor ? 'credit − debit' : 'debit − credit'
    } does not add up to the closing.</div>
  </div>`;
  }

  /** How many entries of each voucher type and their value; the interactive file recounts it. */
  private typeBand(rows: LedgerStatementDocumentRow[]): string {
    const groups = new Map<string, { tone: string; count: number; total: number }>();
    for (const r of rows) {
      const g = groups.get(r.voucherType) ?? { tone: r.voucherTone, count: 0, total: 0 };
      g.count++;
      g.total += r.debit + r.credit;
      groups.set(r.voucherType, g);
    }
    const order = (t: string) => {
      const i = LEDGER_STATEMENT_TYPE_ORDER.indexOf(t);
      return i < 0 ? LEDGER_STATEMENT_TYPE_ORDER.length : i;
    };
    const chips = [...groups.entries()]
      .sort(([a], [b]) => order(a) - order(b))
      .map(([type, g]) => {
        const key = this.typeKey(type);
        return `
        <div class="st-chip st-${g.tone}" data-chip="${key}">
          <span class="st-chip-label">${this.esc(type)}</span>
          <b data-k="type-count-${key}">${g.count}</b>
          <small data-k="type-amt-${key}">${this.money(g.total)}</small>
        </div>`;
      })
      .join('');
    return `
    <div class="st-band">
      <div class="sb-total"><small>Entries</small><b data-k="band-total">${rows.length}</b></div>
      <div class="st-chips">${chips}</div>
    </div>`;
  }

  /** Filter bar of the interactive file: its filters, plus reset and print. */
  private filterBar(total: number): string {
    return `
  <div class="ix-bar no-print">
    <div class="ix-field"><label for="f-fy">Financial year</label><select id="f-fy"><option value="">All years</option></select></div>
    <div class="ix-field"><label for="f-qtr">Quarter</label><select id="f-qtr" title="Pick a financial year first"><option value="">All quarters</option></select></div>
    <div class="ix-field"><label for="f-type">Voucher type</label><select id="f-type"><option value="">All types</option></select></div>
    <div class="ix-field"><label for="f-text">Search</label><input type="search" id="f-text" placeholder="Vch no., party, PO, bill" autocomplete="off"/></div>
    <div class="ix-field"><label for="f-from">Date from</label><input type="date" id="f-from"/></div>
    <div class="ix-field"><label for="f-to">Date to</label><input type="date" id="f-to"/></div>
    <div class="ix-actions">
      <span class="ix-shown" data-k="ix-shown">Showing ${total} of ${total} entries</span>
      <button type="button" class="ix-btn" id="f-reset">Reset</button>
      <button type="button" class="ix-btn primary" id="f-print">Print / Save PDF</button>
    </div>
    <div class="ix-note">Filters narrow the ${total} entries exported from the portal; the running balance of each entry is the account's and never changes.</div>
  </div>`;
  }

  private buildHtml(
    data: LedgerStatementDocumentData,
    logoBase64: string | null,
    interactive: boolean,
  ): string {
    const isVendor = this.isVendor(data);
    const s = data.statement;
    const title = isVendor ? 'VENDOR ACCOUNT STATEMENT' : 'CONTRACTOR ACCOUNT STATEMENT';
    const partyLabel = isVendor ? 'Vendor' : 'Contractor';
    const rows = s.records.map((e) => this.toRow(e, isVendor));
    const debit = rows.reduce((t, r) => t + r.debit, 0);
    const credit = rows.reduce((t, r) => t + r.credit, 0);

    const weights = [3, 7, 11, 13, 23, 7, 9, 8.5, 8.5, 10];
    const weightSum = weights.reduce((t, w) => t + w, 0);
    const colgroup = `<colgroup>${weights
      .map((w) => `<col style="width:${((w / weightSum) * 100).toFixed(2)}%"/>`)
      .join('')}</colgroup>`;

    const balanceCell = (key: string, balance: number) => {
      const side = this.balanceSide(balance, isVendor);
      return `<td class="r st-bal" data-k="${key}">${this.amount(Math.abs(balance))}${
        side ? ` <b class="st-side st-side-${side.toLowerCase()}">${side}</b>` : ''
      }</td>`;
    };
    const fromText = s.from ? `as on ${this.fmtDate(s.from)}` : 'start of the account';
    const toText = `as on ${this.fmtDate(s.to ?? data.generatedAt)}`;

    const company = PAYMENT_ADVICE_COMPANY_DETAILS;
    const docTitle = `${partyLabel} Account Statement · ${company.NAME}`;

    const table = `
  <table class="items st-items">
    ${colgroup}
    <thead>
      <tr>
        <th class="c">#</th>
        <th>Date</th>
        <th>${partyLabel}</th>
        <th>Client / Project</th>
        <th>Particulars</th>
        <th class="c">Vch type</th>
        <th>Vch no.</th>
        <th class="r s-out">Debit</th>
        <th class="r s-rcv">Credit</th>
        <th class="r">Balance</th>
      </tr>
    </thead>
    <tbody>
      <tr class="st-edge">
        <td colspan="9" class="r">Opening balance <span class="muted" data-k="open-date">${this.esc(
          fromText,
        )}</span></td>
        ${balanceCell('open-bal', s.opening)}
      </tr>
      ${rows.map((r, i) => this.entryRow(r, i, isVendor)).join('')}
      ${
        interactive
          ? `<tr id="ix-empty" style="display:none"><td colspan="${weights.length}" class="c muted">No entries match these filters.</td></tr>`
          : ''
      }
      <tr class="total-row">
        <td colspan="7" class="r" data-k="t-label">Total · ${rows.length} ${
      rows.length === 1 ? 'entry' : 'entries'
    }</td>
        <td class="r" data-k="t-dr">${this.amount(debit)}</td>
        <td class="r" data-k="t-cr">${this.amount(credit)}</td>
        <td></td>
      </tr>
      <tr class="st-edge">
        <td colspan="9" class="r">Closing balance <span class="muted" data-k="close-date">${this.esc(
          toText,
        )}</span></td>
        ${balanceCell('close-bal', s.closing)}
      </tr>
    </tbody>
  </table>`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
${interactive ? '<meta name="viewport" content="width=device-width, initial-scale=1"/>' : ''}
<title>${this.esc(docTitle)}</title>
<style>
${LEDGER_DOCUMENT_CSS}
${LEDGER_STATEMENT_DOCUMENT_CSS}
${interactive ? LEDGER_INTERACTIVE_CSS : ''}
</style>
</head>
<body>
<div class="page" data-side="${isVendor ? 'vendor' : 'contractor'}" data-opening="${
      s.opening
    }" data-from="${this.esc(s.from ?? '')}" data-to="${this.esc(s.to ?? '')}">

  <div class="header">
    ${logoBase64 ? `<div class="header-logo"><img src="${logoBase64}" alt="logo"/></div>` : ''}
    <div class="header-details">
      <div class="company">${this.esc(company.NAME)}</div>
      <div class="company-sub">${this.esc(company.FULL_ADDRESS)}, ${this.esc(
      company.ADDRESS.CITY,
    )}, ${this.esc(company.ADDRESS.STATE)} ${this.esc(company.ADDRESS.PINCODE)}</div>
      <div class="company-sub">GSTIN: ${this.esc(company.GSTIN)}</div>
    </div>
    <div class="doc-badge">
      <div class="doc-title">${title}</div>
      <div class="doc-sub">Marg / Tally style · running Dr / Cr balance</div>
    </div>
  </div>

  ${interactive ? this.filterBar(rows.length) : ''}
  ${this.summaryBlock(data, debit, credit, interactive)}
  ${this.typeBand(rows)}

  <div class="section-label">${partyLabel} account <span>Amounts in ₹ · oldest first</span></div>
  ${interactive ? `<div class="table-scroll">${table}</div>` : table}

  <div class="sign-wrap">
    <div class="sign-box">
      <div class="for">For ${this.esc(company.NAME)}</div>
      <div class="space"></div>
      <div class="line">Authorised Signatory</div>
    </div>
  </div>
  <div class="disclaimer">This is a system generated statement. Please report any discrepancy within 7 days of receipt.</div>
  ${
    interactive
      ? `<div class="ix-footer">${this.esc(company.NAME)} · System generated ${this.side(
          data,
        )} account statement · Exported ${this.fmtDate(data.generatedAt)}</div>`
      : ''
  }

</div>
${interactive ? `<script>${LEDGER_STATEMENT_INTERACTIVE_SCRIPT}</script>` : ''}
</body>
</html>`;
  }
}
