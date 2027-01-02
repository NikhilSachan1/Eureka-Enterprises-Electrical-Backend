import {
  ADVANCE_MONEY_MOVED_SQL,
  transferIsRefundSql,
  transferSettlesSql,
} from '../../common/financials/advance-closure.helper';
import { partyNameSql } from 'src/modules/common/financials/party-name.helper';

/**
 * Analytics SQL Queries
 * Optimized raw SQL queries for analytics calculations
 *
 * Note: All queries use parameterized values to prevent SQL injection
 */

/**
 * Expense categories excluded from profitability calculations.
 * These are one-time / settlement / non-operational costs that should not
 * reduce site-level profitability figures.
 *
 * Categories: Asset Loss Recovery, Gratuity, FnF Settlement, Encashment, Performance Bonus
 */
const EXCLUDED_EXPENSE_CATEGORIES_SQL = `
  AND LOWER(COALESCE(e.category, '')) NOT IN (
    'asset_loss_recovery',
    'gratuity',
    'fnf_settlement',
    'encashment',
    'performance_bonus'
  )
`;

// ==================== PROJECT P&L ====================
//
// The P&L formula itself is in project-pnl.helper.ts. These queries give the bank side of it.

/** SQL: an employee's full name, or their code when the name is empty. */
const employeeNameSql = (u = 'u'): string => `
  COALESCE(
    NULLIF(TRIM(COALESCE(${u}."firstName",'') || ' ' || COALESCE(${u}."lastName",'')), ''),
    ${u}."employeeId"::text
  )`;

/** SQL: the bank transfer (and its booking, if any) is live — not deleted or rejected. */
export const bankTransferCountsSql = (bt = 'bt', bp = 'bp'): string => `
  ${bt}."deletedAt" IS NULL
  AND ${bt}."approvalStatus" <> 'REJECTED'
  AND (${bt}."bookPaymentId" IS NULL OR (${bp}."deletedAt" IS NULL AND ${bp}."approvalStatus" <> 'REJECTED'))`;

/** SQL: the TDS challan is a live deposit of vendor TDS (reverted challans left out). */
export const tdsDepositedCountsSql = (tp = 'tp'): string => `
  ${tp}."partyType" = 'PURCHASE'
  AND ${tp}."approvalStatus" = 'APPROVED'
  AND ${tp}."revertedAt" IS NULL
  AND ${tp}."deletedAt" IS NULL`;

/**
 * SQL: the invoice a transfer is against (if any) counts in the P&L — approved and live, like every
 * invoice figure of the P&L (getSiteInvoiceFinancialsQuery). Needs the joins `inv` (site_invoices
 * on the transfer's or booking's invoice) and `ipo` (its purchase order).
 */
const transferInvoiceCountsSql = `
  (inv.id IS NULL OR (inv."approvalStatus" = 'APPROVED' AND inv."deletedAt" IS NULL
                      AND ipo.id IS NOT NULL AND ipo."deletedAt" IS NULL))`;

/**
 * Bank money per site, as it is in the bank (GST included):
 *  - salesReceived   — received from the contractor (against invoices, GST receipts, anything but
 *                      contractor advances): money in of the P&L. A contractor advance and money
 *                      given back from it are left out — the advance counts as money in when an
 *                      invoice adjusts it or it is retained. Money against an invoice that is not
 *                      approved yet (or deleted) is left out too, until the invoice counts: else
 *                      the P&L would have its money without its GST and TDS.
 *  - contractorCash  — everything received from the contractor less what we gave back: advances and
 *                      money against unapproved invoices included (cash invested, not the P&L)
 *  - vendorPaid      — paid to vendors: invoice payments, GST releases and advances
 *                      (information: vendor bills vs bank; the P&L counts purchases at taxable value)
 *  - vendorRefunded  — vendor refunds received back
 *  - vendorAdvancePaid — the advance part of vendorPaid (information)
 */
export const getSitesBankFlowQuery = (siteIds: string[]) => ({
  query: `
    SELECT
      bt."siteId",
      COALESCE(SUM(bt."transferAmount") FILTER (
        WHERE bt."partyType" = 'SALE' AND bt."advancePaymentId" IS NULL
          AND ${transferInvoiceCountsSql} AND ${transferSettlesSql('bt')}), 0)
      - COALESCE(SUM(bt."transferAmount") FILTER (
        WHERE bt."partyType" = 'SALE' AND bt."advancePaymentId" IS NULL
          AND ${transferInvoiceCountsSql} AND NOT ${transferSettlesSql(
    'bt',
  )}), 0) AS "salesReceived",
      COUNT(*) FILTER (
        WHERE bt."partyType" = 'SALE' AND bt."advancePaymentId" IS NULL
          AND ${transferInvoiceCountsSql})::int                                  AS "receiptCount",
      COALESCE(SUM(CASE WHEN ${transferSettlesSql('bt')} THEN bt."transferAmount"
                        ELSE -bt."transferAmount" END)
        FILTER (WHERE bt."partyType" = 'SALE'), 0)                               AS "contractorCash",
      COALESCE(SUM(bt."transferAmount") FILTER (
        WHERE bt."partyType" = 'PURCHASE' AND ${transferSettlesSql('bt')}), 0)  AS "vendorPaid",
      COALESCE(SUM(bt."transferAmount") FILTER (
        WHERE bt."partyType" = 'PURCHASE' AND ${transferSettlesSql('bt')}
          AND bp."advancePaymentId" IS NOT NULL), 0)                           AS "vendorAdvancePaid",
      COALESCE(SUM(bt."transferAmount") FILTER (
        WHERE bt."partyType" = 'PURCHASE' AND NOT ${transferSettlesSql(
          'bt',
        )}), 0) AS "vendorRefunded",
      COUNT(*) FILTER (WHERE bt."partyType" = 'PURCHASE')::int                   AS "paymentCount"
    FROM bank_transfers bt
    LEFT JOIN book_payments bp ON bp.id = bt."bookPaymentId"
    LEFT JOIN site_invoices inv ON inv.id = COALESCE(bt."invoiceId", bp."invoiceId")
    LEFT JOIN purchase_orders ipo ON ipo.id = inv."poId"
    WHERE bt."siteId" = ANY($1::uuid[])
      AND ${bankTransferCountsSql('bt', 'bp')}
    GROUP BY bt."siteId"
  `,
  params: [siteIds],
});

/**
 * Vendor TDS we deposited with the government by challan, per site (reverted challans left out).
 * Cash out of the project — the vendor was paid net of it.
 */
export const getSitesTdsDepositedQuery = (siteIds: string[]) => ({
  query: `
    SELECT tp."siteId", COALESCE(SUM(tp."netAmount"), 0)::numeric AS "tdsDeposited"
      FROM tds_payments tp
     WHERE tp."siteId" = ANY($1::uuid[])
       AND ${tdsDepositedCountsSql('tp')}
     GROUP BY tp."siteId"
  `,
  params: [siteIds],
});

/**
 * GST and contractor TDS register entries verified on the portal, per site: our sales GST (GSTR-1),
 * vendor GST we claim back (GSTR-2B, none from a freelancer) and TDS the contractor deducted
 * (Form 26AS). Only invoices that count in the P&L (getSiteInvoiceFinancialsQuery).
 */
export const getSitesVerifiedTaxQuery = (siteIds: string[]) => {
  const source = (table: string, kind: string, amount: string): string => `
    SELECT i."siteId", ${kind} AS kind, i.id AS "invoiceId",
           to_char(r."verifiedAt" AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date,
           to_char(COALESCE(i."invoiceDate", i."createdAt"::date), 'YYYY-MM-DD') AS "invoiceDate",
           COALESCE(r."${amount}", 0)::numeric AS amount,
           COALESCE(${partyNameSql('c')}, ${partyNameSql('v')}) AS "partyName",
           i."invoiceNumber"
      FROM ${table} r
      JOIN site_invoices i ON i.id = r."invoiceId"
                          AND i."approvalStatus" = 'APPROVED' AND i."deletedAt" IS NULL
      JOIN purchase_orders po ON po.id = i."poId" AND po."deletedAt" IS NULL
      LEFT JOIN contractors c ON c.id = i."contractorId"
      LEFT JOIN vendors v ON v.id = i."vendorId"
     WHERE i."siteId" = ANY($1::uuid[])
       AND r."isVerified" = true
       AND r."deletedAt" IS NULL`;
  return {
    query: `
      ${source(
        'gst_register_entries',
        `CASE WHEN i."partyType" = 'SALE' THEN 'SALES_GST' ELSE 'GST_CREDIT' END`,
        'gstAmount',
      )}
       AND (i."partyType" = 'SALE' OR v."vendorType" IS DISTINCT FROM 'FREELANCER')
      UNION ALL
      ${source('tds_register_entries', `'CONTRACTOR_TDS'`, 'tdsAmount')}
       AND i."partyType" = 'SALE'
    `,
    params: [siteIds],
  };
};

/**
 * Every bank transfer and TDS challan behind a site's cash figures, one row each: the same rows
 * getSitesBankFlowQuery (contractorCash, vendorPaid, vendorRefunded) and getSitesTdsDepositedQuery
 * add up.
 */
export const getSiteBankEntriesQuery = (siteId: string) => ({
  query: `
    SELECT
      CASE WHEN bt."partyType" = 'SALE' THEN 'CONTRACTOR' ELSE 'VENDOR' END AS kind,
      CASE WHEN bt."direction" = 'RECEIVED' THEN 'IN' ELSE 'OUT' END         AS direction,
      to_char(bt."transferDate", 'YYYY-MM-DD')                               AS date,
      bt."transferAmount"                                                    AS amount,
      COALESCE(${partyNameSql('c')}, ${partyNameSql(
    'v',
  )})                                              AS "partyName",
      inv."invoiceNumber",
      ap."advanceNumber",
      (bt."paymentType" = 'GST')                                             AS "isGst",
      bt."utrNumber",
      NULL::text                                                             AS period
    FROM bank_transfers bt
    LEFT JOIN book_payments bp ON bp.id = bt."bookPaymentId"
    LEFT JOIN site_invoices inv ON inv.id = COALESCE(bt."invoiceId", bp."invoiceId")
    LEFT JOIN advance_payments ap ON ap.id = COALESCE(bt."advancePaymentId", bp."advancePaymentId")
    LEFT JOIN contractors c ON c.id = bt."contractorId"
    LEFT JOIN vendors v ON v.id = bt."vendorId"
    WHERE bt."siteId" = $1
      AND bt."partyType" IN ('SALE', 'PURCHASE')
      AND ${bankTransferCountsSql('bt', 'bp')}
    UNION ALL
    SELECT
      'TDS', 'OUT', to_char(tp."paymentDate", 'YYYY-MM-DD'), tp."netAmount",
      COALESCE(${partyNameSql('c')}, ${partyNameSql(
    'v',
  )}), NULL, NULL, false, tp."utrNumber", tp."paymentMonth"
    FROM tds_payments tp
    LEFT JOIN contractors c ON c.id = tp."contractorId"
    LEFT JOIN vendors v ON v.id = tp."vendorId"
    WHERE tp."siteId" = $1
      AND ${tdsDepositedCountsSql('tp')}
  `,
  params: [siteId],
});

// ==================== EXECUTIVE DASHBOARD QUERIES ====================

/**
 * Get overall summary counts for executive dashboard
 */
export const getExecutiveSummaryQuery = (companyId?: string) => {
  const params: any[] = [];
  let companyFilter = '';

  if (companyId) {
    params.push(companyId);
    companyFilter = `AND s."companyId" = $${params.length}`;
  }

  return {
    query: `
      SELECT
        (SELECT COUNT(*) FROM sites s WHERE s."deletedAt" IS NULL ${companyFilter}) as "totalSites",
        (SELECT COUNT(*) FROM sites s WHERE s."deletedAt" IS NULL AND s.status = 'ONGOING' ${companyFilter}) as "activeSites",
        (SELECT COUNT(*) FROM companies WHERE "deletedAt" IS NULL) as "totalCompanies",
        (SELECT COUNT(*) FROM contractors WHERE "deletedAt" IS NULL) as "totalContractors",
        (SELECT COUNT(*) FROM users WHERE "deletedAt" IS NULL AND status = 'ACTIVE') as "totalEmployees"
    `,
    params,
  };
};

/**
 * Get sites grouped by status
 */
export const getSitesByStatusQuery = (companyId?: string) => {
  const params: any[] = [];
  let companyFilter = '';

  if (companyId) {
    params.push(companyId);
    companyFilter = `AND "companyId" = $${params.length}`;
  }

  return {
    query: `
      SELECT 
        status,
        COUNT(*) as count
      FROM sites
      WHERE "deletedAt" IS NULL ${companyFilter}
      GROUP BY status
      ORDER BY 
        CASE status 
          WHEN 'ONGOING' THEN 1 
          WHEN 'UPCOMING' THEN 2 
          WHEN 'HOLD' THEN 3 
          WHEN 'COMPLETED' THEN 4 
        END
    `,
    params,
  };
};

/**
 * Get financial overview (revenue, expenses, profit)
 */
export const getFinancialOverviewQuery = (
  companyId?: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [];
  const conditions: string[] = ['sd."deletedAt" IS NULL', 's."deletedAt" IS NULL'];

  if (companyId) {
    params.push(companyId);
    conditions.push(`s."companyId" = $${params.length}`);
  }

  // Apply date filter on document date
  if (startDate) {
    params.push(startDate);
    conditions.push(`sd."documentDate" >= $${params.length}::date`);
  }

  if (endDate) {
    params.push(endDate);
    conditions.push(`sd."documentDate" <= $${params.length}::date`);
  }

  return {
    query: `
      SELECT
        COALESCE(SUM(CASE WHEN sd.direction = 'RECEIVABLE' THEN sd."totalAmount" ELSE 0 END), 0) as "totalRevenue",
        COALESCE(SUM(CASE WHEN sd.direction = 'PAYABLE' THEN sd."totalAmount" ELSE 0 END), 0) as "totalExpenses",
        COALESCE(SUM(CASE 
          WHEN sd.direction = 'RECEIVABLE' AND sd."paymentStatus" = 'PENDING' THEN sd."totalAmount" 
          ELSE 0 
        END), 0) as "pendingReceivables",
        COALESCE(SUM(CASE 
          WHEN sd.direction = 'PAYABLE' AND sd."paymentStatus" = 'PENDING' THEN sd."totalAmount" 
          ELSE 0 
        END), 0) as "pendingPayables"
      FROM site_documents_financial sd
      INNER JOIN sites s ON sd."siteId" = s.id
      WHERE ${conditions.join(' AND ')}
    `,
    params,
  };
};

