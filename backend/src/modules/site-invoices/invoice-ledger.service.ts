import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  FinancialApprovalStatus,
  PartyType,
} from 'src/modules/common/financials/financial.constants';
import { resolveReadableSiteFilter } from 'src/modules/common/financials/site-access.helper';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import { GetInvoiceLedgerDto } from './dto/get-invoice-ledger.dto';
import {
  LEDGER_AMOUNT_FIELDS as AMOUNT_FIELDS,
  LEDGER_EXPORT_MAX_ROWS,
  LEDGER_EXPORT_MESSAGES,
  LedgerExportFormat,
  LEDGER_SORT_COLUMNS,
  LEDGER_QUARTER_MONTHS,
} from './constants/invoice-ledger.constants';
import { LedgerBalance, LedgerBalancePeriod } from './types/invoice-ledger-balance.types';
import { InvoiceLedgerDocumentService } from './invoice-ledger-document.service';
import { LedgerPdfRow } from './types/invoice-ledger-pdf.types';
import {
  invoiceLedgerBalanceQuery,
  invoiceLedgerPageQuery,
  invoiceLedgerSummaryQuery,
} from './queries/invoice-ledger.queries';
import { roundInr } from 'src/modules/common/financials/amount-format.helper';

/** pg returns NUMERIC as a string; the API sends numbers rounded to paise. */
const toAmount = (value: unknown): number => roundInr(Number(value ?? 0) || 0);

/**
 * Invoice ledger for one side: contractor (SALE) or vendor (PURCHASE). Each row is an invoice with
 * its tax split, TDS, what has been paid against it (with the transfer dates) and what is still
 * outstanding — the shape of a CA reconciliation statement. Totals cover every matching row.
 */
