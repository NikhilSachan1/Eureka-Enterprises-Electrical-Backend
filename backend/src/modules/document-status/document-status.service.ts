import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { GetDocumentStatusDto, DocumentStatusPartyType } from './dto/get-document-status.dto';
import { GetDocumentIssuesDto, SortOrder } from './dto/get-document-issues.dto';
import { GetPoBreakdownDto } from './dto/get-po-breakdown.dto';
import {
  OverallStatus,
  NEXT_ACTION,
  OVERALL_STATUS_CASE,
  ADVANCE_ISSUE_BRANCH,
} from './constants/document-status.constants';
import { loadInvoiceTaxStatus } from 'src/modules/common/financials/tax-register-status.helper';
import { buildInvoicePaymentSummary } from 'src/modules/common/financials/invoice-payment-summary.helper';
import { resolveReadableSiteFilter } from 'src/modules/common/financials/site-access.helper';
import { partyNameSql } from 'src/modules/common/financials/party-name.helper';

@Injectable()
export class DocumentStatusService {
  constructor(private readonly dataSource: DataSource) {}

  // ─────────────────────────────────────────────────────────────────────────
  // Endpoint 1 — Site-level summary
  // ─────────────────────────────────────────────────────────────────────────

  async getSummary(query: GetDocumentStatusDto) {
    const { siteId, companyId, partyType, page = 1, pageSize = 10 } = query;

    const params: any[] = [siteId];
    let paramIdx = 2;

    // Optional companyId filter
    let companyFilter = '';
    if (companyId?.length) {
      companyFilter = `AND s."companyId" = ANY($${paramIdx})`;
      params.push(companyId);
      paramIdx++;
    }

    const limit = pageSize;
    const offset = (page - 1) * pageSize;
    params.push(limit, offset);
    const limitParam = paramIdx++;
    const offsetParam = paramIdx++;

    /*
     * Strategy: CTEs for each document type so there is no fan-out
     * (a PO with 3 JMCs must not inflate PO counts, etc.).
     * Each CTE aggregates by siteId + partyType, then the outer SELECT
     * joins them all onto the sites table.
     */
    const sql = `
      WITH
      -- ── POs ──────────────────────────────────────────────────────────────
      po_agg AS (
        SELECT
          "siteId",
          "partyType",
          COUNT(*)                                             AS total,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'APPROVED') AS approved,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'PENDING')  AS pending,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'REJECTED') AS rejected
        FROM purchase_orders
        WHERE "siteId" = ANY($1) AND "deletedAt" IS NULL
        GROUP BY "siteId", "partyType"
      ),

      -- ── JMCs ─────────────────────────────────────────────────────────────
      jmc_agg AS (
        SELECT
          "siteId",
          "partyType",
          COUNT(*)                                             AS total,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'APPROVED') AS approved,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'PENDING')  AS pending,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'REJECTED') AS rejected
        FROM jmcs
        -- Placeholders carry No-JMC invoices; they are not JMCs to count or certify.
        WHERE "siteId" = ANY($1) AND "deletedAt" IS NULL AND "isNoJmc" = false
        GROUP BY "siteId", "partyType"
      ),

      -- ── Reports (PURCHASE only; uploaded = JMC has report WITH file attachment) ─
      report_agg AS (
        SELECT
          j."siteId",
          COUNT(j.id)  AS total,
          COUNT(sr.id) FILTER (WHERE sr."fileKey" IS NOT NULL) AS uploaded,
          COUNT(j.id) - COUNT(sr.id) FILTER (WHERE sr."fileKey" IS NOT NULL) AS missing
        FROM jmcs j
        LEFT JOIN site_reports sr
               ON sr."jmcId" = j.id AND sr."deletedAt" IS NULL
        WHERE j."siteId" = ANY($1)
          AND j."deletedAt" IS NULL
          AND j."partyType" = 'PURCHASE'
          -- Without this a No-JMC invoice would be reported as a missing report forever: a report
          -- hangs off a JMC, and this one deliberately has none.
          AND j."isNoJmc" = false
        GROUP BY j."siteId"
      ),

      -- ── Invoices ─────────────────────────────────────────────────────────
      invoice_agg AS (
        SELECT
          "siteId",
          "partyType",
          COUNT(*)                                             AS created,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'APPROVED') AS approved,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'PENDING')  AS pending,
          COUNT(*) FILTER (WHERE "approvalStatus" = 'REJECTED') AS rejected
        FROM site_invoices
        WHERE "siteId" = ANY($1) AND "deletedAt" IS NULL
        GROUP BY "siteId", "partyType"
      ),

      -- ── Book Payments — PURCHASE: applicable = approved invoices ─────────
      book_payment_agg AS (
        SELECT
          si."siteId",
          COUNT(si.id)                          AS applicable,
          COUNT(bp.id)                          AS done,
          COUNT(si.id) - COUNT(bp.id)           AS not_started
        FROM site_invoices si
        LEFT JOIN book_payments bp
               ON bp."invoiceId" = si.id AND bp."deletedAt" IS NULL AND bp."sourceType" <> 'GST_RELEASE'
        WHERE si."siteId"         = ANY($1)
          AND si."deletedAt"      IS NULL
          AND si."partyType"      = 'PURCHASE'
          AND si."approvalStatus" = 'APPROVED'
        GROUP BY si."siteId"
      ),

      -- ── Bank Transfers PURCHASE — applicable = book payments that exist ──
      purchase_bt_agg AS (
        SELECT
          bp."siteId",
          COUNT(bp.id)                                              AS applicable,
          COUNT(bp.id) FILTER (WHERE bp."hasTransfer" = true)      AS done,
          COUNT(bp.id) FILTER (WHERE bp."hasTransfer" = false)     AS not_started
        FROM book_payments bp
        WHERE bp."siteId" = ANY($1) AND bp."deletedAt" IS NULL
        GROUP BY bp."siteId"
      ),

      -- ── Advances awaiting an invoice, per side (vendor paid / contractor received) ──
      -- Both a count and the rupee exposure, because "3 advances outstanding" means little
      -- without knowing whether that is ₹3,000 or ₹3,00,000.
      advance_agg AS (
        SELECT
          ap."siteId",
          ap."partyType",
          COUNT(ap.id)                        AS unsettled_count,
          COALESCE(SUM(ap.amount - ap."settledAmount"), 0) AS unsettled_amount
        FROM advance_payments ap
        WHERE ap."siteId" = ANY($1)
          AND ap."deletedAt" IS NULL
          AND ap."approvalStatus" = 'APPROVED'
          AND ap.amount > ap."settledAmount"
        GROUP BY ap."siteId", ap."partyType"
      ),

      -- ── Bank Transfers SALE — applicable = approved invoices ─────────────
      -- Net payable = taxableAmount − tdsAmount (TDS now at invoice level)
      sale_bt_agg AS (
        SELECT
          si."siteId",
          COUNT(si.id)                                                                                                              AS applicable,
          COUNT(si.id) FILTER (WHERE COALESCE(si."paidTotal",0) >= si."taxableAmount" - COALESCE(si."tdsAmount",0))               AS done,
          COUNT(si.id) FILTER (WHERE COALESCE(si."paidTotal",0) > 0
                                 AND si."paidTotal" < si."taxableAmount" - COALESCE(si."tdsAmount",0))                            AS partial,
          COUNT(si.id) FILTER (WHERE COALESCE(si."paidTotal",0) = 0)                                                              AS not_started
        FROM site_invoices si
        WHERE si."siteId"         = ANY($1)
          AND si."deletedAt"      IS NULL
          AND si."partyType"      = 'SALE'
          AND si."approvalStatus" = 'APPROVED'
        GROUP BY si."siteId"
      ),

      -- ── Total count for pagination ────────────────────────────────────────
      site_count AS (
        SELECT COUNT(*) AS total
        FROM sites s
        WHERE s.id = ANY($1) ${companyFilter} AND s."deletedAt" IS NULL
      )

      SELECT
        s.id          AS "siteId",
        s.name        AS "siteName",
        s."companyId",
        co.name       AS "companyName",
        sc.total      AS "totalRecords",

        -- ── SALE PO ──────────────────────────────────────────────────────────
        COALESCE(spo.total,    0) AS "sale_po_total",
        COALESCE(spo.approved, 0) AS "sale_po_approved",
        COALESCE(spo.pending,  0) AS "sale_po_pending",
        COALESCE(spo.rejected, 0) AS "sale_po_rejected",

        -- ── SALE JMC ─────────────────────────────────────────────────────────
        COALESCE(sjmc.total,    0) AS "sale_jmc_total",
        COALESCE(sjmc.approved, 0) AS "sale_jmc_approved",
        COALESCE(sjmc.pending,  0) AS "sale_jmc_pending",
        COALESCE(sjmc.rejected, 0) AS "sale_jmc_rejected",

        -- ── SALE Invoice (missing = total JMCs − invoices created) ───────────
        COALESCE(sinv.created,  0)                                          AS "sale_invoice_created",
        COALESCE(sinv.approved, 0)                                          AS "sale_invoice_approved",
        COALESCE(sinv.pending,  0)                                          AS "sale_invoice_pending",
        COALESCE(sinv.rejected, 0)                                          AS "sale_invoice_rejected",
        GREATEST(0, COALESCE(sjmc.total,0) - COALESCE(sinv.created,0))     AS "sale_invoice_missing",

        -- ── SALE Bank Transfer ────────────────────────────────────────────────
        COALESCE(sbt.applicable,  0) AS "sale_bt_applicable",
        COALESCE(sbt.done,        0) AS "sale_bt_done",
        COALESCE(sbt.partial,     0) AS "sale_bt_partial",
        COALESCE(sbt.not_started, 0) AS "sale_bt_not_started",

        -- ── PURCHASE PO ──────────────────────────────────────────────────────
        COALESCE(ppo.total,    0) AS "purchase_po_total",
        COALESCE(ppo.approved, 0) AS "purchase_po_approved",
        COALESCE(ppo.pending,  0) AS "purchase_po_pending",
        COALESCE(ppo.rejected, 0) AS "purchase_po_rejected",

        -- ── PURCHASE JMC ─────────────────────────────────────────────────────
        COALESCE(pjmc.total,    0) AS "purchase_jmc_total",
        COALESCE(pjmc.approved, 0) AS "purchase_jmc_approved",
        COALESCE(pjmc.pending,  0) AS "purchase_jmc_pending",
        COALESCE(pjmc.rejected, 0) AS "purchase_jmc_rejected",

        -- ── PURCHASE Report (missing = total PURCHASE JMCs − uploaded) ───────
        COALESCE(pr.total,    0) AS "purchase_report_total",
        COALESCE(pr.uploaded, 0) AS "purchase_report_uploaded",
        COALESCE(pr.missing,  0) AS "purchase_report_missing",

        -- ── PURCHASE Invoice ─────────────────────────────────────────────────
        COALESCE(pinv.created,  0)                                          AS "purchase_invoice_created",
        COALESCE(pinv.approved, 0)                                          AS "purchase_invoice_approved",
        COALESCE(pinv.pending,  0)                                          AS "purchase_invoice_pending",
        COALESCE(pinv.rejected, 0)                                          AS "purchase_invoice_rejected",
        GREATEST(0, COALESCE(pjmc.total,0) - COALESCE(pinv.created,0))     AS "purchase_invoice_missing",

        -- ── PURCHASE Book Payment ─────────────────────────────────────────────
        COALESCE(pbp.applicable,  0) AS "purchase_bp_applicable",
        COALESCE(pbp.done,        0) AS "purchase_bp_done",
        COALESCE(pbp.not_started, 0) AS "purchase_bp_not_started",

        -- ── PURCHASE Bank Transfer ────────────────────────────────────────────
        COALESCE(pbt.applicable,  0) AS "purchase_bt_applicable",
        COALESCE(pbt.done,        0) AS "purchase_bt_done",
        COALESCE(pbt.not_started, 0) AS "purchase_bt_not_started",

        -- ── PURCHASE Advances awaiting an invoice ─────────────────────────────
        COALESCE(padv.unsettled_count,  0) AS "advance_unsettled_count",
        COALESCE(padv.unsettled_amount, 0) AS "advance_unsettled_amount",

        -- ── SALE Advances awaiting an invoice ─────────────────────────────────
        COALESCE(sadv.unsettled_count,  0) AS "sale_advance_unsettled_count",
        COALESCE(sadv.unsettled_amount, 0) AS "sale_advance_unsettled_amount"

      FROM sites s
      CROSS JOIN site_count sc
      JOIN companies co ON co.id = s."companyId" AND co."deletedAt" IS NULL
      -- SALE
      LEFT JOIN po_agg      spo  ON spo."siteId"  = s.id AND spo."partyType"  = 'SALE'
      LEFT JOIN jmc_agg     sjmc ON sjmc."siteId" = s.id AND sjmc."partyType" = 'SALE'
      LEFT JOIN invoice_agg sinv ON sinv."siteId" = s.id AND sinv."partyType" = 'SALE'
      LEFT JOIN sale_bt_agg sbt  ON sbt."siteId"  = s.id
      LEFT JOIN advance_agg sadv ON sadv."siteId" = s.id AND sadv."partyType" = 'SALE'
      -- PURCHASE
      LEFT JOIN po_agg           ppo  ON ppo."siteId"  = s.id AND ppo."partyType"  = 'PURCHASE'
      LEFT JOIN jmc_agg          pjmc ON pjmc."siteId" = s.id AND pjmc."partyType" = 'PURCHASE'
      LEFT JOIN report_agg       pr   ON pr."siteId"   = s.id
      LEFT JOIN invoice_agg      pinv ON pinv."siteId" = s.id AND pinv."partyType" = 'PURCHASE'
      LEFT JOIN book_payment_agg pbp  ON pbp."siteId"  = s.id
      LEFT JOIN purchase_bt_agg  pbt  ON pbt."siteId"  = s.id
      LEFT JOIN advance_agg      padv ON padv."siteId" = s.id AND padv."partyType" = 'PURCHASE'

      WHERE s.id = ANY($1)
        ${companyFilter}
        AND s."deletedAt" IS NULL
      ORDER BY s.name ASC
      LIMIT  $${limitParam}
      OFFSET $${offsetParam}
    `;

    const rows: any[] = await this.dataSource.query(sql, params);
    const totalRecords = rows.length > 0 ? Number(rows[0].totalRecords) : 0;

    const records = rows.map((r) => {
      const showSale = !partyType || partyType === DocumentStatusPartyType.SALE;
      const showPurchase = !partyType || partyType === DocumentStatusPartyType.PURCHASE;

      // Compute issueCount from all problem indicators
      let issueCount = 0;

      if (showSale) {
        issueCount +=
          Number(r.sale_jmc_pending) +
          Number(r.sale_jmc_rejected) +
          Number(r.sale_invoice_missing) +
          Number(r.sale_invoice_pending) +
          Number(r.sale_invoice_rejected) +
          Number(r.sale_bt_not_started) +
          Number(r.sale_bt_partial);
      }

      if (showPurchase) {
        issueCount +=
          Number(r.purchase_jmc_pending) +
          Number(r.purchase_jmc_rejected) +
          Number(r.purchase_report_missing) +
          Number(r.purchase_invoice_missing) +
          Number(r.purchase_invoice_pending) +
          Number(r.purchase_invoice_rejected) +
          Number(r.purchase_bp_not_started) +
          Number(r.purchase_bt_not_started);
      }

      return {
        siteId: r.siteId,
        siteName: r.siteName,
        companyId: r.companyId,
        companyName: r.companyName,

        sale: showSale
          ? {
              po: {
                total: Number(r.sale_po_total),
                approved: Number(r.sale_po_approved),
                pending: Number(r.sale_po_pending),
                rejected: Number(r.sale_po_rejected),
              },
              jmc: {
                total: Number(r.sale_jmc_total),
                approved: Number(r.sale_jmc_approved),
                pending: Number(r.sale_jmc_pending),
                rejected: Number(r.sale_jmc_rejected),
              },
              invoice: {
                created: Number(r.sale_invoice_created),
                approved: Number(r.sale_invoice_approved),
                pending: Number(r.sale_invoice_pending),
                rejected: Number(r.sale_invoice_rejected),
                missing: Number(r.sale_invoice_missing),
              },
              bankTransfer: {
                applicable: Number(r.sale_bt_applicable),
                done: Number(r.sale_bt_done),
                partial: Number(r.sale_bt_partial),
                notStarted: Number(r.sale_bt_not_started),
              },
              // Contractor advances received ahead of our invoices, not settled yet.
              advance: {
                unsettledCount: Number(r.sale_advance_unsettled_count),
                unsettledAmount: Number(r.sale_advance_unsettled_amount),
              },
            }
          : null,

        purchase: showPurchase
          ? {
              po: {
                total: Number(r.purchase_po_total),
                approved: Number(r.purchase_po_approved),
                pending: Number(r.purchase_po_pending),
                rejected: Number(r.purchase_po_rejected),
              },
              jmc: {
                total: Number(r.purchase_jmc_total),
                approved: Number(r.purchase_jmc_approved),
                pending: Number(r.purchase_jmc_pending),
                rejected: Number(r.purchase_jmc_rejected),
              },
              report: {
                total: Number(r.purchase_report_total),
                uploaded: Number(r.purchase_report_uploaded),
                missing: Number(r.purchase_report_missing),
              },
              invoice: {
                created: Number(r.purchase_invoice_created),
                approved: Number(r.purchase_invoice_approved),
                pending: Number(r.purchase_invoice_pending),
                rejected: Number(r.purchase_invoice_rejected),
                missing: Number(r.purchase_invoice_missing),
              },
              bookPayment: {
                applicable: Number(r.purchase_bp_applicable),
                done: Number(r.purchase_bp_done),
                notStarted: Number(r.purchase_bp_not_started),
              },
              bankTransfer: {
                applicable: Number(r.purchase_bt_applicable),
                done: Number(r.purchase_bt_done),
                notStarted: Number(r.purchase_bt_not_started),
              },
              // Vendor advances paid ahead of their invoices, not settled yet.
              advance: {
                unsettledCount: Number(r.advance_unsettled_count),
                unsettledAmount: Number(r.advance_unsettled_amount),
              },
            }
          : null,

        issueCount,
        hasIssues: issueCount > 0,
      };
    });

    return { records, totalRecords };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Endpoint 2 — JMC-level drill-down
  // ─────────────────────────────────────────────────────────────────────────

  async getIssues(query: GetDocumentIssuesDto) {
    const {
      siteId,
      companyId,
      partyType,
      overallStatus,
      includeComplete = false,
      dateFrom,
      dateTo,
      sortField = 'jmcDate',
      sortOrder = SortOrder.DESC,
      page = 1,
      pageSize = 20,
    } = query;

    const params: any[] = [siteId];
    let paramIdx = 2;

    const extraFilters: string[] = [];
    // Same filters expressed against the advance branch, which has no `j` in scope and dates its
    // rows by advanceDate. Built alongside so both branches consume identical parameters.
    const advanceFilters: string[] = [];

    // companyId filter (restricts via site)
    if (companyId?.length) {
      extraFilters.push(`s."companyId" = ANY($${paramIdx})`);
      advanceFilters.push(`s."companyId" = ANY($${paramIdx})`);
      params.push(companyId);
      paramIdx++;
    }

    // partyType filter
    if (partyType) {
      extraFilters.push(`j."partyType" = ${paramIdx}`);
      advanceFilters.push(`ap."partyType" = ${paramIdx}`);
      params.push(partyType);
      paramIdx++;
    }

    // JMC date range
    if (dateFrom) {
      extraFilters.push(`j."jmcDate" >= $${paramIdx}`);
      advanceFilters.push(`ap."advanceDate" >= $${paramIdx}`);
      params.push(dateFrom);
      paramIdx++;
    }
    if (dateTo) {
      extraFilters.push(`j."jmcDate" <= $${paramIdx}`);
      advanceFilters.push(`ap."advanceDate" <= $${paramIdx}`);
      params.push(dateTo);
      paramIdx++;
    }

    const baseWhere = [`j."siteId" = ANY($1)`, `j."deletedAt" IS NULL`, ...extraFilters].join(
      ' AND ',
    );
    const advanceWhere = [`ap."siteId" = ANY($1)`, ...advanceFilters].join(' AND ');

    // overallStatus filter (applied on the CTE alias, not base table)
    const statusFilters: string[] = [];
    if (!includeComplete) {
      statusFilters.push(`chain."overallStatus" != 'COMPLETE'`);
    }
    if (overallStatus?.length) {
      params.push(overallStatus);
      statusFilters.push(`chain."overallStatus" = ANY($${paramIdx})`);
      paramIdx++;
    }
    const statusWhere = statusFilters.length ? `WHERE ${statusFilters.join(' AND ')}` : '';

    // Sort — whitelist field names to prevent injection. Applied to the CTE's output aliases
    // rather than the base tables, because the CTE is now a UNION and the advance branch has no
    // `j` or `c`/`v` in scope.
    const allowedSortFields: Record<string, string> = {
      jmcDate: '"jmcDate"',
      jmcNumber: '"jmcNumber"',
      partyName: '"partyName"',
      siteName: '"siteName"',
    };
    const orderBy = allowedSortFields[sortField] ?? '"jmcDate"';
    const orderDir = sortOrder === SortOrder.ASC ? 'ASC' : 'DESC';

    const limit = pageSize;
    const offset = (page - 1) * pageSize;
    params.push(limit, offset);
    const limitParam = paramIdx++;
    const offsetParam = paramIdx++;

    const sql = `
      WITH chain AS (
        SELECT
          s.id          AS "siteId",
          s.name        AS "siteName",
          co.name       AS "companyName",

          j.id          AS "jmcId",
          j."jmcNumber",
          j."jmcDate",
          j."partyType",
          j."approvalStatus" AS "jmcStatus",

          COALESCE(${partyNameSql('c')}, ${partyNameSql('v')}) AS "partyName",

          po.id         AS "poId",
          po."poNumber",
          po."approvalStatus" AS "poStatus",

          sr.id         AS "reportId",

          si.id         AS "invoiceId",
          si."approvalStatus"  AS "invoiceStatus",
          si."taxableAmount"   AS "invoiceTaxableAmount",
          si."totalAmount"     AS "invoiceTotalAmount",
          COALESCE(si."tdsAmount", 0) AS "invoiceTdsAmount",
          COALESCE(si."paidTotal", 0) AS "paidTotal",

          bp.id                    AS "bookPaymentId",
          bp."paymentTotalAmount",
          bp."hasTransfer",

          NULL::uuid    AS "advanceId",
          NULL::varchar AS "advanceNumber",
          NULL::numeric AS "advanceAmount",
          NULL::numeric AS "advanceUnsettled",

          ${OVERALL_STATUS_CASE} AS "overallStatus"

        FROM jmcs j
        JOIN purchase_orders po
          ON po.id = j."poId" AND po."deletedAt" IS NULL
        JOIN sites s
          ON s.id = j."siteId" AND s."deletedAt" IS NULL
        JOIN companies co
          ON co.id = s."companyId" AND co."deletedAt" IS NULL
        LEFT JOIN contractors c
          ON c.id = j."contractorId" AND c."deletedAt" IS NULL
        LEFT JOIN vendors v
          ON v.id = j."vendorId" AND v."deletedAt" IS NULL
        LEFT JOIN site_reports sr
          ON sr."jmcId" = j.id AND sr."deletedAt" IS NULL
        LEFT JOIN site_invoices si
          ON si."jmcId" = j.id AND si."deletedAt" IS NULL
        LEFT JOIN book_payments bp
          ON bp."invoiceId" = si.id AND bp."deletedAt" IS NULL AND bp."sourceType" <> 'GST_RELEASE'

        -- A No-JMC placeholder has nothing of its own to chase — no number, no document, no
        -- report. Its invoice raises its own issues; the phantom JMC must not raise any.
        WHERE j."isNoJmc" = false AND ${baseWhere}

        UNION ALL

        ${ADVANCE_ISSUE_BRANCH}
          AND ${advanceWhere}
      ),
      filtered AS (
        SELECT chain.*, COUNT(*) OVER() AS "totalRecords"
        FROM chain
        ${statusWhere}
      )
      SELECT *
      FROM filtered
      ORDER BY ${orderBy} ${orderDir}
      LIMIT  $${limitParam}
      OFFSET $${offsetParam}
    `;

    const rows: any[] = await this.dataSource.query(sql, params);
    const totalRecords = rows.length > 0 ? Number(rows[0].totalRecords) : 0;

    const records = rows.map((r) => this.mapIssueRow(r));
    return { records, totalRecords };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Endpoint 3 — PO-wise drill-down tree
  //   PO → JMC → (Report | Invoice → Book Payment → Bank Transfer)
  //   Pagination is at the PO level; everything under each PO is fully nested.
  //   Every node carries its id + number + status so the UI can navigate to it.
  //   report/invoice = null means "not created yet" (MISSING). Reports apply to
  //   PURCHASE only; SALE bank transfers hang directly off the invoice.
  // ─────────────────────────────────────────────────────────────────────────
  async getPoBreakdown(query: GetPoBreakdownDto, userId: string, activeRole?: string) {
    const { companyId, partyType, poId, page = 1, pageSize = 10 } = query;
    // Without siteId: every site the user can read (all of them for office roles).
    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      query.siteId,
    );
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };

    const params: any[] = [];
    let idx = 1;
    let filters = '';
    if (siteIds) {
      filters += ` AND po."siteId" = ANY($${idx})`;
      params.push(siteIds);
      idx++;
    }
    if (companyId?.length) {
      filters += ` AND s."companyId" = ANY($${idx})`;
      params.push(companyId);
      idx++;
    }
    if (partyType) {
      filters += ` AND po."partyType" = $${idx}`;
      params.push(partyType);
      idx++;
    }
    if (poId?.length) {
      filters += ` AND po.id = ANY($${idx})`;
      params.push(poId);
      idx++;
    }
    const limit = pageSize;
    const offset = (page - 1) * pageSize;
    params.push(limit, offset);
    const limitP = idx++;
    const offsetP = idx++;

    // 1) POs (paginated)
    const poRows: any[] = await this.dataSource.query(
      `SELECT po.id, po."poNumber", po."poDate", po."partyType", po."approvalStatus" AS status,
              po."taxableAmount", po."gstAmount", po."gstPercentage", po."totalAmount",
              (po."fileKey" IS NOT NULL AND po."fileKey" <> '') AS "hasUpload",
              COALESCE(po."isSystemGenerated", false) AS "isSystemGenerated",
              s.id AS "siteId", s.name AS "siteName", s.city AS "siteCity", s.state AS "siteState",
              s.status AS "siteStatus",
              co.name AS "companyName",
              COALESCE(${partyNameSql('ct')}, ${partyNameSql('v')}) AS "partyName",
              COUNT(*) OVER() AS "totalRecords"
       FROM purchase_orders po
       JOIN sites s ON s.id = po."siteId" AND s."deletedAt" IS NULL
       LEFT JOIN companies co ON co.id = s."companyId" AND co."deletedAt" IS NULL
       LEFT JOIN contractors ct ON ct.id = po."contractorId" AND ct."deletedAt" IS NULL
       LEFT JOIN vendors v ON v.id = po."vendorId" AND v."deletedAt" IS NULL
       WHERE po."deletedAt" IS NULL ${filters}
       ORDER BY po."createdAt" DESC
       LIMIT $${limitP} OFFSET $${offsetP}`,
      params,
    );

    const totalRecords = poRows.length > 0 ? Number(poRows[0].totalRecords) : 0;
    const poIds = poRows.map((p) => p.id);

    if (!poIds.length) return { records: [], totalRecords: 0 };

    // 2) JMCs of these POs
    const jmcRows: any[] = await this.dataSource.query(
      // Placeholders stay in THIS one: the invoice hangs off them, so dropping them would drop a
      // No-JMC invoice out of the PO's chain altogether. They are labelled instead of hidden.
      `SELECT id, "jmcNumber", "jmcDate", "poId", "approvalStatus" AS status, "isNoJmc",
              "isSystemGenerated", ("fileKey" IS NOT NULL) AS "hasUpload"
       FROM jmcs WHERE "poId" = ANY($1) AND "deletedAt" IS NULL ORDER BY "createdAt" ASC`,
      [poIds],
    );
    const jmcIds = jmcRows.map((j) => j.id);

    // 3) Reports (PURCHASE) + 4) Invoices — both 1:1 with JMC
    const [reportRows, invoiceRows]: [any[], any[]] = jmcIds.length
      ? await Promise.all([
          this.dataSource.query(
            `SELECT id, "reportNumber", "reportDate", "jmcId", "approvalStatus" AS status,
                    ("fileKey" IS NOT NULL) AS "hasUpload"
             FROM site_reports WHERE "jmcId" = ANY($1) AND "deletedAt" IS NULL`,
            [jmcIds],
          ),
          this.dataSource.query(
            // Net payable is what the payment actually covers: taxable − TDS when GST is held
            // (the GST is settled separately), taxable + GST − TDS otherwise. The gross
            // totalAmount is never fully "paid", so measuring against it showed every paid
            // invoice as still owing.
            `SELECT id, "invoiceNumber", "invoiceDate", "jmcId", "approvalStatus" AS status,
                    "partyType", "taxableAmount", "gstAmount", "gstPercentage",
                    "tdsAmount", "tdsPercentage", "isGstHold",
                    "totalAmount", COALESCE("paidTotal", 0) AS "paidTotal",
                    COALESCE("bookedTotal", 0) AS "bookedTotal",
                    ("fileKey" IS NOT NULL AND "fileKey" <> '') AS "hasUpload",
                    COALESCE("advanceSettledAmount", 0) AS "advanceSettledAmount",
                    CASE WHEN "isGstHold" = true
                         THEN COALESCE("taxableAmount", 0) - COALESCE("tdsAmount", 0)
                         ELSE COALESCE("taxableAmount", 0) + COALESCE("gstAmount", 0) - COALESCE("tdsAmount", 0)
                    END AS "netPayable"
             FROM site_invoices WHERE "jmcId" = ANY($1) AND "deletedAt" IS NULL`,
            [jmcIds],
          ),
        ])
      : [[], []];
    const invoiceIds = invoiceRows.map((i) => i.id);

    // 5) Book payments (PURCHASE) of these invoices
    const bpRows: any[] = invoiceIds.length
      ? await this.dataSource.query(
          `SELECT id, "invoiceId", "bookingDate", "paymentTotalAmount", "hasTransfer",
                  "sourceType", "approvalStatus" AS status
           FROM book_payments WHERE "invoiceId" = ANY($1) AND "deletedAt" IS NULL
           ORDER BY "createdAt" ASC`,
          [invoiceIds],
        )
      : [];
    const bpIds = bpRows.map((b) => b.id);

    // 5b) Advances of these POs — a sibling of the JMC subtree, not part of it. An advance exists
    // precisely because no JMC was raised, so it hangs directly off the PO.
    // Vendor advance: booked / paid come off its own book payments (created on approval).
    // Contractor advance: no booking — what came in is its receipts, so booked = paid = received.
    const advanceRows: any[] = await this.dataSource.query(
      `SELECT a.id, a."poId", a."partyType", a."advanceNumber", a."advanceDate", a.amount,
              a."settledAmount", a."recoveredAmount",
              a."approvalStatus" AS status,
              (a."fileKey" IS NOT NULL AND a."fileKey" <> '') AS "hasUpload",
              CASE WHEN a."partyType" = 'SALE' THEN COALESCE(rc.total, 0)
                   ELSE COALESCE(bk.booked, 0) END AS "bookedAmount",
              CASE WHEN a."partyType" = 'SALE' THEN COALESCE(rc.total, 0)
                   ELSE COALESCE(bk.paid, 0) END AS "paidAmount",
              COALESCE(bk."lastPaidAt", rc."lastPaidAt") AS "lastPaidAt",
              COALESCE(bk."utrNumber", rc."utrNumber") AS "utrNumber",
              pl.id AS "pendingLossId", pl.amount AS "pendingLossAmount"
         FROM advance_payments a
         -- Loss (vendor) / retained (contractor) waiting for approval: one at a time per advance.
         LEFT JOIN LATERAL (
           SELECT l.id, l.amount
             FROM advance_losses l
            WHERE l."advancePaymentId" = a.id AND l."deletedAt" IS NULL
              AND l."approvalStatus" = 'PENDING'
            ORDER BY l."createdAt" ASC
            LIMIT 1
         ) pl ON true
         LEFT JOIN LATERAL (
           SELECT SUM(b."paymentTotalAmount") AS booked,
                  SUM(b."paymentTotalAmount") FILTER (WHERE b."hasTransfer" = true) AS paid,
                  MAX(bt."transferDate") AS "lastPaidAt",
                  MAX(bt."utrNumber") AS "utrNumber"
             FROM book_payments b
             LEFT JOIN bank_transfers bt ON bt."bookPaymentId" = b.id AND bt."deletedAt" IS NULL
            WHERE b."advancePaymentId" = a.id AND b."deletedAt" IS NULL
         ) bk ON true
         LEFT JOIN LATERAL (
           SELECT SUM(t."transferAmount") AS total,
                  MAX(t."transferDate") AS "lastPaidAt",
                  MAX(t."utrNumber") AS "utrNumber"
             FROM bank_transfers t
            WHERE t."advancePaymentId" = a.id AND t."partyType" = 'SALE'
              AND t."direction" = 'RECEIVED'
              AND t."deletedAt" IS NULL AND t."approvalStatus" <> 'REJECTED'
         ) rc ON true
        WHERE a."poId" = ANY($1) AND a."deletedAt" IS NULL
        ORDER BY a."advanceDate" ASC, a."createdAt" ASC`,
      [poIds],
    );

    // GST / TDS register status of every invoice — what happened to the tax after payment.
    const taxStatusByInvoice = await loadInvoiceTaxStatus(this.dataSource, invoiceIds);
    const advanceByPo = new Map<string, any[]>();
    for (const a of advanceRows) {
      (advanceByPo.get(a.poId) ?? advanceByPo.set(a.poId, []).get(a.poId))!.push(a);
    }

    // 6) Bank transfers — SALE: by invoiceId; PURCHASE: by bookPaymentId
    const btRows: any[] = invoiceIds.length
      ? await this.dataSource.query(
          // Vendor transfers carry a payment advice; whether it was emailed to the vendor is the
          // last step of the chain.
          `SELECT t.id, t."invoiceId", t."bookPaymentId", t."transferDate", t."utrNumber",
                  t."transferAmount", t."paymentType", t."approvalStatus" AS status,
                  pa.id AS "adviceId", pa."referenceNumber" AS "adviceReference",
                  pa."generatedAt" AS "adviceGeneratedAt",
                  EXISTS (SELECT 1 FROM payment_advice_email_logs l
                           WHERE l."paymentAdviceId" = pa.id AND l."deletedAt" IS NULL) AS "adviceEmailed"
           FROM bank_transfers t
           LEFT JOIN payment_advices pa ON pa."bankTransferId" = t.id AND pa."deletedAt" IS NULL
           WHERE (t."invoiceId" = ANY($1) OR t."bookPaymentId" = ANY($2)) AND t."deletedAt" IS NULL
           ORDER BY t."createdAt" ASC`,
          [invoiceIds, bpIds.length ? bpIds : ['00000000-0000-0000-0000-000000000000']],
        )
      : [];

    // ── group into maps ──
    const jmcByPo = new Map<string, any[]>();
    for (const j of jmcRows) (jmcByPo.get(j.poId) ?? jmcByPo.set(j.poId, []).get(j.poId))!.push(j);
    const reportByJmc = new Map<string, any>();
    for (const r of reportRows) reportByJmc.set(r.jmcId, r);
    const invoiceByJmc = new Map<string, any>();
    for (const i of invoiceRows) invoiceByJmc.set(i.jmcId, i);
    const bpByInvoice = new Map<string, any[]>();
    for (const b of bpRows)
      (bpByInvoice.get(b.invoiceId) ?? bpByInvoice.set(b.invoiceId, []).get(b.invoiceId))!.push(b);
    const btByInvoice = new Map<string, any[]>();
    const btByBookPayment = new Map<string, any[]>();
    for (const t of btRows) {
      if (t.bookPaymentId)
        (btByBookPayment.get(t.bookPaymentId) ??
          btByBookPayment.set(t.bookPaymentId, []).get(t.bookPaymentId))!.push(t);
      else if (t.invoiceId)
        (btByInvoice.get(t.invoiceId) ?? btByInvoice.set(t.invoiceId, []).get(t.invoiceId))!.push(
          t,
        );
    }

    const num = (n: any) => (n == null ? 0 : Number(n));
    const mapBt = (t: any) => ({
      id: t.id,
      transferDate: t.transferDate,
      utrNumber: t.utrNumber,
      transferAmount: num(t.transferAmount),
      // REGULAR | GST — a GST transfer is held GST released / received, not the invoice payment.
      paymentType: t.paymentType ?? 'REGULAR',
      status: t.status,
      paymentAdvice: t.adviceId
        ? {
            id: t.adviceId,
            referenceNumber: t.adviceReference,
            generatedAt: t.adviceGeneratedAt,
            isEmailed: !!t.adviceEmailed,
          }
        : null,
    });

    // Empty status-count bucket helper.
    const bucket = () => ({ total: 0, approved: 0, pending: 0, rejected: 0 });
    const tally = (b: any, status: string) => {
      b.total++;
      if (status === 'APPROVED') b.approved++;
      else if (status === 'REJECTED') b.rejected++;
      else b.pending++; // treat any non-approved/rejected as pending
    };

    // Page-level rollup across the returned POs.
    const summary = {
      poCount: poRows.length,
      po: bucket(),
      jmc: bucket(),
      report: { applicable: 0, present: 0, missing: 0 }, // PURCHASE only
      invoice: { ...bucket(), missing: 0 },
      bookPayment: { total: 0, withTransfer: 0, withoutTransfer: 0 },
      advance: { total: 0, unsettled: 0, unsettledAmount: 0 },
      amounts: { invoiceTotal: 0, paid: 0, remaining: 0 },
    };

    const records = poRows.map((po) => {
      const isPurchase = po.partyType === 'PURCHASE';
      const jmcs = (jmcByPo.get(po.id) ?? []).map((j) => {
        const report = reportByJmc.get(j.id);
        const inv = invoiceByJmc.get(j.id);
        return {
          id: j.id,
          jmcNumber: j.isNoJmc ? 'No JMC' : j.jmcNumber,
          isNoJmc: !!j.isNoJmc,
          jmcDate: j.jmcDate,
          status: j.status,
          // System-generated (created in-app with items) vs upload-only, and whether a signed
          // file is attached. A JMC can be system-generated AND have an upload.
          isSystemGenerated: j.isSystemGenerated,
          hasUpload: j.hasUpload,
          // hasReport / hasInvoice must reflect a REAL document. Reports: file attached
          // (fileKey); "No report" markers have a row but no upload. Invoices: invoiceNumber
          // (the "No Invoice / bill later" marker never gets a number).
          hasReport: !!report && report.hasUpload,
          hasInvoice: !!inv && inv.invoiceNumber != null,
          // Reports apply to PURCHASE only; null => not created (MISSING).
          report: report
            ? {
                id: report.id,
                reportNumber: report.reportNumber,
                reportDate: report.reportDate,
                status: report.status,
              }
            : null,
          // null => invoice not created (MISSING).
          invoice: inv
            ? {
                id: inv.id,
                invoiceNumber: inv.invoiceNumber,
                invoiceDate: inv.invoiceDate,
                status: inv.status,
                hasUpload: !!inv.hasUpload,
                // The invoice's tax split, as the invoice list shows it.
                taxableAmount: num(inv.taxableAmount),
                gstAmount: num(inv.gstAmount),
                gstPercentage: inv.gstPercentage == null ? null : num(inv.gstPercentage),
                tdsAmount: num(inv.tdsAmount),
                tdsPercentage: inv.tdsPercentage == null ? null : num(inv.tdsPercentage),
                isGstHold: !!inv.isGstHold,
                totalAmount: num(inv.totalAmount),
                paidTotal: num(inv.paidTotal),
                netPayable: num(inv.netPayable),
                advanceSettledAmount: num(inv.advanceSettledAmount),
                // Still to pay / receive on the invoice itself — net payable less advances
                // settled against it and what has been paid. Held GST and TDS are tracked in
                // `gst` / `tds`, not here.
                remaining: Math.max(
                  Number(
                    (
                      num(inv.netPayable) -
                      num(inv.advanceSettledAmount) -
                      num(inv.paidTotal)
                    ).toFixed(2),
                  ),
                  0,
                ),
                gst: taxStatusByInvoice.get(inv.id)?.gstStatus ?? null,
                tds: taxStatusByInvoice.get(inv.id)?.tdsStatus ?? null,
                // Same payment summary as the invoice list (none for a "No invoice" marker).
                paymentSummary:
                  inv.invoiceNumber != null
                    ? buildInvoicePaymentSummary(inv, taxStatusByInvoice.get(inv.id))
                    : null,
                // PURCHASE: payments hang off book payments; SALE: bank transfers direct on invoice.
                bookPayments: (bpByInvoice.get(inv.id) ?? []).map((bp) => ({
                  id: bp.id,
                  bookingDate: bp.bookingDate,
                  paymentTotalAmount: num(bp.paymentTotalAmount),
                  status: bp.status,
                  hasTransfer: bp.hasTransfer,
                  // INVOICE | GST_RELEASE — a GST release is the invoice's held GST paid out.
                  sourceType: bp.sourceType,
                  bankTransfers: (btByBookPayment.get(bp.id) ?? []).map(mapBt),
                })),
                bankTransfers: (btByInvoice.get(inv.id) ?? []).map(mapBt),
              }
            : null,
        };
      });

      // ── per-PO rollup counts ──
      const counts = {
        jmc: bucket(),
        report: { applicable: 0, present: 0, missing: 0 },
        invoice: { ...bucket(), missing: 0 },
        bookPayment: { total: 0, withTransfer: 0, withoutTransfer: 0 },
        advance: { total: 0, unsettled: 0, unsettledAmount: 0 },
        amounts: { invoiceTotal: 0, paid: 0, remaining: 0 },
      };
      for (const j of jmcs) {
        tally(counts.jmc, j.status);
        if (isPurchase) {
          counts.report.applicable++;
          if (j.hasReport) counts.report.present++;
          else counts.report.missing++;
        }
        counts.invoice.total++;
        if (j.invoice) {
          if (j.invoice.status === 'APPROVED') counts.invoice.approved++;
          else if (j.invoice.status === 'REJECTED') counts.invoice.rejected++;
          else counts.invoice.pending++;
          counts.amounts.invoiceTotal += j.invoice.totalAmount;
          counts.amounts.paid += j.invoice.paidTotal;
          counts.amounts.remaining += j.invoice.remaining;
          for (const bp of j.invoice.bookPayments) {
            counts.bookPayment.total++;
            if (bp.hasTransfer) counts.bookPayment.withTransfer++;
            else counts.bookPayment.withoutTransfer++;
          }
        } else {
          counts.invoice.missing++;
        }
      }

      // fold into page summary
      tally(summary.po, po.status);
      summary.jmc.total += counts.jmc.total;
      summary.jmc.approved += counts.jmc.approved;
      summary.jmc.pending += counts.jmc.pending;
      summary.jmc.rejected += counts.jmc.rejected;
      summary.report.applicable += counts.report.applicable;
      summary.report.present += counts.report.present;
      summary.report.missing += counts.report.missing;
      summary.invoice.total += counts.invoice.total;
      summary.invoice.approved += counts.invoice.approved;
      summary.invoice.pending += counts.invoice.pending;
      summary.invoice.rejected += counts.invoice.rejected;
      summary.invoice.missing += counts.invoice.missing;
      summary.bookPayment.total += counts.bookPayment.total;
      summary.bookPayment.withTransfer += counts.bookPayment.withTransfer;
      summary.bookPayment.withoutTransfer += counts.bookPayment.withoutTransfer;
      summary.amounts.invoiceTotal += counts.amounts.invoiceTotal;
      summary.amounts.paid += counts.amounts.paid;
      summary.amounts.remaining += counts.amounts.remaining;

      // Advances sit next to the JMC subtree rather than inside it. Only APPROVED ones with a
      // balance count as outstanding — pending has committed nothing, rejected is void.
      const advances = (advanceByPo.get(po.id) ?? []).map((a) => ({
        id: a.id,
        advanceNumber: a.advanceNumber,
        advanceDate: a.advanceDate,
        partyType: a.partyType,
        amount: num(a.amount),
        // Invoice-adjusted part; approved refunds / write-offs are in recoveredAmount.
        settledAmount: num(a.settledAmount) - num(a.recoveredAmount),
        recoveredAmount: num(a.recoveredAmount),
        unsettled: num(a.amount) - num(a.settledAmount),
        status: a.status,
        hasUpload: !!a.hasUpload,
        bookedAmount: num(a.bookedAmount),
        paidAmount: num(a.paidAmount),
        lastPaidAt: a.lastPaidAt ?? null,
        utrNumber: a.utrNumber ?? null,
        pendingLoss: a.pendingLossId
          ? {
              id: a.pendingLossId,
              amount: num(a.pendingLossAmount),
            }
          : null,
      }));
      const outstanding = advances.filter((a) => a.status === 'APPROVED' && a.unsettled > 0);
      counts.advance = {
        total: advances.length,
        unsettled: outstanding.length,
        unsettledAmount: outstanding.reduce((sum, a) => sum + a.unsettled, 0),
      };
      summary.advance.total += counts.advance.total;
      summary.advance.unsettled += counts.advance.unsettled;
      summary.advance.unsettledAmount += counts.advance.unsettledAmount;

      return {
        id: po.id,
        poNumber: po.poNumber,
        poDate: po.poDate,
        partyType: po.partyType,
        status: po.status,
        // A system-generated PO has no signed copy to upload.
        hasUpload: !!po.hasUpload,
        isSystemGenerated: !!po.isSystemGenerated,
        taxableAmount: num(po.taxableAmount),
        gstAmount: num(po.gstAmount),
        gstPercentage: po.gstPercentage == null ? null : num(po.gstPercentage),
        totalAmount: num(po.totalAmount),
        partyName: po.partyName ?? null,
        site: {
          id: po.siteId,
          name: po.siteName,
          city: po.siteCity ?? null,
          state: po.siteState ?? null,
          status: po.siteStatus ?? null,
          companyName: po.companyName ?? null,
        },
        counts,
        advances,
        jmcs,
      };
    });

    return { summary, records, totalRecords };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Private helpers
  // ─────────────────────────────────────────────────────────────────────────

  private mapIssueRow(r: any) {
    const status = r.overallStatus as OverallStatus;
    const isPurchase = r.partyType === 'PURCHASE';

    // An advance row is PO-anchored: there is no JMC, report, invoice or payment to describe, so
    // the whole chain below would be a row of nulls dressed up as MISSING states. Returned early
    // with `jmc: null` and an `advance` node instead — the contract change called out in the spec.
    if (status === OverallStatus.ADVANCE_UNSETTLED) {
      const unsettled = Number(r.advanceUnsettled ?? 0);
      return {
        siteId: r.siteId,
        siteName: r.siteName,
        companyName: r.companyName,

        jmcId: null,
        jmcNumber: null,
        jmcDate: r.jmcDate, // the advance date, so shared sorting and date filters still work
        partyType: r.partyType,
        partyName: r.partyName ?? null,
        poId: r.poId,
        poNumber: r.poNumber,

        overallStatus: status,
        nextAction: `${NEXT_ACTION[status]} — ₹${unsettled.toLocaleString('en-IN')} outstanding`,

        chain: {
          po: { id: r.poId, number: r.poNumber, status: r.poStatus },
          jmc: null,
          report: { id: null, status: 'N/A' },
          invoice: { id: null, status: 'MISSING', reason: null, amount: null },
          bookPayment: { id: null, status: 'N/A', paymentAmount: null },
          bankTransfer: {
            status: 'N/A',
            transferredAmount: null,
            invoiceAmount: null,
            percentage: null,
          },
          advance: {
            id: r.advanceId,
            number: r.advanceNumber,
            amount: r.advanceAmount ? Number(r.advanceAmount) : null,
            unsettled,
          },
        },
      };
    }

    // Dynamic next-action for partial bank transfer
    let nextAction: string | null = NEXT_ACTION[status];
    if (status === OverallStatus.BANK_TRANSFER_PARTIAL && r.invoiceTaxableAmount) {
      const invoiceAmt = Number(r.invoiceTaxableAmount);
      const invoiceTds = Number(r.invoiceTdsAmount ?? 0);
      const netPayable = invoiceAmt - invoiceTds;
      const transferred = Number(r.paidTotal);
      const remaining = netPayable - transferred;
      nextAction = `₹${remaining.toLocaleString('en-IN')} of ₹${netPayable.toLocaleString(
        'en-IN',
      )} remaining to be transferred`;
    }

    // ── Chain: Report ──────────────────────────────────────────────────────
    let reportChain: any;
    if (isPurchase) {
      reportChain = r.reportId
        ? { id: r.reportId, status: 'UPLOADED' }
        : { id: null, status: 'MISSING' };
    } else {
      reportChain = { id: null, status: 'N/A' };
    }

    // ── Chain: Invoice ─────────────────────────────────────────────────────
    let invoiceChain: any;
    if (!r.invoiceId) {
      // Determine blocked reason
      const blockedReason =
        isPurchase && !r.reportId ? 'Report must be uploaded before invoice can be created' : null;
      invoiceChain = {
        id: null,
        status: blockedReason ? 'BLOCKED' : 'MISSING',
        reason: blockedReason,
        amount: null,
      };
    } else {
      invoiceChain = {
        id: r.invoiceId,
        status: r.invoiceStatus,
        reason: null,
        amount: r.invoiceTotalAmount ? Number(r.invoiceTotalAmount) : null,
      };
    }

    // ── Chain: Book Payment ────────────────────────────────────────────────
    let bookPaymentChain: any;
    if (!isPurchase) {
      bookPaymentChain = { id: null, status: 'N/A', paymentAmount: null };
    } else if (!r.bookPaymentId) {
      bookPaymentChain = { id: null, status: 'NOT_STARTED', paymentAmount: null };
    } else {
      bookPaymentChain = {
        id: r.bookPaymentId,
        status: 'DONE',
        paymentAmount: r.paymentTotalAmount ? Number(r.paymentTotalAmount) : null,
      };
    }

    // ── Chain: Bank Transfer ───────────────────────────────────────────────
    let bankTransferChain: any;
    if (!r.invoiceId || r.invoiceStatus !== 'APPROVED') {
      bankTransferChain = {
        status: 'N/A',
        transferredAmount: null,
        invoiceAmount: null,
        percentage: null,
      };
    } else if (isPurchase) {
      // PURCHASE: 1:1 with book payment, check hasTransfer flag
      const done = r.hasTransfer === true;
      bankTransferChain = {
        status: done ? 'DONE' : r.bookPaymentId ? 'NOT_STARTED' : 'N/A',
        transferredAmount: done && r.paymentTotalAmount ? Number(r.paymentTotalAmount) : null,
        invoiceAmount: r.invoiceTaxableAmount ? Number(r.invoiceTaxableAmount) : null,
        percentage: done ? 100 : 0,
      };
    } else {
      // SALE: multiple partial transfers — use paidTotal vs taxableAmount
      const paidTotal = Number(r.paidTotal);
      const taxable = Number(r.invoiceTaxableAmount);
      const percentage = taxable > 0 ? Math.round((paidTotal / taxable) * 100) : 0;
      const btStatus = paidTotal >= taxable ? 'DONE' : paidTotal > 0 ? 'PARTIAL' : 'NOT_STARTED';
      bankTransferChain = {
        status: btStatus,
        transferredAmount: paidTotal,
        invoiceAmount: taxable,
        percentage,
      };
    }

    return {
      siteId: r.siteId,
      siteName: r.siteName,
      companyName: r.companyName,

      jmcId: r.jmcId,
      jmcNumber: r.jmcNumber,
      jmcDate: r.jmcDate,
      partyType: r.partyType,
      partyName: r.partyName ?? null,
      poId: r.poId,
      poNumber: r.poNumber,

      overallStatus: status,
      nextAction,

      chain: {
        po: {
          id: r.poId,
          number: r.poNumber,
          status: r.poStatus,
        },
        jmc: {
          id: r.jmcId,
          number: r.jmcNumber,
          status: r.jmcStatus,
        },
        // Present on every row so the shape is uniform; only advance rows carry a value.
        advance: null,
        report: reportChain,
        invoice: invoiceChain,
        bookPayment: bookPaymentChain,
        bankTransfer: bankTransferChain,
      },
    };
  }
}