/**
 * Get dashboard alerts (upcoming deadlines, overdue items)
 */
export const getDashboardAlertsQuery = (companyId?: string) => {
  const params: any[] = [];
  let siteFilter = '';

  if (companyId) {
    params.push(companyId);
    siteFilter = `AND s."companyId" = $${params.length}`;
  }

  return {
    query: `
      SELECT
        (SELECT COUNT(*) FROM sites s 
          WHERE s."deletedAt" IS NULL 
          AND s."endDate" BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '30 days'
          AND s.status = 'ONGOING'
          ${siteFilter}) as "upcomingDeadlines",
        (SELECT COUNT(*) FROM site_documents_financial sd 
          INNER JOIN sites s ON sd."siteId" = s.id
          WHERE sd."deletedAt" IS NULL 
          AND s."deletedAt" IS NULL
          AND sd.direction = 'RECEIVABLE'
          AND sd."paymentStatus" != 'PAID'
          AND sd."dueDate" < CURRENT_DATE
          ${siteFilter}) as "overdueInvoices",
        (SELECT COUNT(*) FROM site_documents_financial sd 
          INNER JOIN sites s ON sd."siteId" = s.id
          WHERE sd."deletedAt" IS NULL 
          AND s."deletedAt" IS NULL
          AND sd.direction = 'PAYABLE'
          AND sd."paymentStatus" != 'PAID'
          AND sd."dueDate" < CURRENT_DATE
          ${siteFilter}) as "overduePayments"
    `,
    params,
  };
};

// ==================== SITE PROFITABILITY QUERIES ====================

type SiteProfitabilityDateFilters = {
  params: any[];
  siteDateFilterDoc: string;
  siteDateFilterExp: string;
  siteDateFilterFuel: string;
  siteDateFilterPayroll: string;
  payrollProrateLower: string;
  payrollProrateUpper: string;
};

/**
 * Shared date fragments for site profitability (documents, employee expenses, fuel).
 * Params always start with [siteId, ...].
 */
export function buildSiteProfitabilityDateFilters(
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
): SiteProfitabilityDateFilters {
  const params: any[] = [siteId];
  let dateFilterDoc = '';
  let dateFilterExp = '';
  let dateFilterFuel = '';
  let dateFilterPayroll = '';
  let payrollProrateLower = '';
  let payrollProrateUpper = '';
  let useSiteDates = false;

  if (startDate && endDate) {
    params.push(startDate, endDate);
    const lo = params.length - 1;
    const hi = params.length;
    dateFilterDoc = `AND sd."documentDate" >= $${lo}::date AND sd."documentDate" <= $${hi}::date`;
    dateFilterExp = `AND e."expenseDate"::date >= $${lo}::date AND e."expenseDate"::date <= $${hi}::date`;
    dateFilterFuel = `AND fe."fillDate"::date >= $${lo}::date AND fe."fillDate"::date <= $${hi}::date`;
    dateFilterPayroll = `AND make_date(p.year, p.month, 1) <= $${hi}::date AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= $${lo}::date`;
    payrollProrateLower = `$${lo}::date`;
    payrollProrateUpper = `$${hi}::date`;
  } else if (startDate) {
    params.push(startDate);
    const idx = params.length;
    dateFilterDoc = `AND sd."documentDate" >= $${idx}::date`;
    dateFilterExp = `AND e."expenseDate"::date >= $${idx}::date`;
    dateFilterFuel = `AND fe."fillDate"::date >= $${idx}::date`;
    dateFilterPayroll = `AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= $${idx}::date AND make_date(p.year, p.month, 1) <= COALESCE(site_info."endDate", CURRENT_DATE)`;
    payrollProrateLower = `$${idx}::date`;
    payrollProrateUpper = `COALESCE(site_info."endDate", CURRENT_DATE)`;
  } else if (endDate) {
    params.push(endDate);
    const idx = params.length;
    dateFilterDoc = `AND sd."documentDate" <= $${idx}::date`;
    dateFilterExp = `AND e."expenseDate"::date <= $${idx}::date`;
    dateFilterFuel = `AND fe."fillDate"::date <= $${idx}::date`;
    dateFilterPayroll = `AND make_date(p.year, p.month, 1) <= $${idx}::date AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= site_info."startDate"`;
    payrollProrateLower = `site_info."startDate"`;
    payrollProrateUpper = `$${idx}::date`;
  } else {
    useSiteDates = true;
  }

  const siteDateFilterDoc = useSiteDates
    ? `AND sd."documentDate" >= site_info."startDate" AND sd."documentDate" <= COALESCE(site_info."endDate", CURRENT_DATE)`
    : dateFilterDoc;
  const siteDateFilterExp = useSiteDates
    ? `AND e."expenseDate"::date >= site_info."startDate" AND e."expenseDate"::date <= COALESCE(site_info."endDate", CURRENT_DATE)`
    : dateFilterExp;
  const siteDateFilterFuel = useSiteDates
    ? `AND fe."fillDate"::date >= site_info."startDate" AND fe."fillDate"::date <= COALESCE(site_info."endDate", CURRENT_DATE)`
    : dateFilterFuel;
  const siteDateFilterPayroll = useSiteDates
    ? `AND make_date(p.year, p.month, 1) <= COALESCE(site_info."endDate", CURRENT_DATE) AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= site_info."startDate"`
    : dateFilterPayroll;
  const resolvedPayrollProrateLower = useSiteDates ? `site_info."startDate"` : payrollProrateLower;
  const resolvedPayrollProrateUpper = useSiteDates
    ? `COALESCE(site_info."endDate", CURRENT_DATE)`
    : payrollProrateUpper;

  return {
    params,
    siteDateFilterDoc,
    siteDateFilterExp,
    siteDateFilterFuel,
    siteDateFilterPayroll,
    payrollProrateLower: resolvedPayrollProrateLower,
    payrollProrateUpper: resolvedPayrollProrateUpper,
  };
}

/**
 * Get profitability data for a single site
 * Includes: Site Documents + Employee Expenses + Fuel Expenses (APPROVED only)
 *
 * Date Range Logic:
 * - If startDate/endDate provided: use those dates
 * - If not provided: use site's startDate to endDate (or current date if no endDate)
 *
 * Expense Linking:
 * - Employee expenses: linked via siteId OR via allocation during expense date
 * - Fuel expenses: linked via employee allocation during fill date
 */
export const getSiteProfitabilityQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const {
    params,
    siteDateFilterDoc,
    siteDateFilterExp,
    siteDateFilterFuel,
    siteDateFilterPayroll,
    payrollProrateLower,
    payrollProrateUpper,
  } = buildSiteProfitabilityDateFilters(siteId, startDate, endDate);

  return {
    query: `
      WITH site_info AS (
        SELECT id, name, status, "startDate", "endDate", "companyId"
        FROM sites
        WHERE id = $1 AND "deletedAt" IS NULL
      ),
      -- Get all employees currently or previously allocated to this site
      site_employees AS (
        SELECT DISTINCT sa."userId"
        FROM site_allocations sa
        WHERE sa."siteId" = $1 AND sa."deletedAt" IS NULL
      ),
      site_doc_totals AS (
        SELECT
          COALESCE(SUM(CASE WHEN sd.direction = 'RECEIVABLE' AND sd."documentType" = 'PO' THEN sd."totalAmount" ELSE 0 END), 0) as "totalPOValue",
          COALESCE(SUM(CASE WHEN sd.direction = 'RECEIVABLE' AND sd."documentType" = 'INVOICE' THEN sd."totalAmount" ELSE 0 END), 0) as "totalInvoiced",
          COALESCE(SUM(CASE WHEN sd.direction = 'RECEIVABLE' AND sd."documentType" = 'INVOICE' AND sd."paymentStatus" = 'PAID' THEN sd."totalAmount" ELSE 0 END), 0) as "collectedAmount",
          COALESCE(SUM(CASE WHEN sd.direction = 'RECEIVABLE' AND sd."documentType" = 'INVOICE' THEN sd."totalAmount" ELSE 0 END), 0) as "totalRevenue",
          COALESCE(SUM(CASE WHEN sd.direction = 'PAYABLE' THEN sd."totalAmount" ELSE 0 END), 0) as "contractorExpenses",
          COALESCE(SUM(CASE WHEN sd.direction = 'PAYABLE' AND sd."paymentStatus" = 'PAID' THEN sd."totalAmount" ELSE 0 END), 0) as "paidContractorExpenses",
          COUNT(sd.id) as "totalDocuments",
          COUNT(CASE WHEN sd.direction = 'RECEIVABLE' AND sd."documentType" = 'INVOICE' THEN 1 END) as "totalInvoicedCount"
        FROM site_documents_financial sd, site_info
        WHERE sd."siteId" = $1 AND sd."deletedAt" IS NULL ${siteDateFilterDoc}
      ),
      -- Employee expenses: directly linked via siteId OR via allocation during expense date
      -- Excludes non-operational settlement categories (asset loss recovery, gratuity, etc.)
      employee_expenses AS (
        SELECT COALESCE(SUM(e.amount), 0) as total
        FROM expenses e, site_info
        WHERE e."deletedAt" IS NULL
          AND e."approvalStatus" = 'approved'
          AND e."transactionType" = 'debit'
          AND e."isActive" = true
          AND LOWER(COALESCE(e.category, '')) NOT IN (
            'asset_loss_recovery', 'gratuity', 'fnf_settlement', 'encashment', 'performance_bonus'
          )
          AND (
            -- Directly linked to site
            e."siteId" = $1
            OR (
              -- Linked via allocation: employee was allocated to site during expense date
              e."userId" IN (SELECT "userId" FROM site_employees)
              AND EXISTS (
                SELECT 1 FROM site_allocations sa
                WHERE sa."userId" = e."userId"
                  AND sa."siteId" = $1
                  AND sa."deletedAt" IS NULL
                  AND e."expenseDate"::date >= sa."allocatedAt"
                  AND (sa."deallocatedAt" IS NULL OR e."expenseDate"::date <= sa."deallocatedAt")
              )
            )
          )
          ${siteDateFilterExp}
      ),
      -- Fuel expenses: linked via the employee who submitted the expense being allocated
      -- to this site at the time of the fuel fill date.
      -- (Same allocation-based approach as employee expenses — no vehicle_logs dependency.)
      fuel_expenses AS (
        SELECT COALESCE(SUM(fe."fuelAmount"), 0) as total
        FROM fuel_expenses fe
        CROSS JOIN site_info
        WHERE fe."deletedAt" IS NULL
          AND fe."approvalStatus" = 'approved'
          AND fe."transactionType" = 'debit'
          AND fe."isActive" = true
          AND fe."userId" IN (SELECT "userId" FROM site_employees)
          AND EXISTS (
            SELECT 1 FROM site_allocations sa
            WHERE sa."userId" = fe."userId"
              AND sa."siteId" = $1
              AND sa."deletedAt" IS NULL
              AND fe."fillDate"::date >= sa."allocatedAt"
              AND (sa."deallocatedAt" IS NULL OR fe."fillDate"::date <= sa."deallocatedAt")
          )
          ${siteDateFilterFuel}
      ),
      -- Payroll/Salary costs: pro-rated based on allocation days in each payroll month
      -- Only includes PAID or APPROVED payroll entries
      payroll_costs AS (
        SELECT COALESCE(SUM(
          p."netPayable" * (
            LEAST(
              COALESCE(sa."deallocatedAt", (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date),
              (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date,
              ${payrollProrateUpper}
            )
            -
            GREATEST(
              sa."allocatedAt",
              make_date(p.year, p.month, 1),
              ${payrollProrateLower}
            )
            + 1
          )::numeric
          /
          EXTRACT(DAY FROM (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day'))::numeric
        ), 0) as total
        FROM payroll p
        INNER JOIN site_allocations sa ON sa."userId" = p."userId"
        CROSS JOIN site_info
        WHERE p."deletedAt" IS NULL
          AND sa."siteId" = $1
          AND sa."deletedAt" IS NULL
          AND p.status IN ('PAID', 'APPROVED')
          AND make_date(p.year, p.month, 1) <= COALESCE(sa."deallocatedAt", CURRENT_DATE)
          AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= sa."allocatedAt"
          ${siteDateFilterPayroll}
      )
      SELECT
        s.id as "siteId",
        s.name as "siteName",
        c.name as "companyName",
        s.status,
        s."startDate",
        s."endDate",
        (COALESCE(s."endDate"::date, CURRENT_DATE) - s."startDate"::date) + 1 as "durationDays",
        
        -- Revenue from site documents
        sdt."totalPOValue",
        sdt."totalInvoiced",
        sdt."collectedAmount",
        sdt."totalRevenue",
        
        -- Expenses breakdown
        sdt."contractorExpenses",
        sdt."paidContractorExpenses",
        ee.total as "employeeExpenses",
        fue.total as "fuelExpenses",
        pc.total as "payrollCosts",
        (sdt."contractorExpenses" + ee.total + fue.total + pc.total) as "totalExpenses",
        
        -- Document count
        sdt."totalDocuments",
        sdt."totalInvoicedCount"
        
      FROM sites s
      LEFT JOIN companies c ON s."companyId" = c.id
      CROSS JOIN site_doc_totals sdt
      CROSS JOIN employee_expenses ee
      CROSS JOIN fuel_expenses fue
      CROSS JOIN payroll_costs pc
      WHERE s.id = $1 AND s."deletedAt" IS NULL
    `,
    params,
  };
};

/**
 * Payable site documents grouped by documentType (aligned with profitability date filters).
 */
export const getSiteExpensesByCategoryQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const { params, siteDateFilterDoc } = buildSiteProfitabilityDateFilters(
    siteId,
    startDate,
    endDate,
  );
  return {
    query: `
      WITH site_info AS (
        SELECT id, "startDate", "endDate"
        FROM sites
        WHERE id = $1 AND "deletedAt" IS NULL
      )
      SELECT
        sd."documentType" as category,
        COALESCE(SUM(sd."totalAmount"), 0)::numeric as amount,
        COUNT(sd.id)::int as count
      FROM site_documents_financial sd
      CROSS JOIN site_info
      WHERE sd."siteId" = $1
        AND sd."deletedAt" IS NULL
        AND sd.direction = 'PAYABLE'
        ${siteDateFilterDoc}
      GROUP BY sd."documentType"
      ORDER BY amount DESC
    `,
    params,
  };
};