@Injectable()
export class InvoiceLedgerService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly documentService: InvoiceLedgerDocumentService,
  ) {}

  /** `partyType` comes from the route (contractor / vendor ledger), never from the query. */
  async getLedger(
    query: GetInvoiceLedgerDto,
    partyType: PartyType,
    userId: string,
    activeRole?: string,
  ) {
    const { page = DefaultPaginationValues.PAGE, pageSize = DefaultPaginationValues.PAGE_SIZE } =
      query;

    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      query.siteId,
    );
    if (siteIds?.length === 0) {
      return {
        records: [],
        totalRecords: 0,
        totals: this.mapTotals(undefined),
        balance: this.emptyBalance(this.resolveBalancePeriod(query)),
        insights: {
          byMonth: [],
          topParties: [],
          statusMix: [],
          ageing: [],
          oldestOutstandingDays: null,
        },
      };
    }

    const [{ rows, summary }, balance] = await Promise.all([
      this.runLedgerQueries(query, partyType, siteIds, pageSize, (page - 1) * pageSize),
      this.getBalance(query, partyType, siteIds),
    ]);
    const totals = summary?.totals as Record<string, unknown> | undefined;

    return {
      records: rows.map((row: Record<string, unknown>) => this.mapRow(row)),
      totalRecords: Number(totals?.totalRecords ?? 0),
      totals: this.mapTotals(totals),
      balance,
      insights: {
        byMonth: (summary?.byMonth ?? []).map((m: Record<string, unknown>) => ({
          month: m.month as string,
          billed: toAmount(m.billed),
          outstanding: toAmount(m.outstanding),
        })),
        topParties: (summary?.topParties ?? []).map((p: Record<string, unknown>) => ({
          partyName: p.partyName as string,
          count: Number(p.count),
          outstanding: toAmount(p.outstanding),
        })),
        statusMix: (summary?.statusMix ?? []).map((s: Record<string, unknown>) => ({
          status: s.status as string,
          count: Number(s.count),
          gross: toAmount(s.gross),
          outstanding: toAmount(s.outstanding),
        })),
        ageing: (summary?.ageing ?? []).map((a: Record<string, unknown>) => ({
          bucket: a.bucket as string,
          count: Number(a.count),
          outstanding: toAmount(a.outstanding),
        })),
        oldestOutstandingDays:
          summary?.oldestOutstandingDays === null || summary?.oldestOutstandingDays === undefined
            ? null
            : Number(summary.oldestOutstandingDays),
      },
    };
  }

  /**
   * The ledger exported as a document: every invoice matching the same filters as the page (no
   * paging), with the totals, as a PDF or as an interactive file. Returns the built file; the
   * controller sends it straight to the browser.
   */
  async exportLedger(
    query: GetInvoiceLedgerDto,
    partyType: PartyType,
    format: LedgerExportFormat,
    userId: string,
    activeRole?: string,
  ) {
    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      query.siteId,
    );
    if (siteIds?.length === 0) throw new BadRequestException(LEDGER_EXPORT_MESSAGES.NO_ROWS);

    // One row past the cap tells "too many" apart from "exactly the cap".
    const [{ rows, summary }, balance] = await Promise.all([
      this.runLedgerQueries(query, partyType, siteIds, LEDGER_EXPORT_MAX_ROWS + 1, 0),
      this.getBalance(query, partyType, siteIds),
    ]);
    if (!rows.length) throw new BadRequestException(LEDGER_EXPORT_MESSAGES.NO_ROWS);
    if (rows.length > LEDGER_EXPORT_MAX_ROWS) {
      throw new BadRequestException(LEDGER_EXPORT_MESSAGES.TOO_MANY_ROWS);
    }

    const data = {
      partyType,
      rows: rows.map((row: Record<string, unknown>) => this.mapRow(row)) as LedgerPdfRow[],
      totals: this.mapTotals(summary?.totals),
      balance,
      generatedAt: new Date(),
    };
    return format === LedgerExportFormat.INTERACTIVE
      ? await this.documentService.generateInteractive(data)
      : await this.documentService.generatePdf(data);
  }

  /** One page of ledger rows (in the requested order) and the summary over every matching row. */
  private async runLedgerQueries(
    query: GetInvoiceLedgerDto,
    partyType: PartyType,
    siteIds: string[] | null,
    limitRows: number,
    offsetRows: number,
  ) {
    const params: unknown[] = [];
    const bind = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };

    const where = this.buildInvoiceWhere(query, partyType, siteIds, bind);
    const ledgerWhere = this.buildLedgerWhere(query, bind);
    // Replacer functions, so `$n` placeholders are never read as replacement patterns.
    const fill = (sql: string) =>
      sql.replace('{where}', () => where).replace('{ledgerWhere}', () => ledgerWhere);

    const summaryParams = [...params];
    const orderBy = this.buildOrderBy(query);
    const limit = bind(limitRows);
    const offset = bind(offsetRows);
    const pageSql = fill(invoiceLedgerPageQuery)
      .replace('{orderBy}', () => orderBy)
      .replace('{limit}', () => limit)
      .replace('{offset}', () => offset);

    // Two statements: the rows, and everything above the table (built from one filtered ledger).
    const [rows, [summary]] = await Promise.all([
      this.dataSource.query(pageSql, params),
      this.dataSource.query(fill(invoiceLedgerSummaryQuery), summaryParams),
    ]);
    return { rows, summary };
  }

  private buildInvoiceWhere(
    query: GetInvoiceLedgerDto,
    partyType: PartyType,
    siteIds: string[] | null,
    bind: (value: unknown) => string,
  ): string {
    const conditions = ['i."deletedAt" IS NULL', `i."partyType" = ${bind(partyType)}`];

    if (siteIds) conditions.push(`i."siteId" = ANY(${bind(siteIds)}::uuid[])`);
    if (query.companyId?.length)
      conditions.push(`s."companyId" = ANY(${bind(query.companyId)}::uuid[])`);

    // A contractor filter only means something on the SALE side, a vendor filter on PURCHASE.
    if (partyType === PartyType.SALE && query.contractorId?.length) {
      conditions.push(`i."contractorId" = ANY(${bind(query.contractorId)}::uuid[])`);
    }
    if (partyType === PartyType.PURCHASE && query.vendorId?.length) {
      conditions.push(`i."vendorId" = ANY(${bind(query.vendorId)}::uuid[])`);
    }

    // A rejected invoice was never billed; it has no place in the ledger.
    conditions.push(`i."approvalStatus" <> ${bind(FinancialApprovalStatus.REJECTED)}`);

    if (query.financialYear) {
      const startYear = Number(query.financialYear.slice(0, 4));
      conditions.push(`i."invoiceDate" >= ${bind(`${startYear}-04-01`)}::date`);
      conditions.push(`i."invoiceDate" <= ${bind(`${startYear + 1}-03-31`)}::date`);
    }
    if (query.dateFrom) conditions.push(`i."invoiceDate" >= ${bind(query.dateFrom)}::date`);
    if (query.dateTo) conditions.push(`i."invoiceDate" <= ${bind(query.dateTo)}::date`);

    const search = query.search?.trim();
    if (search) {
      const pattern = bind(`%${search}%`);
      conditions.push(`(i."invoiceNumber" ILIKE ${pattern} OR po."poNumber" ILIKE ${pattern})`);
    }

    return conditions.join(' AND ');
  }

  /**
   * Opening / billed / paid / closing for the party, company, project and period filters. Payment
   * status, quarter-less search and paging never change it: they only choose which rows to show.
   */
  private async getBalance(
    query: GetInvoiceLedgerDto,
    partyType: PartyType,
    siteIds: string[] | null,
  ): Promise<LedgerBalance> {
    const period = this.resolveBalancePeriod(query);
    const params: unknown[] = [];
    const bind = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };

    const invoice = ['i."deletedAt" IS NULL', `i."partyType" = ${bind(partyType)}`];
    invoice.push(`i."approvalStatus" <> ${bind(FinancialApprovalStatus.REJECTED)}`);
    const transfer = [
      'bt."deletedAt" IS NULL',
      `bt."partyType" = ${bind(partyType)}`,
      `bt."approvalStatus" = ${bind(FinancialApprovalStatus.APPROVED)}`,
    ];
    if (siteIds) {
      const sites = bind(siteIds);
      invoice.push(`i."siteId" = ANY(${sites}::uuid[])`);
      transfer.push(`bt."siteId" = ANY(${sites}::uuid[])`);
    }
    if (query.companyId?.length) {
      const companies = bind(query.companyId);
      invoice.push(`s."companyId" = ANY(${companies}::uuid[])`);
      transfer.push(`s."companyId" = ANY(${companies}::uuid[])`);
    }
    if (partyType === PartyType.SALE && query.contractorId?.length) {
      const parties = bind(query.contractorId);
      invoice.push(`i."contractorId" = ANY(${parties}::uuid[])`);
      transfer.push(`bt."contractorId" = ANY(${parties}::uuid[])`);
    }
    if (partyType === PartyType.PURCHASE && query.vendorId?.length) {
      const parties = bind(query.vendorId);
      invoice.push(`i."vendorId" = ANY(${parties}::uuid[])`);
      transfer.push(`bt."vendorId" = ANY(${parties}::uuid[])`);
    }
    const start = `${bind(period.from)}::date`;
    const end = `${bind(period.to)}::date`;

    const sql = invoiceLedgerBalanceQuery
      .replace('{invoiceWhere}', () => invoice.join(' AND '))
      .replace('{transferWhere}', () => transfer.join(' AND '))
      .replace(/{start}/g, () => start)
      .replace(/{end}/g, () => end);
    const [row] = await this.dataSource.query(sql, params);
    return {
      ...period,
      opening: toAmount(row?.opening),
      billed: toAmount(row?.billed),
      paid: toAmount(row?.paid),
      closing: toAmount(row?.closing),
    };
  }

  /**
   * The period the balance is for: the financial year, narrowed to the chosen quarters (first to
   * last) and to the date range. No period at all = from the beginning up to now.
   */
  private resolveBalancePeriod(query: GetInvoiceLedgerDto): LedgerBalancePeriod {
    let from: string | null = null;
    let to: string | null = null;

    if (query.financialYear) {
      const startYear = Number(query.financialYear.slice(0, 4));
      from = `${startYear}-04-01`;
      to = `${startYear + 1}-03-31`;
      if (query.quarter?.length) {
        const bounds = query.quarter.map((q) => {
          const { from: m1, to: m2 } = LEDGER_QUARTER_MONTHS[q];
          const year = m1 >= 4 ? startYear : startYear + 1;
          const last = new Date(Date.UTC(year, m2, 0)).getUTCDate();
          return {
            from: `${year}-${String(m1).padStart(2, '0')}-01`,
            to: `${year}-${String(m2).padStart(2, '0')}-${last}`,
          };
        });
        from = bounds.map((b) => b.from).sort()[0];
        to =
          bounds
            .map((b) => b.to)
            .sort()
            .at(-1) ?? to;
      }
    }
    if (query.dateFrom && (!from || query.dateFrom > from)) from = query.dateFrom;
    if (query.dateTo && (!to || query.dateTo < to)) to = query.dateTo;
    return { from, to };
  }

  private emptyBalance(period: LedgerBalancePeriod): LedgerBalance {
    return { ...period, opening: 0, billed: 0, paid: 0, closing: 0 };
  }

  private buildLedgerWhere(query: GetInvoiceLedgerDto, bind: (value: unknown) => string): string {
    const conditions = ['TRUE'];
    if (query.quarter?.length) conditions.push(`"quarter" = ANY(${bind(query.quarter)}::text[])`);
    if (query.paymentStatus?.length) {
      conditions.push(`"paymentStatus" = ANY(${bind(query.paymentStatus)}::text[])`);
    }
    return conditions.join(' AND ');
  }

  private buildOrderBy(query: GetInvoiceLedgerDto): string {
    const column = query.sortField ? LEDGER_SORT_COLUMNS[query.sortField] : undefined;
    if (!column) {
      // A ledger reads oldest first.
      return '"invoiceDate" ASC NULLS LAST, "createdAt" ASC';
    }
    const direction = query.sortOrder === 'ASC' ? 'ASC' : 'DESC';
    return `${column} ${direction} NULLS LAST, "createdAt" ASC`;
  }

  private mapRow(row: Record<string, unknown>) {
    const amounts = Object.fromEntries(AMOUNT_FIELDS.map((key) => [key, toAmount(row[key])]));
    const payments = Array.isArray(row.payments) ? row.payments : [];
    return {
      ...row,
      ...amounts,
      gstPercentage: row.gstPercentage === null ? null : Number(row.gstPercentage),
      tdsPercentage: row.tdsPercentage === null ? null : Number(row.tdsPercentage),
      payments: payments.map((p: { date: string; amount: unknown }) => ({
        date: p.date,
        amount: toAmount(p.amount),
      })),
    };
  }

  private mapTotals(row: Record<string, unknown> | undefined): Record<string, number> {
    return Object.fromEntries(AMOUNT_FIELDS.map((key) => [key, toAmount(row?.[key])]));
  }
}
