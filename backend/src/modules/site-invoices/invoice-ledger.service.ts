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
  LEDGER_STATEMENT_EXPORT_MAX_ROWS,
  LEDGER_STATEMENT_EXPORT_MESSAGES,
  LedgerExportFormat,
  LEDGER_SORT_COLUMNS,
  LEDGER_QUARTER_MONTHS,
  LedgerQuarter,
} from './constants/invoice-ledger.constants';
import { LedgerBalance, LedgerBalancePeriod } from './types/invoice-ledger-balance.types';
import { InvoiceLedgerDocumentService } from './invoice-ledger-document.service';
import { InvoiceLedgerStatementDocumentService } from './invoice-ledger-statement-document.service';
import { LedgerPdfRow } from './types/invoice-ledger-pdf.types';
import { LedgerStatement, LedgerStatementEntry } from './types/invoice-ledger-statement.types';
import {
  invoiceLedgerBalanceQuery,
  invoiceLedgerPageQuery,
  invoiceLedgerPaidAllTime,
  invoiceLedgerPaidInPeriod,
  invoiceLedgerPeriodPaidJoin,
  invoiceLedgerStatementQuery,
  invoiceLedgerSummaryQuery,
} from './queries/invoice-ledger.queries';
import { roundInr } from 'src/modules/common/financials/amount-format.helper';
import { GetTdsLedgerDto } from './dto/get-tds-ledger.dto';
import { TDS_LEDGER_SORT_COLUMNS } from './constants/tds-ledger.constants';
import { tdsLedgerQuery } from './queries/tds-ledger.queries';
import { TdsLedger, TdsLedgerRecord, TdsLedgerTotals } from './types/tds-ledger.types';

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
    private readonly statementDocumentService: InvoiceLedgerStatementDocumentService,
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

    const period = this.buildPeriodSql(query, bind);
    const where = [this.buildInvoiceWhere(query, partyType, siteIds, bind), period.invoiceWhere]
      .filter(Boolean)
      .join(' AND ');
    const ledgerWhere = this.buildLedgerWhere(query, bind);
    // Replacer functions, so `$n` placeholders are never read as replacement patterns.
    const fill = (sql: string) =>
      sql
        .replace('{paidColumns}', () => period.paidColumns)
        .replace('{paidJoin}', () => period.paidJoin)
        .replace('{where}', () => where)
        .replace('{ledgerWhere}', () => ledgerWhere)
        .replace('{paymentPeriod}', () => period.paymentPeriod);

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
    // The period (financial year / quarter / date range) is applied by `buildPeriodSql`: to the
    // invoice date and to the payment dates alike.

    const search = query.search?.trim();
    if (search) {
      const pattern = bind(`%${search}%`);
      conditions.push(`(i."invoiceNumber" ILIKE ${pattern} OR po."poNumber" ILIKE ${pattern})`);
    }

    return conditions.join(' AND ');
  }

  /**
   * The period filter, applied to invoices and payments alike. Without a period every invoice is
   * listed with everything paid on it so far. With one, the ledger lists the invoices dated in the
   * period plus older (or later) invoices that were paid / received in it; each row's paid amount
   * and payment dates are the transfers inside the period, anything paid on it before the period
   * is shown apart (`paidEarlier`), and transfers after the period end are left out — so the
   * outstanding is as at the period end.
   */
  private buildPeriodSql(query: GetInvoiceLedgerDto, bind: (value: unknown) => string) {
    const ranges = this.resolvePeriodRanges(query);
    if (!ranges) {
      return {
        paidColumns: invoiceLedgerPaidAllTime,
        paidJoin: '',
        invoiceWhere: '',
        paymentPeriod: 'TRUE',
      };
    }

    // Each bound is bound once; the condition text below reuses its placeholder.
    const bounds = ranges.map((r) => ({
      from: r.from ? `${bind(r.from)}::date` : null,
      to: r.to ? `${bind(r.to)}::date` : null,
    }));
    const inPeriod = (column: string): string => {
      if (!bounds.length) return 'FALSE';
      const each = bounds.map((b) => {
        const parts = [b.from && `${column} >= ${b.from}`, b.to && `${column} <= ${b.to}`];
        return `(${parts.filter(Boolean).join(' AND ') || 'TRUE'})`;
      });
      return `(${each.join(' OR ')})`;
    };
    const periodStart = ranges.some((r) => !r.from)
      ? null
      : ranges.map((r) => r.from as string).sort()[0];
    const start = periodStart ? `${bind(periodStart)}::date` : null;
    const periodEnd = ranges.some((r) => !r.to)
      ? null
      : ranges
          .map((r) => r.to as string)
          .sort()
          .at(-1);
    const end = periodEnd ? `${bind(periodEnd)}::date` : null;
    const upToEnd = (column: string): string => (end ? `${column} <= ${end}` : 'TRUE');

    const invoiceDate = 'i."invoiceDate"::date';
    const transferDate = 't."transferDate"::date';
    return {
      paidColumns: invoiceLedgerPaidInPeriod
        .replace('{invoiceInPeriod}', () => inPeriod(invoiceDate))
        .replace('{invoiceBeforePeriod}', () => (start ? `${invoiceDate} < ${start}` : 'FALSE'))
        .replace('{invoiceAfterPeriod}', () => (end ? `${invoiceDate} > ${end}` : 'FALSE')),
      paidJoin: invoiceLedgerPeriodPaidJoin
        .replace('{transferInPeriod}', () => inPeriod(transferDate))
        .replace('{transferUpToEnd}', () => upToEnd(transferDate)),
      invoiceWhere: `(${inPeriod(invoiceDate)} OR pp."paidInPeriod" > 0)`,
      paymentPeriod: inPeriod(transferDate),
    };
  }

  /**
   * The exact date ranges of the period filter: the financial year (or each chosen quarter of it),
   * narrowed to the date range. Null = no period filter. Empty = the filters do not overlap.
   */
  private resolvePeriodRanges(query: GetInvoiceLedgerDto): LedgerBalancePeriod[] | null {
    if (!query.financialYear && !query.dateFrom && !query.dateTo) return null;

    let ranges: LedgerBalancePeriod[] = [{ from: null, to: null }];
    if (query.financialYear) {
      const startYear = Number(query.financialYear.slice(0, 4));
      ranges = query.quarter?.length
        ? [...new Set(query.quarter)].map((q) => this.quarterRange(startYear, q))
        : [{ from: `${startYear}-04-01`, to: `${startYear + 1}-03-31` }];
    }
    return ranges
      .map((r) => ({
        from: query.dateFrom && (!r.from || query.dateFrom > r.from) ? query.dateFrom : r.from,
        to: query.dateTo && (!r.to || query.dateTo < r.to) ? query.dateTo : r.to,
      }))
      .filter((r) => !r.from || !r.to || r.from <= r.to);
  }

  /** First and last day of an FY quarter, e.g. FY 2025-26 Q4 → 2026-01-01 … 2026-03-31. */
  private quarterRange(startYear: number, quarter: LedgerQuarter): LedgerBalancePeriod {
    const { from: m1, to: m2 } = LEDGER_QUARTER_MONTHS[quarter];
    const year = m1 >= 4 ? startYear : startYear + 1;
    const last = new Date(Date.UTC(year, m2, 0)).getUTCDate();
    return {
      from: `${year}-${String(m1).padStart(2, '0')}-01`,
      to: `${year}-${String(m2).padStart(2, '0')}-${last}`,
    };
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
    const { invoice, transfer, advance } = this.buildAccountFilters(
      query,
      partyType,
      siteIds,
      bind,
    );
    const start = `${bind(period.from)}::date`;
    const end = `${bind(period.to)}::date`;

    const sql = invoiceLedgerBalanceQuery
      .replace('{invoiceWhere}', () => invoice.join(' AND '))
      .replace(/{transferWhere}/g, () => transfer.join(' AND '))
      .replace(/{advanceWhere}/g, () => advance.join(' AND '))
      .replace(/{start}/g, () => start)
      .replace(/{end}/g, () => end);
    const [row] = await this.dataSource.query(sql, params);
    return {
      ...period,
      opening: toAmount(row?.opening),
      billed: toAmount(row?.billed),
      billedBasic: toAmount(row?.billedBasic),
      billedGst: toAmount(row?.billedGst),
      paid: toAmount(row?.paid),
      paidTransfers: toAmount(row?.paidTransfers),
      paidTds: toAmount(row?.paidTds),
      closing: toAmount(row?.closing),
      recovered: toAmount(row?.recovered),
      advanceUnadjusted: toAmount(row?.advanceUnadjusted),
    };
  }

  /**
   * The account statement (Marg / Tally style): every bill, TDS, payment and GST transfer of the
   * party account in date order with a running balance, one page of it, plus opening, totals and
   * closing. Same scope as the account balance — party, company, project and period; payment
   * status and search do not apply to an account.
   */
  async getStatement(
    query: GetInvoiceLedgerDto,
    partyType: PartyType,
    userId: string,
    activeRole?: string,
  ): Promise<LedgerStatement> {
    const { page = DefaultPaginationValues.PAGE, pageSize = DefaultPaginationValues.PAGE_SIZE } =
      query;
    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      query.siteId,
    );
    if (siteIds?.length === 0) return this.emptyStatement(this.resolveBalancePeriod(query));
    return this.runStatement(
      query,
      partyType,
      siteIds,
      pageSize,
      (page - 1) * pageSize,
      this.statementDirection(query),
    );
  }

  /**
   * The account statement exported as a document: every entry of the period (no paging), oldest
   * first so the running balance reads down the page, as a PDF or as an interactive file.
   */
  async exportStatement(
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
    if (siteIds?.length === 0) {
      throw new BadRequestException(LEDGER_STATEMENT_EXPORT_MESSAGES.NO_ROWS);
    }

    // One entry past the cap tells "too many" apart from "exactly the cap".
    const statement = await this.runStatement(
      query,
      partyType,
      siteIds,
      LEDGER_STATEMENT_EXPORT_MAX_ROWS + 1,
      0,
      'ASC',
    );
    if (!statement.records.length) {
      throw new BadRequestException(LEDGER_STATEMENT_EXPORT_MESSAGES.NO_ROWS);
    }
    if (statement.records.length > LEDGER_STATEMENT_EXPORT_MAX_ROWS) {
      throw new BadRequestException(LEDGER_STATEMENT_EXPORT_MESSAGES.TOO_MANY_ROWS);
    }

    const data = { partyType, statement, generatedAt: new Date() };
    return format === LedgerExportFormat.INTERACTIVE
      ? await this.statementDocumentService.generateInteractive(data)
      : await this.statementDocumentService.generatePdf(data);
  }

  /** One slice of the account statement, with opening, totals and closing for the whole period. */
  private async runStatement(
    query: GetInvoiceLedgerDto,
    partyType: PartyType,
    siteIds: string[] | null,
    limitRows: number,
    offsetRows: number,
    direction: 'ASC' | 'DESC',
  ): Promise<LedgerStatement> {
    const period = this.resolveBalancePeriod(query);
    const params: unknown[] = [];
    const bind = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const { invoice, transfer, advance } = this.buildAccountFilters(
      query,
      partyType,
      siteIds,
      bind,
    );
    const start = `${bind(period.from)}::date`;
    const end = `${bind(period.to)}::date`;
    const limit = bind(limitRows);
    const offset = bind(offsetRows);

    const sql = invoiceLedgerStatementQuery
      .replace('{invoiceWhere}', () => invoice.join(' AND '))
      .replace(/{transferWhere}/g, () => transfer.join(' AND '))
      .replace(/{advanceWhere}/g, () => advance.join(' AND '))
      .replace(/{start}/g, () => start)
      .replace(/{end}/g, () => end)
      .replace('{limit}', () => limit)
      .replace('{offset}', () => offset)
      .replace(/{dir}/g, () => direction);
    const [row] = await this.dataSource.query(sql, params);

    const opening = toAmount(row?.opening);
    const totalIn = toAmount(row?.totalIn);
    const totalOut = toAmount(row?.totalOut);
    const records: LedgerStatementEntry[] = (row?.records ?? []).map(
      (r: Record<string, unknown>) => ({
        date: r.date as string,
        kind: r.kind as LedgerStatementEntry['kind'],
        ref: (r.ref as string) ?? null,
        party: (r.party as string) ?? null,
        amountIn: toAmount(r.amountIn),
        amountOut: toAmount(r.amountOut),
        balance: toAmount(r.balance),
        info: (r.info as Record<string, unknown>) ?? {},
      }),
    );
    return {
      ...period,
      opening,
      totalIn,
      totalOut,
      closing: roundInr(opening + totalIn - totalOut),
      totalRecords: Number(row?.totalRecords ?? 0),
      records,
    };
  }

  /**
   * The TDS ledger of one side: every TDS register entry of the party account (party, company,
   * project; the period on the invoice date), with its challan and 26Q / 26AS verification, and
   * totals by where the TDS stands. No opening or closing: TDS stays with the government, not in a bank.
   */
  async getTdsLedger(
    query: GetTdsLedgerDto,
    partyType: PartyType,
    userId: string,
    activeRole?: string,
  ): Promise<TdsLedger> {
    const { page = DefaultPaginationValues.PAGE, pageSize = DefaultPaginationValues.PAGE_SIZE } =
      query;
    const period = this.resolveBalancePeriod(query);
    const empty: TdsLedger = {
      ...period,
      totalRecords: 0,
      totals: this.mapTdsTotals(undefined, 0),
      records: [],
    };
    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      query.siteId,
    );
    if (siteIds?.length === 0) return empty;

    const params: unknown[] = [];
    const bind = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    // Invoice conditions only (party, company, project, side, not rejected): the account filters
    // would also bind transfer parameters this query never uses, which Postgres refuses. Search
    // (invoice number only) is added below.
    const invoice = this.buildInvoiceWhere(
      { ...query, search: undefined },
      partyType,
      siteIds,
      bind,
    );

    const entry = ['TRUE'];
    const ranges = this.resolvePeriodRanges(query);
    if (ranges) {
      if (!ranges.length) return empty;
      const each = ranges.map((r) => {
        const parts = [
          r.from && `i."invoiceDate"::date >= ${bind(r.from)}::date`,
          r.to && `i."invoiceDate"::date <= ${bind(r.to)}::date`,
        ].filter(Boolean);
        return `(${parts.join(' AND ') || 'TRUE'})`;
      });
      entry.push(`(${each.join(' OR ')})`);
    }
    const search = query.search?.trim();
    if (search) {
      const pattern = bind(`%${search}%`);
      entry.push(`i."invoiceNumber" ILIKE ${pattern}`);
    }
    const statusWhere = query.tdsStatus?.length
      ? `"status" = ANY(${bind(query.tdsStatus)}::text[])`
      : 'TRUE';

    const column = query.sortField ? TDS_LEDGER_SORT_COLUMNS[query.sortField] : undefined;
    // A ledger reads oldest first.
    const orderBy = column
      ? `${column} ${query.sortOrder === 'ASC' ? 'ASC' : 'DESC'} NULLS LAST, "createdAt" ASC`
      : '"invoiceDate" ASC NULLS LAST, "createdAt" ASC';
    const limit = bind(pageSize);
    const offset = bind((page - 1) * pageSize);

    const sql = tdsLedgerQuery
      .replace('{invoiceWhere}', () => invoice)
      .replace('{entryWhere}', () => entry.join(' AND '))
      .replace('{statusWhere}', () => statusWhere)
      .replace('{orderBy}', () => orderBy)
      .replace('{limit}', () => limit)
      .replace('{offset}', () => offset);
    const [row] = await this.dataSource.query(sql, params);

    const totalRecords = Number(row?.totalRecords ?? 0);
    const records: TdsLedgerRecord[] = (row?.records ?? []).map((r: Record<string, unknown>) => ({
      id: r.id as string,
      invoiceId: r.invoiceId as string,
      invoiceNumber: (r.invoiceNumber as string) ?? null,
      invoiceDate: (r.invoiceDate as string) ?? null,
      siteId: r.siteId as string,
      siteName: (r.siteName as string) ?? null,
      siteCity: (r.siteCity as string) ?? null,
      siteState: (r.siteState as string) ?? null,
      companyName: (r.companyName as string) ?? null,
      partyName: (r.partyName as string) ?? null,
      taxableAmount: toAmount(r.taxableAmount),
      tdsPercentage: r.tdsPercentage === null ? null : Number(r.tdsPercentage),
      tdsAmount: toAmount(r.tdsAmount),
      status: r.status as TdsLedgerRecord['status'],
      depositedOn: (r.depositedOn as string) ?? null,
      challanUtr: (r.challanUtr as string) ?? null,
      isVerified: !!r.isVerified,
      verifiedAt: (r.verifiedAt as string) ?? null,
    }));
    return {
      ...period,
      totalRecords,
      totals: this.mapTdsTotals(row?.totals, totalRecords),
      records,
    };
  }

  private mapTdsTotals(
    totals: Record<string, unknown> | undefined,
    entries: number,
  ): TdsLedgerTotals {
    return {
      entries,
      taxableAmount: toAmount(totals?.taxableAmount),
      tdsAmount: toAmount(totals?.tdsAmount),
      pendingAmount: toAmount(totals?.pendingAmount),
      depositedAmount: toAmount(totals?.depositedAmount),
      verifiedAmount: toAmount(totals?.verifiedAmount),
    };
  }

  private emptyStatement(period: LedgerBalancePeriod): LedgerStatement {
    return {
      ...period,
      opening: 0,
      totalIn: 0,
      totalOut: 0,
      closing: 0,
      totalRecords: 0,
      records: [],
    };
  }

  /** A ledger reads oldest first; newest first only when the date column is sorted that way. */
  private statementDirection(query: GetInvoiceLedgerDto): 'ASC' | 'DESC' {
    return query.sortField === 'date' && query.sortOrder === 'DESC' ? 'DESC' : 'ASC';
  }

  /**
   * Conditions on invoices (`i`, `s`), approved transfers (`bt`, `s`) and approved advances
   * (`a`, `s`) for the party account: side, party, company and project. Shared by the account
   * balance and the account statement so the two always agree.
   */
  private buildAccountFilters(
    query: GetInvoiceLedgerDto,
    partyType: PartyType,
    siteIds: string[] | null,
    bind: (value: unknown) => string,
  ) {
    const invoice = ['i."deletedAt" IS NULL', `i."partyType" = ${bind(partyType)}`];
    invoice.push(`i."approvalStatus" <> ${bind(FinancialApprovalStatus.REJECTED)}`);
    // Advances on the account's own side: paid to vendors (PURCHASE) or received from contractors
    // (SALE).
    const advance = [
      'a."deletedAt" IS NULL',
      // Fixed constants, not bound: the statement uses no other advance condition, and an unused
      // bound parameter would fail ("could not determine data type").
      `a."approvalStatus" = '${FinancialApprovalStatus.APPROVED}'`,
      `a."partyType" = '${partyType === PartyType.SALE ? PartyType.SALE : PartyType.PURCHASE}'`,
    ];
    const transfer = [
      'bt."deletedAt" IS NULL',
      `bt."partyType" = ${bind(partyType)}`,
      `bt."approvalStatus" = ${bind(FinancialApprovalStatus.APPROVED)}`,
    ];
    if (siteIds) {
      const sites = bind(siteIds);
      invoice.push(`i."siteId" = ANY(${sites}::uuid[])`);
      transfer.push(`bt."siteId" = ANY(${sites}::uuid[])`);
      advance.push(`a."siteId" = ANY(${sites}::uuid[])`);
    }
    if (query.companyId?.length) {
      const companies = bind(query.companyId);
      invoice.push(`s."companyId" = ANY(${companies}::uuid[])`);
      transfer.push(`s."companyId" = ANY(${companies}::uuid[])`);
      advance.push(`s."companyId" = ANY(${companies}::uuid[])`);
    }
    if (partyType === PartyType.SALE && query.contractorId?.length) {
      const parties = bind(query.contractorId);
      invoice.push(`i."contractorId" = ANY(${parties}::uuid[])`);
      transfer.push(`bt."contractorId" = ANY(${parties}::uuid[])`);
      advance.push(`a."contractorId" = ANY(${parties}::uuid[])`);
    }
    if (partyType === PartyType.PURCHASE && query.vendorId?.length) {
      const parties = bind(query.vendorId);
      invoice.push(`i."vendorId" = ANY(${parties}::uuid[])`);
      transfer.push(`bt."vendorId" = ANY(${parties}::uuid[])`);
      advance.push(`a."vendorId" = ANY(${parties}::uuid[])`);
    }
    return { invoice, transfer, advance };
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
        const bounds = query.quarter.map((q) => this.quarterRange(startYear, q));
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
    return {
      ...period,
      opening: 0,
      billed: 0,
      billedBasic: 0,
      billedGst: 0,
      paid: 0,
      paidTransfers: 0,
      paidTds: 0,
      closing: 0,
      recovered: 0,
      advanceUnadjusted: 0,
    };
  }

  private buildLedgerWhere(query: GetInvoiceLedgerDto, bind: (value: unknown) => string): string {
    const conditions = ['TRUE'];
    // With a financial year the quarters are part of the period (`buildPeriodSql`); without one a
    // quarter means that quarter of any year, read from the invoice date.
    if (query.quarter?.length && !query.financialYear) {
      conditions.push(`"quarter" = ANY(${bind(query.quarter)}::text[])`);
    }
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