/**
 * Employee expenses (expenses table) grouped by category — same scope as profitability employee_expenses.
 */
export const getSiteEmployeeExpensesByCategoryQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const { params, siteDateFilterExp } = buildSiteProfitabilityDateFilters(
    siteId,
    startDate,
    endDate,
  );
  return {
    query: `
      WITH site_info AS (
        SELECT id, "startDate", "endDate"
        FROM sites
        WHERE id = $1 AND "deletedAt" IS NULL
      ),
      site_employees AS (
        SELECT DISTINCT sa."userId"
        FROM site_allocations sa
        WHERE sa."siteId" = $1 AND sa."deletedAt" IS NULL
      )
      SELECT
        e.category,
        COALESCE(SUM(e.amount), 0)::numeric as amount,
        COUNT(e.id)::int as count
      FROM expenses e
      CROSS JOIN site_info
      WHERE e."deletedAt" IS NULL
        AND e."approvalStatus" = 'approved'
        AND e."transactionType" = 'debit'
        AND e."isActive" = true
        AND LOWER(COALESCE(e.category, '')) NOT IN (
          'asset_loss_recovery', 'gratuity', 'fnf_settlement', 'encashment', 'performance_bonus'
        )
        AND (
          e."siteId" = $1
          OR (
            e."userId" IN (SELECT "userId" FROM site_employees)
            AND EXISTS (
              SELECT 1 FROM site_allocations sa
              WHERE sa."userId" = e."userId"
                AND sa."siteId" = $1
                AND sa."deletedAt" IS NULL
                AND e."expenseDate"::date >= sa."allocatedAt"
                AND (sa."deallocatedAt" IS NULL OR e."expenseDate"::date <= sa."deallocatedAt")
            )
          )
        )
        ${siteDateFilterExp}
      GROUP BY e.category
      ORDER BY amount DESC
    `,
    params,
  };
};

/**
 * Fuel costs at site, grouped by vehicle (same scope as profitability fuel_expenses).
 * Fuel rows have no "category"; vehicle is the natural split.
 */
export const getSiteFuelExpensesByVehicleQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const { params, siteDateFilterFuel } = buildSiteProfitabilityDateFilters(
    siteId,
    startDate,
    endDate,
  );
  return {
    query: `
      WITH site_info AS (
        SELECT id, "startDate", "endDate"
        FROM sites
        WHERE id = $1 AND "deletedAt" IS NULL
      ),
      site_employees AS (
        SELECT DISTINCT sa."userId"
        FROM site_allocations sa
        WHERE sa."siteId" = $1 AND sa."deletedAt" IS NULL
      )
      SELECT
        fe."vehicleId" as "vehicleId",
        MAX(COALESCE(vm."registrationNo", 'Unknown')) as "vehicleLabel",
        COALESCE(SUM(fe."fuelAmount"), 0)::numeric as amount,
        COUNT(fe.id)::int as count
      FROM fuel_expenses fe
      LEFT JOIN vehicle_masters vm ON vm.id = fe."vehicleId" AND vm."deletedAt" IS NULL
      CROSS JOIN site_info
      WHERE fe."deletedAt" IS NULL
        AND fe."approvalStatus" = 'approved'
        AND fe."transactionType" = 'debit'
        AND fe."isActive" = true
        AND fe."userId" IN (SELECT "userId" FROM site_employees)
        AND EXISTS (
          SELECT 1 FROM site_allocations sa
          WHERE sa."userId" = fe."userId"
            AND sa."siteId" = $1
            AND sa."deletedAt" IS NULL
            AND fe."fillDate"::date >= sa."allocatedAt"
            AND (sa."deallocatedAt" IS NULL OR fe."fillDate"::date <= sa."deallocatedAt")
        )
        ${siteDateFilterFuel}
      GROUP BY fe."vehicleId"
      ORDER BY amount DESC
    `,
    params,
  };
};

/**
 * Pro-rated payroll cost per employee (same rules as profitability payroll_costs).
 */
export const getSitePayrollByEmployeeQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const { params, siteDateFilterPayroll, payrollProrateLower, payrollProrateUpper } =
    buildSiteProfitabilityDateFilters(siteId, startDate, endDate);

  return {
    query: `
      WITH site_info AS (
        SELECT id, "startDate", "endDate"
        FROM sites
        WHERE id = $1 AND "deletedAt" IS NULL
      )
      SELECT
        p."userId" as "userId",
        MAX(
          COALESCE(
            NULLIF(TRIM(CONCAT(COALESCE(u."firstName", ''), ' ', COALESCE(u."lastName", ''))), ''),
            u."employeeId"::text
          )
        ) as "employeeName",
        COALESCE(SUM(
          p."netPayable" * (
            LEAST(
              COALESCE(sa."deallocatedAt", (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date),
              (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date,
              ${payrollProrateUpper}
            )
            -
            GREATEST(
              sa."allocatedAt",
              make_date(p.year, p.month, 1),
              ${payrollProrateLower}
            )
            + 1
          )::numeric
          /
          EXTRACT(DAY FROM (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day'))::numeric
        ), 0)::numeric as amount
      FROM payroll p
      INNER JOIN site_allocations sa ON sa."userId" = p."userId"
      INNER JOIN users u ON u.id = p."userId" AND u."deletedAt" IS NULL
      CROSS JOIN site_info
      WHERE p."deletedAt" IS NULL
        AND sa."siteId" = $1
        AND sa."deletedAt" IS NULL
        AND p.status IN ('PAID', 'APPROVED')
        AND make_date(p.year, p.month, 1) <= COALESCE(sa."deallocatedAt", CURRENT_DATE)
        AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= sa."allocatedAt"
        ${siteDateFilterPayroll}
      GROUP BY p."userId"
      ORDER BY amount DESC
    `,
    params,
  };
};

/**
 * Get expense breakdown by contractor for a site
 */
export const getSiteExpensesByContractorQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const { params, siteDateFilterDoc } = buildSiteProfitabilityDateFilters(
    siteId,
    startDate,
    endDate,
  );
  return {
    query: `
      WITH site_info AS (
        SELECT id, "startDate", "endDate"
        FROM sites
        WHERE id = $1 AND "deletedAt" IS NULL
      )
      SELECT
        c.id as "contractorId",
        c.name as "contractorName",
        COALESCE(SUM(sd."totalAmount"), 0)::numeric as amount,
        COALESCE(SUM(CASE WHEN sd."paymentStatus" = 'PAID' THEN sd."totalAmount" ELSE 0 END), 0)::numeric as "paidAmount",
        COALESCE(SUM(CASE WHEN sd."paymentStatus" != 'PAID' THEN sd."totalAmount" ELSE 0 END), 0)::numeric as "pendingAmount"
      FROM site_documents_financial sd
      INNER JOIN contractors c ON sd."contractorId" = c.id
      CROSS JOIN site_info
      WHERE sd."siteId" = $1
        AND sd."deletedAt" IS NULL
        AND sd.direction = 'PAYABLE'
        ${siteDateFilterDoc}
      GROUP BY c.id, c.name
      ORDER BY amount DESC
    `,
    params,
  };
};

/**
 * Get document summary for a site (by type and status)
 */
export const getSiteDocumentSummaryQuery = (siteId: string) => {
  return {
    query: `
      SELECT
        'by_type' as "groupType",
        "documentType" as "groupValue",
        COUNT(*) as count
      FROM site_documents
      WHERE "siteId" = $1 AND "deletedAt" IS NULL
      GROUP BY "documentType"
      
      UNION ALL
      
      SELECT
        'by_status' as "groupType",
        status as "groupValue",
        COUNT(*) as count
      FROM site_documents
      WHERE "siteId" = $1 AND "deletedAt" IS NULL
      GROUP BY status
    `,
    params: [siteId],
  };
};

/**
 * Get monthly trend data for site profitability (Revenue vs Expenses vs Profit)
 * Returns monthly breakdown within the site's date range
 */
export const getSiteMonthlyTrendQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteId];
  // Always bind $2/$3 so the months CTE never references missing parameters (e.g. all_time → null,null → site bounds)
  params.push(startDate ?? null, endDate ?? null);

  return {
    query: `
      WITH site_info AS (
        SELECT id, "startDate", "endDate"
        FROM sites
        WHERE id = $1 AND "deletedAt" IS NULL
      ),
      -- Generate months within site date range
      months AS (
        SELECT 
          DATE_TRUNC('month', generate_series(
            GREATEST(site_info."startDate", COALESCE($2::date, site_info."startDate")),
            LEAST(COALESCE(site_info."endDate", CURRENT_DATE), COALESCE($3::date, COALESCE(site_info."endDate", CURRENT_DATE))),
            '1 month'::interval
          ))::date as month_start
        FROM site_info
      ),
      -- Site employees for linking (employee expenses + fuel expenses)
      site_employees AS (
        SELECT DISTINCT sa."userId", sa."allocatedAt", sa."deallocatedAt"
        FROM site_allocations sa
        WHERE sa."siteId" = $1 AND sa."deletedAt" IS NULL
      ),
      -- Monthly revenue from site documents
      monthly_revenue AS (
        SELECT 
          DATE_TRUNC('month', sd."documentDate")::date as month_start,
          COALESCE(SUM(CASE WHEN sd.direction = 'RECEIVABLE' THEN sd."totalAmount" ELSE 0 END), 0) as revenue
        FROM site_documents_financial sd
        WHERE sd."siteId" = $1 AND sd."deletedAt" IS NULL
        GROUP BY DATE_TRUNC('month', sd."documentDate")
      ),
      -- Monthly contractor expenses from site documents
      monthly_contractor AS (
        SELECT 
          DATE_TRUNC('month', sd."documentDate")::date as month_start,
          COALESCE(SUM(CASE WHEN sd.direction = 'PAYABLE' THEN sd."totalAmount" ELSE 0 END), 0) as contractor_expenses
        FROM site_documents_financial sd
        WHERE sd."siteId" = $1 AND sd."deletedAt" IS NULL
        GROUP BY DATE_TRUNC('month', sd."documentDate")
      ),
      -- Monthly employee expenses
      monthly_employee AS (
        SELECT
          DATE_TRUNC('month', e."expenseDate")::date as month_start,
          COALESCE(SUM(e.amount), 0) as employee_expenses
        FROM expenses e
        WHERE e."deletedAt" IS NULL
          AND e."approvalStatus" = 'approved'
          AND e."transactionType" = 'debit'
          AND e."isActive" = true
          AND LOWER(COALESCE(e.category, '')) NOT IN (
            'asset_loss_recovery', 'gratuity', 'fnf_settlement', 'encashment', 'performance_bonus'
          )
          AND (
            e."siteId" = $1
            OR (
              e."userId" IN (SELECT "userId" FROM site_employees)
              AND EXISTS (
                SELECT 1 FROM site_allocations sa
                WHERE sa."userId" = e."userId"
                  AND sa."siteId" = $1
                  AND sa."deletedAt" IS NULL
                  AND e."expenseDate"::date >= sa."allocatedAt"
                  AND (sa."deallocatedAt" IS NULL OR e."expenseDate"::date <= sa."deallocatedAt")
              )
            )
          )
        GROUP BY DATE_TRUNC('month', e."expenseDate")
      ),
      -- Monthly fuel expenses: linked via employee allocation to site during fill date
      monthly_fuel AS (
        SELECT
          DATE_TRUNC('month', fe."fillDate")::date as month_start,
          COALESCE(SUM(fe."fuelAmount"), 0) as fuel_expenses
        FROM fuel_expenses fe
        WHERE fe."deletedAt" IS NULL
          AND fe."approvalStatus" = 'approved'
          AND fe."transactionType" = 'debit'
          AND fe."isActive" = true
          AND fe."userId" IN (SELECT "userId" FROM site_employees)
          AND EXISTS (
            SELECT 1 FROM site_allocations sa
            WHERE sa."userId" = fe."userId"
              AND sa."siteId" = $1
              AND sa."deletedAt" IS NULL
              AND fe."fillDate"::date >= sa."allocatedAt"
              AND (sa."deallocatedAt" IS NULL OR fe."fillDate"::date <= sa."deallocatedAt")
          )
        GROUP BY DATE_TRUNC('month', fe."fillDate")
      ),
      -- Monthly payroll costs
      monthly_payroll AS (
        SELECT 
          make_date(p.year, p.month, 1) as month_start,
          COALESCE(SUM(
            p."netPayable" * (
              LEAST(
                COALESCE(sa."deallocatedAt", (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date),
                (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date
              )
              -
              GREATEST(
                sa."allocatedAt",
                make_date(p.year, p.month, 1)
              )
              + 1
            )::numeric
            /
            EXTRACT(DAY FROM (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day'))::numeric
          ), 0) as payroll_costs
        FROM payroll p
        INNER JOIN site_allocations sa ON sa."userId" = p."userId"
        WHERE p."deletedAt" IS NULL
          AND sa."siteId" = $1
          AND sa."deletedAt" IS NULL
          AND p.status IN ('PAID', 'APPROVED')
          AND make_date(p.year, p.month, 1) <= COALESCE(sa."deallocatedAt", CURRENT_DATE)
          AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= sa."allocatedAt"
        GROUP BY make_date(p.year, p.month, 1)
      )
      SELECT 
        TO_CHAR(m.month_start, 'YYYY-MM') as month,
        TO_CHAR(m.month_start, 'Mon YYYY') as "monthLabel",
        COALESCE(mr.revenue, 0) as revenue,
        COALESCE(mc.contractor_expenses, 0) as "contractorExpenses",
        COALESCE(me.employee_expenses, 0) as "employeeExpenses",
        COALESCE(mf.fuel_expenses, 0) as "fuelExpenses",
        COALESCE(mp.payroll_costs, 0) as "payrollCosts",
        (COALESCE(mc.contractor_expenses, 0) + COALESCE(me.employee_expenses, 0) + COALESCE(mf.fuel_expenses, 0) + COALESCE(mp.payroll_costs, 0)) as "totalExpenses",
        (COALESCE(mr.revenue, 0) - (COALESCE(mc.contractor_expenses, 0) + COALESCE(me.employee_expenses, 0) + COALESCE(mf.fuel_expenses, 0) + COALESCE(mp.payroll_costs, 0))) as profit
      FROM months m
      LEFT JOIN monthly_revenue mr ON mr.month_start = m.month_start
      LEFT JOIN monthly_contractor mc ON mc.month_start = m.month_start
      LEFT JOIN monthly_employee me ON me.month_start = m.month_start
      LEFT JOIN monthly_fuel mf ON mf.month_start = m.month_start
      LEFT JOIN monthly_payroll mp ON mp.month_start = m.month_start
      ORDER BY m.month_start
    `,
    params,
  };
};

/**
 * Get profitability summary for all sites (for comparison)
 * Includes: Site Documents + Employee Expenses + Fuel Expenses (APPROVED only)
 *
 * Date Range Logic:
 * - If startDate/endDate provided: use those dates
 * - If not provided: use each site's startDate to endDate (or current date if no endDate)
 *
 * Expense Linking:
 * - Employee expenses: linked via siteId OR via allocation during expense date
 * - Fuel expenses: linked via employee allocation during fill date
 */
export const getAllSitesProfitabilityQuery = (
  status?: string,
  companyId?: string,
  sortField = 'createdAt',
  sortOrder = 'DESC',
  limit = 20,
  offset = 0,
  startDate?: string | null,
  endDate?: string | null,
  siteId?: string,
  contractorId?: string,
) => {
  const params: any[] = [];
  const conditions: string[] = ['s."deletedAt" IS NULL'];
  let dateFilterDoc = '';
  let dateFilterExp = '';
  let dateFilterFuel = '';
  let dateFilterPayroll = '';
  let payrollProrateLower = '';
  let payrollProrateUpper = '';
  let useSiteDates = false;

  if (siteId) {
    params.push(siteId);
    conditions.push(`s.id = $${params.length}`);
  }

  if (status) {
    params.push(status);
    conditions.push(`s.status = $${params.length}`);
  }

  if (companyId) {
    params.push(companyId);
    conditions.push(`s."companyId" = $${params.length}`);
  }

  if (contractorId) {
    params.push(contractorId);
    conditions.push(
      `EXISTS (SELECT 1 FROM site_contractors sc WHERE sc."siteId" = s.id AND sc."contractorId" = $${params.length})`,
    );
  }

  // Date filters
  if (startDate && endDate) {
    params.push(startDate, endDate);
    const lo = params.length - 1;
    const hi = params.length;
    dateFilterDoc = `AND sd."documentDate" >= $${lo}::date AND sd."documentDate" <= $${hi}::date`;
    dateFilterExp = `AND e."expenseDate"::date >= $${lo}::date AND e."expenseDate"::date <= $${hi}::date`;
    dateFilterFuel = `AND fe."fillDate"::date >= $${lo}::date AND fe."fillDate"::date <= $${hi}::date`;
    dateFilterPayroll = `AND make_date(p.year, p.month, 1) <= $${hi}::date AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= $${lo}::date`;
    payrollProrateLower = `$${lo}::date`;
    payrollProrateUpper = `$${hi}::date`;
  } else if (startDate) {
    params.push(startDate);
    const idx = params.length;
    dateFilterDoc = `AND sd."documentDate" >= $${idx}::date`;
    dateFilterExp = `AND e."expenseDate"::date >= $${idx}::date`;
    dateFilterFuel = `AND fe."fillDate"::date >= $${idx}::date`;
    dateFilterPayroll = `AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= $${idx}::date AND make_date(p.year, p.month, 1) <= COALESCE(s."endDate", CURRENT_DATE)`;
    payrollProrateLower = `$${idx}::date`;
    payrollProrateUpper = `COALESCE(s."endDate", CURRENT_DATE)`;
  } else if (endDate) {
    params.push(endDate);
    const idx = params.length;
    dateFilterDoc = `AND sd."documentDate" <= $${idx}::date`;
    dateFilterExp = `AND e."expenseDate"::date <= $${idx}::date`;
    dateFilterFuel = `AND fe."fillDate"::date <= $${idx}::date`;
    dateFilterPayroll = `AND make_date(p.year, p.month, 1) <= $${idx}::date AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= s."startDate"`;
    payrollProrateLower = `s."startDate"`;
    payrollProrateUpper = `$${idx}::date`;
  } else {
    useSiteDates = true;
  }

  const siteDateFilterDoc = useSiteDates
    ? `AND sd."documentDate" >= s."startDate" AND sd."documentDate" <= COALESCE(s."endDate", CURRENT_DATE)`
    : dateFilterDoc;
  const siteDateFilterExp = useSiteDates
    ? `AND e."expenseDate"::date >= s."startDate" AND e."expenseDate"::date <= COALESCE(s."endDate", CURRENT_DATE)`
    : dateFilterExp;
  const siteDateFilterFuel = useSiteDates
    ? `AND fe."fillDate"::date >= s."startDate" AND fe."fillDate"::date <= COALESCE(s."endDate", CURRENT_DATE)`
    : dateFilterFuel;
  const siteDateFilterPayroll = useSiteDates
    ? `AND make_date(p.year, p.month, 1) <= COALESCE(s."endDate", CURRENT_DATE) AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= s."startDate"`
    : dateFilterPayroll;
  const resolvedPayrollProrateLower = useSiteDates ? `s."startDate"` : payrollProrateLower;
  const resolvedPayrollProrateUpper = useSiteDates
    ? `COALESCE(s."endDate", CURRENT_DATE)`
    : payrollProrateUpper;

  // Validate sort field to prevent SQL injection
  const validSortFields: Record<string, string> = {
    name: '"siteName"',
    createdAt: '"createdAt"',
    totalRevenue: '"totalRevenue"',
    totalExpenses: '"totalExpenses"',
    profit: 'profit',
    profitMargin: '"profitMarginPercent"',
  };

  const sortColumn = validSortFields[sortField] || '"createdAt"';
  const order = sortOrder === 'ASC' ? 'ASC' : 'DESC';

  params.push(limit, offset);

  return {
    query: `
      WITH site_financials AS (
        SELECT
          s.id as "siteId",
          s.name as "siteName",
          c.name as "companyName",
          s.status,
          s."createdAt",
          s."startDate",
          s."endDate",
          (COALESCE(s."endDate"::date, CURRENT_DATE) - s."startDate"::date) + 1 as "durationDays",
          
          -- Revenue from site documents
          COALESCE(SUM(CASE WHEN sd.direction = 'RECEIVABLE' AND sd."documentType" = 'INVOICE' THEN sd."totalAmount" ELSE 0 END), 0) as "totalRevenue",
          
          -- Contractor expenses from site documents
          COALESCE(SUM(CASE WHEN sd.direction = 'PAYABLE' THEN sd."totalAmount" ELSE 0 END), 0) as "contractorExpenses",
          
          -- Employee expenses: directly linked via siteId OR via allocation during expense date
          COALESCE((
            SELECT SUM(e.amount)
            FROM expenses e
            WHERE e."deletedAt" IS NULL
              AND e."approvalStatus" = 'approved'
              AND e."transactionType" = 'debit'
              AND e."isActive" = true
              AND LOWER(COALESCE(e.category, '')) NOT IN (
                'asset_loss_recovery', 'gratuity', 'fnf_settlement', 'encashment', 'performance_bonus'
              )
              AND (
                -- Directly linked to site
                e."siteId" = s.id
                OR (
                  -- Linked via allocation: employee was allocated to site during expense date
                  EXISTS (
                    SELECT 1 FROM site_allocations sa
                    WHERE sa."userId" = e."userId"
                      AND sa."siteId" = s.id
                      AND sa."deletedAt" IS NULL
                      AND e."expenseDate"::date >= sa."allocatedAt"
                      AND (sa."deallocatedAt" IS NULL OR e."expenseDate"::date <= sa."deallocatedAt")
                  )
                )
              )
              ${siteDateFilterExp}
          ), 0) as "employeeExpenses",
          
          -- Fuel expenses: linked via the employee who submitted the expense being
          -- allocated to this site at the time of the fuel fill date.
          COALESCE((
            SELECT SUM(fe."fuelAmount")
            FROM fuel_expenses fe
            WHERE fe."deletedAt" IS NULL
              AND fe."approvalStatus" = 'approved'
              AND fe."transactionType" = 'debit'
              AND fe."isActive" = true
              AND EXISTS (
                SELECT 1 FROM site_allocations sa
                WHERE sa."userId" = fe."userId"
                  AND sa."siteId" = s.id
                  AND sa."deletedAt" IS NULL
                  AND fe."fillDate"::date >= sa."allocatedAt"
                  AND (sa."deallocatedAt" IS NULL OR fe."fillDate"::date <= sa."deallocatedAt")
              )
              ${siteDateFilterFuel}
          ), 0) as "fuelExpenses",
          
          -- Payroll/Salary costs: pro-rated based on allocation days in each payroll month
          COALESCE((
            SELECT SUM(
              p."netPayable" * (
                LEAST(
                  COALESCE(sa."deallocatedAt", (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date),
                  (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date,
                  ${resolvedPayrollProrateUpper}
                )
                -
                GREATEST(
                  sa."allocatedAt",
                  make_date(p.year, p.month, 1),
                  ${resolvedPayrollProrateLower}
                )
                + 1
              )::numeric
              /
              EXTRACT(DAY FROM (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day'))::numeric
            )
            FROM payroll p
            INNER JOIN site_allocations sa ON sa."userId" = p."userId"
            WHERE p."deletedAt" IS NULL
              AND sa."siteId" = s.id
              AND sa."deletedAt" IS NULL
              AND p.status IN ('PAID', 'APPROVED')
              AND make_date(p.year, p.month, 1) <= COALESCE(sa."deallocatedAt", CURRENT_DATE)
              AND (DATE_TRUNC('month', make_date(p.year, p.month, 1)) + INTERVAL '1 month - 1 day')::date >= sa."allocatedAt"
              ${siteDateFilterPayroll}
          ), 0) as "payrollCosts"
          
        FROM sites s
        LEFT JOIN companies c ON s."companyId" = c.id
        LEFT JOIN site_documents_financial sd ON sd."siteId" = s.id AND sd."deletedAt" IS NULL ${siteDateFilterDoc}
        WHERE ${conditions.join(' AND ')}
        GROUP BY s.id, s.name, c.name, s.status, s."createdAt", s."startDate", s."endDate"
      )
      SELECT
        "siteId",
        "siteName",
        "companyName",
        status,
        "startDate",
        "endDate",
        "durationDays",
        "totalRevenue",
        "contractorExpenses",
        "employeeExpenses",
        "fuelExpenses",
        "payrollCosts",
        ("contractorExpenses" + "employeeExpenses" + "fuelExpenses" + "payrollCosts") as "totalExpenses",
        "totalRevenue" - ("contractorExpenses" + "employeeExpenses" + "fuelExpenses" + "payrollCosts") as profit,
        CASE 
          WHEN "totalRevenue" > 0 
          THEN ROUND((("totalRevenue" - ("contractorExpenses" + "employeeExpenses" + "fuelExpenses" + "payrollCosts")) / "totalRevenue" * 100)::numeric, 2)
          ELSE 0 
        END as "profitMarginPercent"
      FROM site_financials
      ORDER BY ${sortColumn} ${order}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `,
    params,
  };
};

/**
 * Get total count for all sites profitability (for pagination)
 */
export const getAllSitesProfitabilityCountQuery = (
  status?: string,
  companyId?: string,
  siteId?: string,
  contractorId?: string,
) => {
  const params: any[] = [];
  const conditions: string[] = ['"deletedAt" IS NULL'];

  if (siteId) {
    params.push(siteId);
    conditions.push(`id = $${params.length}`);
  }

  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }

  if (companyId) {
    params.push(companyId);
    conditions.push(`"companyId" = $${params.length}`);
  }

  if (contractorId) {
    params.push(contractorId);
    conditions.push(
      `EXISTS (SELECT 1 FROM site_contractors sc WHERE sc."siteId" = sites.id AND sc."contractorId" = $${params.length})`,
    );
  }

  return {
    query: `SELECT COUNT(*) as count FROM sites WHERE ${conditions.join(' AND ')}`,
    params,
  };
};

// ==================== INVOICE AGING QUERIES ====================

/**
 * Get invoice aging report
 */
export const getInvoiceAgingQuery = (
  direction: 'RECEIVABLE' | 'PAYABLE',
  siteId?: string,
  contractorId?: string,
  overdueOnly = false,
  limit = 100,
  offset = 0,
) => {
  const params: any[] = [direction];
  const conditions: string[] = [
    'sd."deletedAt" IS NULL',
    's."deletedAt" IS NULL',
    'sd.direction = $1',
    'sd."paymentStatus" != \'PAID\'',
  ];

  if (siteId) {
    params.push(siteId);
    conditions.push(`sd."siteId" = $${params.length}`);
  }

  if (contractorId) {
    params.push(contractorId);
    conditions.push(`sd."contractorId" = $${params.length}`);
  }

  if (overdueOnly) {
    conditions.push('sd."dueDate" < CURRENT_DATE');
  }

  params.push(limit, offset);

  return {
    query: `
      SELECT
        sd.id,
        sd."documentNumber",
        sd."totalAmount" as amount,
        sd."dueDate",
        sd."paymentStatus",
        s.name as "siteName",
        c.name as "contractorName",
        GREATEST(0, CURRENT_DATE - sd."dueDate") as "daysOverdue",
        CASE
          WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '30 days' THEN '0-30'
          WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '60 days' THEN '31-60'
          WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '90 days' THEN '61-90'
          ELSE '90+'
        END as bucket
      FROM site_documents_financial sd
      INNER JOIN sites s ON sd."siteId" = s.id
      LEFT JOIN contractors c ON sd."contractorId" = c.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY "daysOverdue" DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `,
    params,
  };
};

/**
 * Get invoice aging summary (aggregated by bucket)
 */
export const getInvoiceAgingSummaryQuery = (
  direction: 'RECEIVABLE' | 'PAYABLE',
  siteId?: string,
  contractorId?: string,
) => {
  const params: any[] = [direction];
  const conditions: string[] = [
    'sd."deletedAt" IS NULL',
    's."deletedAt" IS NULL',
    'sd.direction = $1',
    'sd."paymentStatus" != \'PAID\'',
  ];

  if (siteId) {
    params.push(siteId);
    conditions.push(`sd."siteId" = $${params.length}`);
  }

  if (contractorId) {
    params.push(contractorId);
    conditions.push(`sd."contractorId" = $${params.length}`);
  }

  return {
    query: `
      WITH aged_docs AS (
        SELECT
          CASE
            WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '30 days' THEN '0-30'
            WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '60 days' THEN '31-60'
            WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '90 days' THEN '61-90'
            ELSE '90+'
          END as bucket,
          CASE
            WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '30 days' THEN 1
            WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '60 days' THEN 2
            WHEN sd."dueDate" >= CURRENT_DATE - INTERVAL '90 days' THEN 3
            ELSE 4
          END as bucket_order,
          sd."totalAmount"
        FROM site_documents_financial sd
        INNER JOIN sites s ON sd."siteId" = s.id
        WHERE ${conditions.join(' AND ')}
      )
      SELECT
        bucket,
        COUNT(*) as count,
        COALESCE(SUM("totalAmount"), 0) as "totalAmount"
      FROM aged_docs
      GROUP BY bucket, bucket_order
      ORDER BY bucket_order
    `,
    params,
  };
};

// ==================== CONTRACTOR ANALYTICS QUERIES ====================

/**
 * Get analytics for a single contractor
 */
export const getContractorAnalyticsQuery = (contractorId: string) => {
  return {
    query: `
      SELECT
        c.id,
        c.name,
        c."contactNumber",
        c.email,
        c.city,
        c."fullAddress",
        
        -- Site metrics
        COUNT(DISTINCT sc."siteId") as "totalSites",
        COUNT(DISTINCT CASE WHEN s.status = 'COMPLETED' THEN sc."siteId" END) as "completedSites",
        COUNT(DISTINCT CASE WHEN s.status = 'ONGOING' THEN sc."siteId" END) as "ongoingSites",
        COUNT(DISTINCT CASE WHEN s.status = 'UPCOMING' THEN sc."siteId" END) as "upcomingSites",
        
        -- Average site duration (for completed sites)
        ROUND(AVG(
          CASE WHEN s.status = 'COMPLETED' AND s."endDate" IS NOT NULL
          THEN (s."endDate"::date - s."startDate"::date)
          END
        )::numeric, 1) as "avgSiteDurationDays",
        
        -- Financial metrics from site_documents
        COALESCE((
          SELECT SUM(sd."totalAmount")
          FROM site_documents_financial sd
          WHERE sd."contractorId" = c.id
            AND sd."deletedAt" IS NULL
            AND sd.direction = 'PAYABLE'
        ), 0) as "totalContractValue",
        
        COALESCE((
          SELECT SUM(sd."totalAmount")
          FROM site_documents_financial sd
          WHERE sd."contractorId" = c.id
            AND sd."deletedAt" IS NULL
            AND sd.direction = 'PAYABLE'
            AND sd."paymentStatus" = 'PAID'
        ), 0) as "totalPaid"
        
      FROM contractors c
      LEFT JOIN site_contractors sc ON c.id = sc."contractorId"
      LEFT JOIN sites s ON sc."siteId" = s.id AND s."deletedAt" IS NULL
      WHERE c.id = $1 AND c."deletedAt" IS NULL
      GROUP BY c.id, c.name, c."contactNumber", c.email, c.city, c."fullAddress"
    `,
    params: [contractorId],
  };
};

/**
 * Get site details for a contractor
 */
export const getContractorSitesQuery = (contractorId: string) => {
  return {
    query: `
      SELECT
        s.id as "siteId",
        s.name as "siteName",
        s.status,
        s."startDate",
        s."endDate",
        COALESCE(SUM(CASE WHEN sd.direction = 'PAYABLE' THEN sd."totalAmount" ELSE 0 END), 0) as "contractValue",
        COALESCE(SUM(CASE WHEN sd.direction = 'PAYABLE' AND sd."paymentStatus" = 'PAID' THEN sd."totalAmount" ELSE 0 END), 0) as "paidAmount"
      FROM site_contractors sc
      INNER JOIN sites s ON sc."siteId" = s.id
      LEFT JOIN site_documents_financial sd ON sd."siteId" = s.id AND sd."contractorId" = $1 AND sd."deletedAt" IS NULL
      WHERE sc."contractorId" = $1 AND s."deletedAt" IS NULL
      GROUP BY s.id, s.name, s.status, s."startDate", s."endDate"
      ORDER BY s."startDate" DESC
    `,
    params: [contractorId],
  };
};

/**
 * Get all contractors analytics summary
 */
export const getAllContractorsAnalyticsQuery = (
  search?: string,
  sortField = 'name',
  sortOrder = 'ASC',
  limit = 20,
  offset = 0,
) => {
  const params: any[] = [];
  const conditions: string[] = ['c."deletedAt" IS NULL'];

  if (search) {
    params.push(`%${search}%`);
    conditions.push(`c.name ILIKE $${params.length}`);
  }

  // Validate sort field
  const validSortFields: Record<string, string> = {
    name: 'c.name',
    totalSites: '"totalSites"',
    completedSites: '"completedSites"',
    totalContractValue: '"totalContractValue"',
    pendingPayment: '"pendingPayment"',
  };

  const sortColumn = validSortFields[sortField] || 'c.name';
  const order = sortOrder === 'ASC' ? 'ASC' : 'DESC';

  params.push(limit, offset);

  return {
    query: `
      SELECT
        c.id,
        c.name,
        COUNT(DISTINCT sc."siteId") as "totalSites",
        COUNT(DISTINCT CASE WHEN s.status = 'COMPLETED' THEN sc."siteId" END) as "completedSites",
        COUNT(DISTINCT CASE WHEN s.status = 'ONGOING' THEN sc."siteId" END) as "ongoingSites",
        COALESCE((
          SELECT SUM(sd."totalAmount")
          FROM site_documents_financial sd
          WHERE sd."contractorId" = c.id AND sd."deletedAt" IS NULL AND sd.direction = 'PAYABLE'
        ), 0) as "totalContractValue",
        COALESCE((
          SELECT SUM(sd."totalAmount")
          FROM site_documents_financial sd
          WHERE sd."contractorId" = c.id AND sd."deletedAt" IS NULL AND sd.direction = 'PAYABLE' AND sd."paymentStatus" != 'PAID'
        ), 0) as "pendingPayment"
      FROM contractors c
      LEFT JOIN site_contractors sc ON c.id = sc."contractorId"
      LEFT JOIN sites s ON sc."siteId" = s.id AND s."deletedAt" IS NULL
      WHERE ${conditions.join(' AND ')}
      GROUP BY c.id, c.name
      ORDER BY ${sortColumn} ${order}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `,
    params,
  };
};

// ==================== EMPLOYEE ANALYTICS QUERIES ====================

/**
 * Get analytics for a single employee
 */
export const getEmployeeAnalyticsQuery = (
  employeeId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [employeeId];

  // Build date filter conditions for DSR and vehicle logs
  let dsrDateFilter = '';
  let vlDateFilter = '';

  if (startDate && endDate) {
    params.push(startDate, endDate);
    dsrDateFilter = `AND dsr."reportDate" >= $${params.length - 1}::date AND dsr."reportDate" <= $${
      params.length
    }::date`;
    vlDateFilter = `AND vl."logDate" >= $${params.length - 1}::date AND vl."logDate" <= $${
      params.length
    }::date`;
  } else if (startDate) {
    params.push(startDate);
    dsrDateFilter = `AND dsr."reportDate" >= $${params.length}::date`;
    vlDateFilter = `AND vl."logDate" >= $${params.length}::date`;
  } else if (endDate) {
    params.push(endDate);
    dsrDateFilter = `AND dsr."reportDate" <= $${params.length}::date`;
    vlDateFilter = `AND vl."logDate" <= $${params.length}::date`;
  }

  return {
    query: `
      SELECT
        u.id,
        u."firstName" || ' ' || u."lastName" as name,
        u.email,
        r.name as role,
        u."dateOfJoining",
        CASE WHEN u.status = 'ACTIVE' THEN 'Active' ELSE 'Inactive' END as "employeeStatus",
        
        -- Site metrics (always all-time for site counts)
        (SELECT COUNT(DISTINCT sa."siteId") 
         FROM site_allocations sa 
         WHERE sa."userId" = u.id AND sa."deletedAt" IS NULL) as "totalSitesWorked",
        
        (SELECT s.id FROM site_allocations sa 
         INNER JOIN sites s ON sa."siteId" = s.id 
         WHERE sa."userId" = u.id AND sa."isCurrentlyAllocated" = true AND sa."deletedAt" IS NULL
         LIMIT 1) as "currentSiteId",
         
        (SELECT s.name FROM site_allocations sa 
         INNER JOIN sites s ON sa."siteId" = s.id 
         WHERE sa."userId" = u.id AND sa."isCurrentlyAllocated" = true AND sa."deletedAt" IS NULL
         LIMIT 1) as "currentSiteName",
        
        -- Days worked calculation (all-time)
        COALESCE((
          SELECT SUM(COALESCE(sa."deallocatedAt"::date, CURRENT_DATE) - sa."allocatedAt"::date)
          FROM site_allocations sa
          WHERE sa."userId" = u.id AND sa."deletedAt" IS NULL
        ), 0) as "totalDaysWorked",
        
        -- Daily status reports (filtered by date range)
        (SELECT COUNT(*) FROM daily_status_reports dsr WHERE dsr."userId" = u.id AND dsr."deletedAt" IS NULL ${dsrDateFilter}) as "dailyReportsSubmitted",
        
        -- Vehicle logs (filtered by date range)
        (SELECT COUNT(*) FROM vehicle_logs vl WHERE vl."driverId" = u.id AND vl."deletedAt" IS NULL ${vlDateFilter}) as "vehicleLogsSubmitted",
        (SELECT COALESCE(SUM(vl."totalKmTraveled"), 0) FROM vehicle_logs vl WHERE vl."driverId" = u.id AND vl."deletedAt" IS NULL ${vlDateFilter}) as "totalKmDriven",
        (SELECT COUNT(*) FROM vehicle_logs vl WHERE vl."driverId" = u.id AND vl."deletedAt" IS NULL AND vl."anomalyDetected" = true ${vlDateFilter}) as "anomaliesCount"
        
      FROM users u
      LEFT JOIN user_roles ur ON u.id = ur."userId"
      LEFT JOIN roles r ON ur."roleId" = r.id
      WHERE u.id = $1 AND u."deletedAt" IS NULL
    `,
    params,
  };
};

/**
 * Get site allocation history for an employee
 */
export const getEmployeeAllocationsQuery = (employeeId: string) => {
  return {
    query: `
      SELECT
        s.id as "siteId",
        s.name as "siteName",
        sa."allocatedAt",
        sa."deallocatedAt",
        sa."isCurrentlyAllocated",
        (COALESCE(sa."deallocatedAt"::date, CURRENT_DATE) - sa."allocatedAt"::date) as "daysWorked"
      FROM site_allocations sa
      INNER JOIN sites s ON sa."siteId" = s.id
      WHERE sa."userId" = $1 AND sa."deletedAt" IS NULL
      ORDER BY sa."allocatedAt" DESC
    `,
    params: [employeeId],
  };
};

// ==================== VEHICLE ANALYTICS QUERIES ====================

/**
 * Get analytics for a single vehicle
 */
export const getVehicleAnalyticsQuery = (
  vehicleId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [vehicleId];

  // Build date filter for vehicle logs
  let vlDateFilter = '';

  if (startDate && endDate) {
    params.push(startDate, endDate);
    vlDateFilter = `AND vl."logDate" >= $${params.length - 1}::date AND vl."logDate" <= $${
      params.length
    }::date`;
  } else if (startDate) {
    params.push(startDate);
    vlDateFilter = `AND vl."logDate" >= $${params.length}::date`;
  } else if (endDate) {
    params.push(endDate);
    vlDateFilter = `AND vl."logDate" <= $${params.length}::date`;
  }

  return {
    query: `
      SELECT
        vm.id,
        vv."registrationNo",
        vv.brand,
        vv.model,
        vv."fuelType",
        vv.status,
        vv."assignedTo",
        u."firstName" || ' ' || u."lastName" as "assignedToName",
        vv."lastServiceDate",
        vv."lastServiceKm",
        
        -- Usage metrics (filtered by date range)
        (SELECT COUNT(*) FROM vehicle_logs vl WHERE vl."vehicleId" = vm.id AND vl."deletedAt" IS NULL ${vlDateFilter}) as "totalLogs",
        (SELECT COALESCE(SUM(vl."totalKmTraveled"), 0) FROM vehicle_logs vl WHERE vl."vehicleId" = vm.id AND vl."deletedAt" IS NULL ${vlDateFilter}) as "totalKmTraveled",
        (SELECT COUNT(DISTINCT vl."logDate") FROM vehicle_logs vl WHERE vl."vehicleId" = vm.id AND vl."deletedAt" IS NULL ${vlDateFilter}) as "daysWithLogs",
        (SELECT MIN(vl."logDate") FROM vehicle_logs vl WHERE vl."vehicleId" = vm.id AND vl."deletedAt" IS NULL ${vlDateFilter}) as "firstLogDate",
        (SELECT MAX(vl."logDate") FROM vehicle_logs vl WHERE vl."vehicleId" = vm.id AND vl."deletedAt" IS NULL ${vlDateFilter}) as "lastLogDate",
        
        -- Anomaly metrics (filtered by date range)
        (SELECT COUNT(*) FROM vehicle_logs vl WHERE vl."vehicleId" = vm.id AND vl."deletedAt" IS NULL AND vl."anomalyDetected" = true ${vlDateFilter}) as "anomalyCount"
        
      FROM vehicle_masters vm
      INNER JOIN vehicle_versions vv ON vm.id = vv."vehicleMasterId" AND vv."isActive" = true
      LEFT JOIN users u ON vv."assignedTo" = u.id
      WHERE vm.id = $1 AND vm."deletedAt" IS NULL
    `,
    params,
  };
};

/**
 * Get recent anomalies for a vehicle
 */
export const getVehicleRecentAnomaliesQuery = (vehicleId: string, limit = 10) => {
  return {
    query: `
      SELECT
        vl."logDate" as date,
        vl."totalKmTraveled" as "kmTraveled",
        s."expectedVehicleDailyKm" as "expectedKm",
        vl."anomalyReason" as reason,
        s.name as "siteName"
      FROM vehicle_logs vl
      LEFT JOIN sites s ON vl."siteId" = s.id
      WHERE vl."vehicleId" = $1 
        AND vl."deletedAt" IS NULL 
        AND vl."anomalyDetected" = true
      ORDER BY vl."logDate" DESC
      LIMIT $2
    `,
    params: [vehicleId, limit],
  };
};

/**
 * Get monthly breakdown for a vehicle
 */
export const getVehicleMonthlyBreakdownQuery = (vehicleId: string, months = 6) => {
  return {
    query: `
      SELECT
        TO_CHAR(vl."logDate", 'Mon') as month,
        EXTRACT(YEAR FROM vl."logDate") as year,
        COALESCE(SUM(vl."totalKmTraveled"), 0) as "totalKm",
        COUNT(*) as "logsCount",
        COUNT(CASE WHEN vl."anomalyDetected" = true THEN 1 END) as anomalies,
        CASE 
          WHEN COUNT(DISTINCT vl."logDate") > 0 
          THEN ROUND((COALESCE(SUM(vl."totalKmTraveled"), 0) / COUNT(DISTINCT vl."logDate"))::numeric, 2)
          ELSE 0 
        END as "avgDailyKm"
      FROM vehicle_logs vl
      WHERE vl."vehicleId" = $1 
        AND vl."deletedAt" IS NULL
        AND vl."logDate" >= CURRENT_DATE - ($2 || ' months')::interval
      GROUP BY TO_CHAR(vl."logDate", 'Mon'), EXTRACT(YEAR FROM vl."logDate"), EXTRACT(MONTH FROM vl."logDate")
      ORDER BY EXTRACT(YEAR FROM vl."logDate"), EXTRACT(MONTH FROM vl."logDate")
    `,
    params: [vehicleId, months],
  };
};

/**
 * Get fleet overview (all vehicles summary)
 */
export const getFleetOverviewQuery = (
  search?: string,
  status?: string,
  assignedTo?: string,
  limit = 20,
  offset = 0,
) => {
  const params: any[] = [];
  const conditions: string[] = ['vm."deletedAt" IS NULL', 'vv."isActive" = true'];

  if (search) {
    params.push(`%${search}%`);
    conditions.push(`vv."registrationNo" ILIKE $${params.length}`);
  }

  if (status) {
    params.push(status);
    conditions.push(`vv.status = $${params.length}`);
  }

  if (assignedTo) {
    params.push(assignedTo);
    conditions.push(`vv."assignedTo" = $${params.length}`);
  }

  params.push(limit, offset);

  return {
    query: `
      SELECT
        vm.id,
        vv."registrationNo",
        vv.brand,
        vv.model,
        vv.status,
        vv."assignedTo",
        u."firstName" || ' ' || u."lastName" as "assignedToName",
        COALESCE((
          SELECT SUM(vl."totalKmTraveled")
          FROM vehicle_logs vl
          WHERE vl."vehicleId" = vm.id 
            AND vl."deletedAt" IS NULL
            AND EXTRACT(MONTH FROM vl."logDate") = EXTRACT(MONTH FROM CURRENT_DATE)
            AND EXTRACT(YEAR FROM vl."logDate") = EXTRACT(YEAR FROM CURRENT_DATE)
        ), 0) as "totalKmThisMonth",
        (SELECT COUNT(*) FROM vehicle_logs vl 
         WHERE vl."vehicleId" = vm.id AND vl."deletedAt" IS NULL AND vl."anomalyDetected" = true) as "anomalyCount",
        (SELECT MAX(vl."logDate") FROM vehicle_logs vl 
         WHERE vl."vehicleId" = vm.id AND vl."deletedAt" IS NULL) as "lastLogDate"
      FROM vehicle_masters vm
      INNER JOIN vehicle_versions vv ON vm.id = vv."vehicleMasterId"
      LEFT JOIN users u ON vv."assignedTo" = u.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY vv."registrationNo"
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `,
    params,
  };
};

/**
 * Get fleet summary counts
 */
export const getFleetSummaryQuery = () => {
  return {
    query: `
      SELECT
        COUNT(*) as "totalVehicles",
        COUNT(CASE WHEN vv."assignedTo" IS NOT NULL THEN 1 END) as assigned,
        COUNT(CASE WHEN vv.status IN ('AVAILABLE', 'AT_OFFICE') THEN 1 END) as available,
        COUNT(CASE WHEN vv.status = 'MAINTENANCE' THEN 1 END) as "underMaintenance"
      FROM vehicle_masters vm
      INNER JOIN vehicle_versions vv ON vm.id = vv."vehicleMasterId" AND vv."isActive" = true
      WHERE vm."deletedAt" IS NULL
    `,
    params: [],
  };
};

// ==================== SITE HEALTH SCORE QUERIES ====================

/**
 * Get data needed for site health score calculation
 */
export const getSiteHealthDataQuery = (siteId: string) => {
  return {
    query: `
      SELECT
        s.id,
        s.name,
        s.status,
        s."startDate",
        s."endDate",
        s."estimatedBudget",
        
        -- Timeline metrics
        (COALESCE(s."endDate"::date, (CURRENT_DATE + INTERVAL '30 days')::date) - s."startDate"::date) as "totalDays",
        (CURRENT_DATE - s."startDate"::date) as "daysElapsed",
        CASE 
          WHEN s."endDate" IS NOT NULL AND CURRENT_DATE > s."endDate" 
          THEN (CURRENT_DATE - s."endDate"::date)
          ELSE 0 
        END as "daysDelayed",
        
        -- Payment collection metrics
        COALESCE((
          SELECT SUM(sd."totalAmount")
          FROM site_documents_financial sd
          WHERE sd."siteId" = s.id AND sd."deletedAt" IS NULL AND sd.direction = 'RECEIVABLE'
        ), 0) as "totalReceivable",
        COALESCE((
          SELECT SUM(sd."totalAmount")
          FROM site_documents_financial sd
          WHERE sd."siteId" = s.id AND sd."deletedAt" IS NULL AND sd.direction = 'RECEIVABLE' AND sd."paymentStatus" = 'PAID'
        ), 0) as "collectedAmount",
        
        -- Document count
        (SELECT COUNT(*) FROM site_documents_financial sd WHERE sd."siteId" = s.id AND sd."deletedAt" IS NULL) as "totalDocuments",
        
        -- Daily status report metrics
        (SELECT COUNT(DISTINCT dsr."reportDate") 
         FROM daily_status_reports dsr 
         WHERE dsr."siteId" = s.id AND dsr."deletedAt" IS NULL) as "daysWithReports",
        
        -- Employee allocations
        (SELECT COUNT(DISTINCT sa."userId") 
         FROM site_allocations sa 
         WHERE sa."siteId" = s.id AND sa."isCurrentlyAllocated" = true AND sa."deletedAt" IS NULL) as "currentEmployees"
        
      FROM sites s
      WHERE s.id = $1 AND s."deletedAt" IS NULL
    `,
    params: [siteId],
  };
};

// ==================== NEW SITE FINANCIAL DETAIL QUERIES ====================

/**
 * Shared CTE fragment for filtered site expenses (expenses table).
 * Includes: directly linked to site + linked via employee allocation during expense date.
 */
function buildSiteExpensesCTE(expenseDateFilter = ''): string {
  return `
  site_employees AS (
    SELECT DISTINCT sa."userId"
    FROM site_allocations sa
    WHERE sa."siteId" = $1 AND sa."deletedAt" IS NULL
  ),
  filtered_expenses AS (
    SELECT e.id, e."userId", e.category, e.amount
    FROM expenses e
    WHERE e."deletedAt" IS NULL
      AND e."approvalStatus" = 'approved'
      AND e."transactionType" = 'debit'
      AND e."isActive" = true
      ${EXCLUDED_EXPENSE_CATEGORIES_SQL}
      ${expenseDateFilter}
      AND (
        e."siteId" = $1
        OR (
          e."userId" IN (SELECT "userId" FROM site_employees)
          AND EXISTS (
            SELECT 1 FROM site_allocations sa2
            WHERE sa2."userId" = e."userId"
              AND sa2."siteId" = $1
              AND sa2."deletedAt" IS NULL
              AND e."expenseDate"::date >= sa2."allocatedAt"
              AND (sa2."deallocatedAt" IS NULL OR e."expenseDate"::date <= sa2."deallocatedAt")
          )
        )
      )
  )`;
}

function buildExpenseDateFilter(
  params: any[],
  startDate?: string | null,
  endDate?: string | null,
): string {
  if (startDate && endDate) {
    params.push(startDate, endDate);
    return `AND e."expenseDate"::date >= $${
      params.length - 1
    }::date AND e."expenseDate"::date <= $${params.length}::date`;
  } else if (startDate) {
    params.push(startDate);
    return `AND e."expenseDate"::date >= $${params.length}::date`;
  } else if (endDate) {
    params.push(endDate);
    return `AND e."expenseDate"::date <= $${params.length}::date`;
  }
  return '';
}

function buildFuelDateFilter(
  params: any[],
  startDate?: string | null,
  endDate?: string | null,
): string {
  if (startDate && endDate) {
    params.push(startDate, endDate);
    return `AND fe."fillDate"::date >= $${params.length - 1}::date AND fe."fillDate"::date <= $${
      params.length
    }::date`;
  } else if (startDate) {
    params.push(startDate);
    return `AND fe."fillDate"::date >= $${params.length}::date`;
  } else if (endDate) {
    params.push(endDate);
    return `AND fe."fillDate"::date <= $${params.length}::date`;
  }
  return '';
}

// ── PO Summaries ─────────────────────────────────────────────────────────────

/** SALE purchase_orders total value + count (APPROVED only). */
export const getSalesPOSummaryQuery = (siteId: string) => ({
  query: `
    SELECT
      COALESCE(SUM(po."totalAmount"), 0)::numeric as "totalSalesPOValue",
      COUNT(po.id)::int                          as "totalSalesPOCount"
    FROM purchase_orders po
    WHERE po."siteId" = $1
      AND po."partyType" = 'SALE'
      AND po."approvalStatus" = 'APPROVED'
      AND po."deletedAt" IS NULL
  `,
  params: [siteId],
});

/** PURCHASE purchase_orders total value + count (APPROVED only). */
export const getPurchasePOSummaryQuery = (siteId: string) => ({
  query: `
    SELECT
      COALESCE(SUM(po."totalAmount"), 0)::numeric as "totalPurchasePOValue",
      COUNT(po.id)::int                           as "totalPurchasePOCount"
    FROM purchase_orders po
    WHERE po."siteId" = $1
      AND po."partyType" = 'PURCHASE'
      AND po."approvalStatus" = 'APPROVED'
      AND po."deletedAt" IS NULL
  `,
  params: [siteId],
});

// ── Invoices ─────────────────────────────────────────────────────────────────

/**
 * Every APPROVED invoice of the site (both sides) with its tax split and what has been settled
 * against it. The service takes the P&L GST / TDS from these rows, and receivable / payable (net
 * of TDS).
 *
 * Settled against an invoice:
 *  - paidAmount             — regular transfers rolled up on the invoice (`paidTotal`)
 *  - gstSettledAmount       — held GST moved by a GST transfer: contractor receipts carry the
 *                             invoice id; vendor releases reach it through their GST_RELEASE booking
 *  - advanceAdjustedAmount  — advance settled against the invoice
 */
export const getSiteInvoiceFinancialsQuery = (siteId: string) => ({
  query: `
    SELECT
      i.id,
      i."partyType",
      i."invoiceNumber",
      TO_CHAR(i."invoiceDate", 'YYYY-MM-DD')          as "invoiceDate",
      po."poNumber",
      COALESCE(${partyNameSql('c')}, ${partyNameSql('v')}, 'Unknown') as "partyName",
      v."vendorType",
      i."isGstHold",
      COALESCE(i."taxableAmount", 0)::numeric           as "taxableAmount",
      COALESCE(i."gstAmount", 0)::numeric               as "gstAmount",
      COALESCE(i."tdsAmount", 0)::numeric               as "tdsAmount",
      COALESCE(i."totalAmount", 0)::numeric             as "totalAmount",
      COALESCE(i."paidTotal", 0)::numeric               as "paidAmount",
      COALESCE(i."advanceSettledAmount", 0)::numeric    as "advanceAdjustedAmount",
      COALESCE(gst.amount, 0)::numeric                  as "gstSettledAmount"
    FROM site_invoices i
    JOIN purchase_orders po ON po.id = i."poId" AND po."deletedAt" IS NULL
    LEFT JOIN contractors c ON c.id = i."contractorId"
    LEFT JOIN vendors v     ON v.id = i."vendorId"
    LEFT JOIN LATERAL (
      SELECT SUM(bt."transferAmount") as amount
        FROM bank_transfers bt
        LEFT JOIN book_payments bp ON bp.id = bt."bookPaymentId"
       WHERE bt."deletedAt" IS NULL
         AND bt."paymentType" = 'GST'
         AND COALESCE(bt."invoiceId", bp."invoiceId") = i.id
    ) gst ON true
    WHERE i."siteId" = $1
      AND i."approvalStatus" = 'APPROVED'
      AND i."deletedAt" IS NULL
    ORDER BY i."invoiceDate" DESC
  `,
  params: [siteId],
});

// ── Employee Cost (Payroll) ───────────────────────────────────────────────────

/**
 * CTE `site_payroll`: one row per payroll month and allocation, with the days on the site and the
 * share of that month's company cost (gross after LOP + employer PF / ESIC; deductions such as TDS
 * and employee PF are still the company's money, paid to the government).
 *
 *   share = cost × days on site ÷ days the payroll pays for
 *
 * The payroll of a month with a joining or exit covers only the employed days (kept in its
 * calculation), so the share is taken over those days, not the whole month. Days on site come from
 * the allocation: the site's end date is only planned, and a site cannot be closed while staff are
 * allocated to it. `$1` is the site id array.
 */
export const buildSitePayrollCte = (
  params: any[],
  startDate?: string | null,
  endDate?: string | null,
): string => {
  let fromLimit = '';
  let toLimit = '';
  if (startDate) {
    params.push(startDate);
    fromLimit = `, $${params.length}::date`;
  } else {
    fromLimit = ', s."startDate"';
  }
  if (endDate) {
    params.push(endDate);
    toLimit = `, $${params.length}::date`;
  }
  return `
    site_payroll AS (
      SELECT
        sa."siteId",
        p."userId",
        p.status,
        p.month,
        p.year,
        COALESCE(p."paidOn"::date, p."paidAt"::date) AS paid_on,
        d.days,
        (p."grossEarnings" + COALESCE(p."employerPf", 0) + COALESCE(p."employerEsic", 0))
          * d.days::numeric / (w.paid_to - w.paid_from + 1) AS cost
      FROM payroll p
      JOIN site_allocations sa ON sa."userId" = p."userId" AND sa."deletedAt" IS NULL
      JOIN sites s ON s.id = sa."siteId" AND s."deletedAt" IS NULL
      CROSS JOIN LATERAL (
        SELECT
          COALESCE((p.calculation->>'employedFrom')::date, make_date(p.year, p.month, 1)) AS paid_from,
          COALESCE(
            (p.calculation->>'employedTo')::date,
            (make_date(p.year, p.month, 1) + INTERVAL '1 month - 1 day')::date
          ) AS paid_to
      ) w
      CROSS JOIN LATERAL (
        SELECT LEAST(w.paid_to, sa."deallocatedAt"${toLimit})
               - GREATEST(w.paid_from, sa."allocatedAt"${fromLimit}) + 1 AS days
      ) d
      WHERE p."deletedAt" IS NULL
        AND p.status IN ('PAID', 'APPROVED')
        AND sa."siteId" = ANY($1::uuid[])
        AND d.days > 0
    )`;
};

/** Salary paid, one row per employee and payroll month: what `paid` of getSitesPayrollSummaryQuery adds up. */
export const getSiteSalaryEntriesQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [[siteId]];
  const cte = buildSitePayrollCte(params, startDate, endDate);
  return {
    query: `
      WITH ${cte}
      SELECT
        to_char(MAX(sp.paid_on), 'YYYY-MM-DD')                                  as date,
        ${employeeNameSql('u')}                                                 as "partyName",
        sp.year || '-' || LPAD(sp.month::text, 2, '0')                          as period,
        SUM(sp.days)::int                                                       as days,
        SUM(sp.cost)::numeric                                                   as amount
      FROM site_payroll sp
      JOIN users u ON u.id = sp."userId"
      WHERE sp.status = 'PAID'
      GROUP BY u.id, u."firstName", u."lastName", u."employeeId", sp.year, sp.month
    `,
    params,
  };
};

/** Payroll cost per employee of a site, with their days on site (see buildSitePayrollCte). */
export const getSitePayrollByEmployeeDetailQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [[siteId]];
  const cte = buildSitePayrollCte(params, startDate, endDate);
  return {
    query: `
      WITH ${cte}
      SELECT
        COALESCE(
          NULLIF(TRIM(COALESCE(u."firstName",'') || ' ' || COALESCE(u."lastName",'')), ''),
          u."employeeId"::text
        )                        as "employeeName",
        u."employeeId"::text     as "employeeCode",
        SUM(sp.cost)::numeric    as "allocatedAmount",
        SUM(sp.days)::int        as "workingDays"
      FROM site_payroll sp
      JOIN users u ON u.id = sp."userId"
      GROUP BY u.id, u."firstName", u."lastName", u."employeeId"
      ORDER BY "allocatedAmount" DESC
    `,
    params,
  };
};

/** Payroll cost per site: `total` (approved or paid) and `paid`, the part already paid out. */
export const getSitesPayrollSummaryQuery = (
  siteIds: string[],
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteIds];
  const cte = buildSitePayrollCte(params, startDate, endDate);
  return {
    query: `
      WITH ${cte}
      SELECT
        "siteId",
        SUM(cost)::numeric                                        as total,
        COALESCE(SUM(cost) FILTER (WHERE status = 'PAID'), 0)::numeric as paid
      FROM site_payroll
      GROUP BY "siteId"
    `,
    params,
  };
};

// ── Operational Expense (expenses table) ─────────────────────────────────────

/** Operational expense total for a site (expenses table). */
export const getOpExpenseTotalQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteId];
  const expenseDateFilter = buildExpenseDateFilter(params, startDate, endDate);
  return {
    query: `
      WITH ${buildSiteExpensesCTE(expenseDateFilter)}
      SELECT COALESCE(SUM(fe.amount), 0)::numeric as total
      FROM filtered_expenses fe
    `,
    params,
  };
};

/**
 * Operational expense per (employee, category) — gives the regular-expense
 * employee-wise summary with expenseType per row.
 */
export const getOpExpenseByEmployeeAndCategoryQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteId];
  const expenseDateFilter = buildExpenseDateFilter(params, startDate, endDate);
  return {
    query: `
      WITH ${buildSiteExpensesCTE(expenseDateFilter)}
      SELECT
        COALESCE(
          NULLIF(TRIM(COALESCE(u."firstName",'') || ' ' || COALESCE(u."lastName",'')), ''),
          u."employeeId"::text
        )                                       as "employeeName",
        u."employeeId"::text                    as "employeeCode",
        COALESCE(fe.category, 'Uncategorized') as "expenseType",
        COALESCE(SUM(fe.amount), 0)::numeric    as "expenseAmount"
      FROM filtered_expenses fe
      JOIN users u ON u.id = fe."userId" AND u."deletedAt" IS NULL
      GROUP BY u.id, u."firstName", u."lastName", u."employeeId", fe.category
      ORDER BY "expenseAmount" DESC
    `,
    params,
  };
};

/** Operational expense grouped by category. */
export const getOpExpenseByCategoryQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteId];
  const expenseDateFilter = buildExpenseDateFilter(params, startDate, endDate);
  return {
    query: `
      WITH ${buildSiteExpensesCTE(expenseDateFilter)}
      SELECT
        COALESCE(fe.category, 'Uncategorized') as "categoryName",
        COALESCE(SUM(fe.amount), 0)::numeric    as amount
      FROM filtered_expenses fe
      GROUP BY fe.category
      ORDER BY amount DESC
    `,
    params,
  };
};

// ── Money given to site staff vs spent (expense & fuel) ─────────────────────
//
// Expense and fuel count in the P&L as money GIVEN, not as money spent:
//  - Expense given: approved `settlement` credits — money actually paid to the employee (cash /
//    NEFT / UPI). System allowances (fooding) and penalties are not money given.
//  - Fuel given: approved fuel credits, plus fuel filled on the company petro card (paid by the
//    company directly).
//  - Spent: approved expense debits (payroll items and asset recovery left out) and approved fuel
//    fills — shown as information, with what is still with the employee.
// A row belongs to a site when tagged to it, or when the employee was allocated there on its date.
// Money given after the employee left their last site belongs to no allocation: it counts on that
// site up to what the site still owed them (spent − given); anything above it is not its cost.

export const expenseGivenSql = (e: string) =>
  `(${e}."transactionType" = 'credit' AND LOWER(COALESCE(${e}.category, '')) = 'settlement')`;
// On the `e` alias, like EXCLUDED_EXPENSE_CATEGORIES_SQL.
const EXPENSE_SPENT_SQL = `(e."transactionType" = 'debit' ${EXCLUDED_EXPENSE_CATEGORIES_SQL})`;
export const fuelGivenSql = (f: string) =>
  `(${f}."transactionType" = 'credit' OR (${f}."transactionType" = 'debit' AND LOWER(COALESCE(${f}."paymentMode", '')) = 'petro_card'))`;
const fuelSpentSql = (f: string) => `(${f}."transactionType" = 'debit')`;

const onSiteSql = (row: string, dateCol: string, site: string) => `
  EXISTS (
    SELECT 1 FROM site_allocations sa
    WHERE sa."userId" = ${row}."userId"
      AND sa."siteId" = ${site}
      AND sa."deletedAt" IS NULL
      AND ${row}."${dateCol}"::date >= sa."allocatedAt"
      AND (sa."deallocatedAt" IS NULL OR ${row}."${dateCol}"::date <= sa."deallocatedAt")
  )`;

/**
 * The row's employee was on no site on its date, and `site` is the one they left last before it.
 */
const lastSiteLeftSql = (row: string, dateCol: string, site: string) => `
  ${site} = (
    SELECT CASE WHEN la."deallocatedAt" < ${row}."${dateCol}"::date THEN la."siteId" END
    FROM site_allocations la
    WHERE la."userId" = ${row}."userId"
      AND la."deletedAt" IS NULL
      AND la."allocatedAt" <= ${row}."${dateCol}"::date
    ORDER BY la."deallocatedAt" DESC NULLS FIRST, la."allocatedAt" DESC
    LIMIT 1
  )`;

/** SQL: money given on site plus later money given, up to what the site still owed them. */
const givenWithLateSql = (row: string) =>
  `(${row}.given + LEAST(${row}.late_given, GREATEST(${row}.spent - ${row}.given, 0)))`;

/**
 * Per site and employee: expense / fuel money given and spent. Dates (optional) filter on the
 * expense date / fill date.
 */
export const getSitesStaffMoneyQuery = (
  siteIds: string[],
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteIds];
  const expenseDateFilter = buildExpenseDateFilter(params, startDate, endDate);
  const fuelDateFilter = buildFuelDateFilter(params, startDate, endDate);
  return {
    query: `
      WITH exp AS (
        SELECT
          s.id as site_id,
          e."userId",
          COALESCE(SUM(e.amount) FILTER (WHERE m.on_site AND ${expenseGivenSql('e')}), 0) as given,
          COALESCE(SUM(e.amount) FILTER (WHERE NOT m.on_site), 0) as late_given,
          COALESCE(SUM(e.amount) FILTER (WHERE m.on_site AND ${EXPENSE_SPENT_SQL}), 0) as spent
        FROM unnest($1::uuid[]) AS s(id)
        JOIN expenses e
          ON e."deletedAt" IS NULL
         AND e."approvalStatus" = 'approved'
         AND e."isActive" = true
         AND (${expenseGivenSql('e')} OR ${EXPENSE_SPENT_SQL})
         ${expenseDateFilter}
        CROSS JOIN LATERAL (
          SELECT (COALESCE(e."siteId" = s.id, false) OR ${onSiteSql(
            'e',
            'expenseDate',
            's.id',
          )}) as on_site
        ) m
        WHERE m.on_site
           OR (e."siteId" IS NULL AND ${expenseGivenSql('e')}
               AND ${lastSiteLeftSql('e', 'expenseDate', 's.id')})
        GROUP BY s.id, e."userId"
      ),
      fuel AS (
        SELECT
          s.id as site_id,
          fe."userId",
          COALESCE(SUM(fe."fuelAmount") FILTER (WHERE m.on_site AND ${fuelGivenSql(
            'fe',
          )}), 0) as given,
          COALESCE(SUM(fe."fuelAmount") FILTER (WHERE NOT m.on_site), 0) as late_given,
          COALESCE(SUM(fe."fuelAmount") FILTER (WHERE m.on_site AND ${fuelSpentSql(
            'fe',
          )}), 0) as spent
        FROM unnest($1::uuid[]) AS s(id)
        JOIN fuel_expenses fe
          ON fe."deletedAt" IS NULL
         AND fe."approvalStatus" = 'approved'
         AND fe."isActive" = true
         ${fuelDateFilter}
        CROSS JOIN LATERAL (
          SELECT ${onSiteSql('fe', 'fillDate', 's.id')} as on_site
        ) m
        WHERE m.on_site
           OR (fe."transactionType" = 'credit' AND ${lastSiteLeftSql('fe', 'fillDate', 's.id')})
        GROUP BY s.id, fe."userId"
      )
      SELECT
        COALESCE(exp.site_id, fuel.site_id)               as "siteId",
        COALESCE(
          NULLIF(TRIM(COALESCE(u."firstName",'') || ' ' || COALESCE(u."lastName",'')), ''),
          u."employeeId"::text
        )                                                  as "employeeName",
        u.id                                               as "userId",
        u."employeeId"::text                               as "employeeCode",
        COALESCE(${givenWithLateSql('exp')}, 0)::numeric   as "expenseGiven",
        COALESCE(exp.spent, 0)::numeric                    as "expenseSpent",
        COALESCE(${givenWithLateSql('fuel')}, 0)::numeric  as "fuelGiven",
        COALESCE(fuel.spent, 0)::numeric                   as "fuelSpent"
      FROM exp
      FULL JOIN fuel ON fuel.site_id = exp.site_id AND fuel."userId" = exp."userId"
      JOIN users u ON u.id = COALESCE(exp."userId", fuel."userId")
      -- Leave out someone whose only money came later and was not owed by the site.
      WHERE COALESCE(${givenWithLateSql('exp')}, 0) <> 0 OR COALESCE(exp.spent, 0) <> 0
         OR COALESCE(${givenWithLateSql('fuel')}, 0) <> 0 OR COALESCE(fuel.spent, 0) <> 0
      ORDER BY
        COALESCE(${givenWithLateSql('exp')}, 0) + COALESCE(${givenWithLateSql('fuel')}, 0) DESC,
        COALESCE(exp.spent, 0) + COALESCE(fuel.spent, 0) DESC
    `,
    params,
  };
};

// ── Fuel Expense ─────────────────────────────────────────────────────────────

/** Fuel expense total at a site (via employee allocation at fill date). */
export const getFuelExpenseTotalQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteId];
  const fuelDateFilter = buildFuelDateFilter(params, startDate, endDate);
  return {
    query: `
      WITH site_employees AS (
        SELECT DISTINCT sa."userId"
        FROM site_allocations sa
        WHERE sa."siteId" = $1 AND sa."deletedAt" IS NULL
      )
      SELECT COALESCE(SUM(fe."fuelAmount"), 0)::numeric as total
      FROM fuel_expenses fe
      WHERE fe."deletedAt" IS NULL
        AND fe."approvalStatus" = 'approved'
        AND fe."transactionType" = 'debit'
        AND fe."isActive" = true
        AND fe."userId" IN (SELECT "userId" FROM site_employees)
        ${fuelDateFilter}
        AND EXISTS (
          SELECT 1 FROM site_allocations sa
          WHERE sa."userId" = fe."userId"
            AND sa."siteId" = $1
            AND sa."deletedAt" IS NULL
            AND fe."fillDate"::date >= sa."allocatedAt"
            AND (sa."deallocatedAt" IS NULL OR fe."fillDate"::date <= sa."deallocatedAt")
        )
    `,
    params,
  };
};

/** Fuel expense per employee + vehicle combination (via employee allocation at fill date). */
export const getFuelExpenseByEmployeeQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteId];
  const fuelDateFilter = buildFuelDateFilter(params, startDate, endDate);
  return {
    query: `
      WITH site_employees AS (
        SELECT DISTINCT sa."userId"
        FROM site_allocations sa
        WHERE sa."siteId" = $1 AND sa."deletedAt" IS NULL
      )
      SELECT
        COALESCE(
          NULLIF(TRIM(COALESCE(u."firstName",'') || ' ' || COALESCE(u."lastName",'')), ''),
          u."employeeId"::text
        )                                              as "employeeName",
        u."employeeId"::text                           as "employeeCode",
        COALESCE(vm."registrationNo", 'Unknown')       as "vehicleNumber",
        COALESCE(SUM(fe."fuelAmount"), 0)::numeric     as "expenseAmount"
      FROM fuel_expenses fe
      JOIN  users          u  ON u.id  = fe."userId"     AND u."deletedAt"  IS NULL
      LEFT JOIN vehicle_masters vm ON vm.id = fe."vehicleId" AND vm."deletedAt" IS NULL
      WHERE fe."deletedAt" IS NULL
        AND fe."approvalStatus" = 'approved'
        AND fe."transactionType" = 'debit'
        AND fe."isActive" = true
        AND fe."userId" IN (SELECT "userId" FROM site_employees)
        ${fuelDateFilter}
        AND EXISTS (
          SELECT 1 FROM site_allocations sa
          WHERE sa."userId" = fe."userId"
            AND sa."siteId" = $1
            AND sa."deletedAt" IS NULL
            AND fe."fillDate"::date >= sa."allocatedAt"
            AND (sa."deallocatedAt" IS NULL OR fe."fillDate"::date <= sa."deallocatedAt")
        )
      GROUP BY u.id, u."firstName", u."lastName", u."employeeId", vm."registrationNo"
      ORDER BY "expenseAmount" DESC
    `,
    params,
  };
};

// ── Project list P&L summary (many sites, set-based) ─────────────────────────
//
// Same figures as getSiteFinancialDetail with no date filter, for many sites in a few queries
// (bank received, invoice figures, advance losses, payroll, money given to site staff), fed into
// the same computeProjectPnl. Keep these in step with the single-site queries.

/**
 * Approved invoices per site: sales GST / TDS and purchases at taxable value (same invoices as
 * getSiteInvoiceFinancialsQuery). A freelancer vendor's GST gives no credit, so it is a cost.
 */
export const getSitesInvoiceSummaryQuery = (siteIds: string[]) => ({
  query: `
    SELECT
      i."siteId",
      COUNT(*) FILTER (WHERE i."partyType" = 'SALE')::int as "salesInvoiceCount",
      COALESCE(SUM(i."gstAmount") FILTER (WHERE i."partyType" = 'SALE'), 0)::numeric as "salesGst",
      COALESCE(SUM(i."tdsAmount") FILTER (WHERE i."partyType" = 'SALE'), 0)::numeric as "salesTds",
      COALESCE(SUM(i."taxableAmount") FILTER (WHERE i."partyType" = 'SALE'), 0)::numeric
        as "salesTaxable",
      COALESCE(SUM(i."advanceSettledAmount") FILTER (WHERE i."partyType" = 'SALE'), 0)::numeric
        as "salesAdvanceAdjusted",
      COALESCE(SUM(i."taxableAmount") FILTER (WHERE i."partyType" = 'PURCHASE'), 0)::numeric
        as "purchaseTaxable",
      COALESCE(SUM(i."gstAmount") FILTER (
        WHERE i."partyType" = 'PURCHASE' AND v."vendorType" = 'FREELANCER'
      ), 0)::numeric as "nonCreditableGst"
    FROM site_invoices i
    JOIN purchase_orders po ON po.id = i."poId" AND po."deletedAt" IS NULL
    LEFT JOIN vendors v ON v.id = i."vendorId"
    WHERE i."siteId" = ANY($1::uuid[])
      AND i."approvalStatus" = 'APPROVED'
      AND i."deletedAt" IS NULL
    GROUP BY i."siteId"
  `,
  params: [siteIds],
});

/**
 * Approved advance closures with no invoice and no money moving, per site (same as lossAmount in
 * getSiteTransferredAdvanceQuery): vendor advances written off (a cost) and contractor advances
 * retained (money in).
 */
export const getSitesAdvanceLossQuery = (siteIds: string[]) => ({
  query: `
    SELECT l."siteId",
           COALESCE(SUM(l.amount) FILTER (WHERE l."partyType" = 'PURCHASE'), 0)::numeric as "advanceLoss",
           COALESCE(SUM(l.amount) FILTER (WHERE l."partyType" = 'SALE'), 0)::numeric as "advanceRetained"
      FROM advance_losses l
     WHERE l."siteId" = ANY($1::uuid[])
       AND l."deletedAt" IS NULL
       AND l."approvalStatus" = 'APPROVED'
     GROUP BY l."siteId"
  `,
  params: [siteIds],
});

// ── Payment (bank_transfers) ──────────────────────────────────────────────────

/**
 * Advances of one side on a site whose money has moved but is not yet adjusted against any
 * invoice — vendor advances that reached the vendor's bank (PURCHASE), or contractor advances that
 * reached ours (SALE). Only money that moved counts (a booked vendor advance still waiting for its
 * transfer is not paid), capped at the advance amount, less what approved invoices have consumed.
 * Information only.
 */
export const getSiteTransferredAdvanceQuery = (siteId: string, partyType = 'PURCHASE') => ({
  query: `
    WITH advance_paid AS (
      SELECT
        ap.id,
        ap.amount,
        ap."settledAmount",
        ap."recoveredAmount",
        COALESCE((
          SELECT SUM(m."transferAmount")
            FROM (${ADVANCE_MONEY_MOVED_SQL}) m
           WHERE m."advancePaymentId" = ap.id
        ), 0) as transferred
      FROM advance_payments ap
      WHERE ap."siteId" = $1
        AND ap."partyType" = $2
        AND ap."deletedAt" IS NULL
        AND ap."approvalStatus" = 'APPROVED'
    ), advance_open AS (
      SELECT
        LEAST(amount, transferred) as paid,
        -- Invoice-adjusted part of what was paid (settled minus refunds / losses).
        GREATEST(0, LEAST(amount, transferred, COALESCE("settledAmount", 0))
                    - COALESCE("recoveredAmount", 0)) as adjusted,
        GREATEST(0, LEAST(amount, transferred) - COALESCE("settledAmount", 0)) as unadjusted
      FROM advance_paid
    )
    -- Refunds and approved losses are already inside "settledAmount", so they are not unadjusted.
    -- A refund (bank transfer received) came back to us and costs nothing; a loss is money gone,
    -- so the caller adds it to cost.
    , closed AS (
      SELECT
        COALESCE((
          SELECT SUM(l.amount)
            FROM advance_losses l
           WHERE l."siteId" = $1
             AND l."partyType" = $2
             AND l."deletedAt" IS NULL
             AND l."approvalStatus" = 'APPROVED'
        ), 0) AS loss,
        COALESCE((
          SELECT SUM(bt."transferAmount")
            FROM bank_transfers bt
            JOIN advance_payments rap ON rap.id = bt."advancePaymentId"
           WHERE rap."siteId" = $1
             AND rap."partyType" = $2
             AND bt."deletedAt" IS NULL
             AND ${transferIsRefundSql('bt')}
        ), 0) AS refunded
    )
    SELECT
      COALESCE(SUM(unadjusted), 0)::numeric        as "unadjustedAmount",
      COUNT(*) FILTER (WHERE unadjusted > 0)::int  as "unadjustedCount",
      COALESCE(SUM(paid), 0)::numeric              as "paidAmount",
      COALESCE(SUM(adjusted), 0)::numeric          as "adjustedAmount",
      MAX(c.loss)::numeric                         as "lossAmount",
      MAX(c.refunded)::numeric                     as "refundedAmount"
    FROM advance_open CROSS JOIN closed c
  `,
  params: [siteId, partyType],
});

// ==================== SITE TIMELINE QUERIES ====================

/**
 * Get timeline events for a site
 */
export const getSiteTimelineQuery = (
  siteId: string,
  eventType?: string,
  startDate?: string,
  endDate?: string,
  limit = 50,
) => {
  const params: any[] = [siteId, limit];
  const conditions: string[] = [];

  if (eventType) {
    params.push(eventType);
    conditions.push(`event_type = $${params.length}`);
  }

  if (startDate) {
    params.push(startDate);
    conditions.push(`event_date >= $${params.length}::date`);
  }

  if (endDate) {
    params.push(endDate);
    conditions.push(`event_date <= $${params.length}::date`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  return {
    query: `
      WITH timeline_events AS (
        -- Site creation
        SELECT
          s.id::text as id,
          to_char(s."createdAt", 'YYYY-MM-DD') as event_date,
          to_char(s."createdAt", 'HH24:MI:SS.US') || 'Z' as event_time,
          'SITE_CREATED' as event_type,
          'Site Created' as title,
          'Site was created' as description,
          NULL as actor
        FROM sites s
        WHERE s.id = $1 AND s."deletedAt" IS NULL

        UNION ALL

        -- Status changes
        SELECT
          ssh.id::text,
          to_char(ssh."createdAt", 'YYYY-MM-DD'),
          to_char(ssh."createdAt", 'HH24:MI:SS.US') || 'Z',
          'STATUS_CHANGED',
          'Status Changed to ' || ssh."toStatus",
          COALESCE(ssh.reason, 'Status changed from ' || COALESCE(ssh."fromStatus", 'N/A') || ' to ' || ssh."toStatus"),
          (SELECT u."firstName" || ' ' || u."lastName" FROM users u WHERE u.id = ssh."changedBy")
        FROM site_status_history ssh
        WHERE ssh."siteId" = $1

        UNION ALL

        -- Contractor assignments
        SELECT
          sc.id::text,
          to_char(sc."createdAt", 'YYYY-MM-DD'),
          to_char(sc."createdAt", 'HH24:MI:SS.US') || 'Z',
          'CONTRACTOR_ASSIGNED',
          'Contractor Assigned',
          'Contractor ' || c.name || ' was assigned to the site',
          NULL
        FROM site_contractors sc
        INNER JOIN contractors c ON sc."contractorId" = c.id
        WHERE sc."siteId" = $1

        UNION ALL

        -- Employee allocations (allocatedAt is DATE type, no time component)
        SELECT
          sa.id::text,
          to_char(sa."allocatedAt", 'YYYY-MM-DD'),
          NULL::text,
          CASE WHEN sa."deallocatedAt" IS NOT NULL THEN 'EMPLOYEE_DEALLOCATED' ELSE 'EMPLOYEE_ALLOCATED' END,
          CASE WHEN sa."deallocatedAt" IS NOT NULL THEN 'Employee Deallocated' ELSE 'Employee Allocated' END,
          u."firstName" || ' ' || u."lastName" ||
            CASE WHEN sa."deallocatedAt" IS NOT NULL THEN ' was deallocated from the site' ELSE ' was allocated to the site' END,
          NULL
        FROM site_allocations sa
        INNER JOIN users u ON sa."userId" = u.id
        WHERE sa."siteId" = $1 AND sa."deletedAt" IS NULL

        UNION ALL

        -- Documents uploaded
        SELECT
          sd.id::text,
          to_char(sd."createdAt", 'YYYY-MM-DD'),
          to_char(sd."createdAt", 'HH24:MI:SS.US') || 'Z',
          'DOCUMENT_UPLOADED',
          sd."documentType" || ' Uploaded',
          sd."documentType" ||
            CASE WHEN sd."documentNumber" IS NOT NULL THEN ' #' || sd."documentNumber" ELSE '' END,
          NULL
        FROM site_documents sd
        WHERE sd."siteId" = $1 AND sd."deletedAt" IS NULL
      )
      SELECT * FROM timeline_events
      ${whereClause}
      ORDER BY event_date DESC, event_time DESC
      LIMIT $2
    `,
    params,
  };
};

/**
 * Money given to site staff, one row per payment: the rows behind `expenseGiven` / `fuelGiven` of
 * getSitesStaffMoneyQuery. `onSite` false = given after they left their last site, this one; it
 * counts only up to what the site owed them (see buildCashEntries).
 */
export const getSiteStaffEntriesQuery = (
  siteId: string,
  startDate?: string | null,
  endDate?: string | null,
) => {
  const params: any[] = [siteId];
  const expenseDateFilter = buildExpenseDateFilter(params, startDate, endDate);
  const fuelDateFilter = buildFuelDateFilter(params, startDate, endDate);
  return {
    query: `
      SELECT g.*, ${employeeNameSql('u')} as "partyName"
      FROM (
        SELECT
          'EXPENSE' as kind, e."userId", to_char(e."expenseDate", 'YYYY-MM-DD') as date,
          e.amount::numeric as amount, e."transactionId" as "utrNumber", e."paymentMode", m.on_site as "onSite"
        FROM expenses e
        CROSS JOIN LATERAL (
          SELECT (COALESCE(e."siteId" = $1::uuid, false)
                  OR ${onSiteSql('e', 'expenseDate', '$1::uuid')}) as on_site
        ) m
        WHERE e."deletedAt" IS NULL
          AND e."approvalStatus" = 'approved'
          AND e."isActive" = true
          AND ${expenseGivenSql('e')}
          ${expenseDateFilter}
          AND (m.on_site OR (e."siteId" IS NULL AND ${lastSiteLeftSql(
            'e',
            'expenseDate',
            '$1::uuid',
          )}))
        UNION ALL
        SELECT
          'FUEL', fe."userId", to_char(fe."fillDate", 'YYYY-MM-DD'),
          fe."fuelAmount"::numeric, fe."transactionId", fe."paymentMode", m.on_site
        FROM fuel_expenses fe
        CROSS JOIN LATERAL (
          SELECT ${onSiteSql('fe', 'fillDate', '$1::uuid')} as on_site
        ) m
        WHERE fe."deletedAt" IS NULL
          AND fe."approvalStatus" = 'approved'
          AND fe."isActive" = true
          ${fuelDateFilter}
          AND ((m.on_site AND ${fuelGivenSql('fe')})
               OR (NOT m.on_site AND fe."transactionType" = 'credit'
                   AND ${lastSiteLeftSql('fe', 'fillDate', '$1::uuid')}))
      ) g
      JOIN users u ON u.id = g."userId"
    `,
    params,
  };
};
