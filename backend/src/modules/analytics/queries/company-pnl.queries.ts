import { transferSettlesSql } from '../../common/financials/advance-closure.helper';
import {
  bankTransferCountsSql,
  buildSitePayrollCte,
  expenseGivenSql,
  fuelGivenSql,
  tdsDepositedCountsSql,
} from './analytics.queries';

/**
 * Company P&L: the rows of the project P&L (see getSitesProfitabilitySummary) by project and day,
 * for every live project, plus salary and staff money of the whole company, so what is on no
 * project can be told. Keep the conditions in step with the project queries: over all days a
 * project's rows add up to its own page.
 */

/** Live projects. */
export const getCompanyProjectsQuery = () => ({
  query: `
    SELECT s.id AS "siteId", TRIM(s.name) AS name, s.status
      FROM sites s
     WHERE s."deletedAt" IS NULL
  `,
  params: [],
});

/** Approved invoices by project and invoice date. */
export const getCompanyInvoicesByDayQuery = (siteIds: string[]) => ({
  query: `
    WITH inv AS (
      SELECT
        i."siteId",
        to_char(COALESCE(i."invoiceDate", i."createdAt"::date), 'YYYY-MM-DD') AS date,
        i."partyType",
        COALESCE(i."taxableAmount", 0)                           AS taxable,
        CASE WHEN v."vendorType" = 'FREELANCER' THEN COALESCE(i."gstAmount", 0) ELSE 0 END
                                                                 AS freelancer_gst,
        COALESCE(i."totalAmount", 0) - COALESCE(i."tdsAmount", 0) AS net,
        COALESCE(i."paidTotal", 0) + COALESCE(i."advanceSettledAmount", 0)
          + COALESCE(gst.amount, 0)                              AS settled
      FROM site_invoices i
      JOIN purchase_orders po ON po.id = i."poId" AND po."deletedAt" IS NULL
      LEFT JOIN vendors v ON v.id = i."vendorId"
      LEFT JOIN LATERAL (
        SELECT SUM(bt."transferAmount") AS amount
          FROM bank_transfers bt
          LEFT JOIN book_payments bp ON bp.id = bt."bookPaymentId"
         WHERE bt."deletedAt" IS NULL
           AND bt."paymentType" = 'GST'
           AND COALESCE(bt."invoiceId", bp."invoiceId") = i.id
      ) gst ON true
      WHERE i."siteId" = ANY($1::uuid[])
        AND i."approvalStatus" = 'APPROVED'
        AND i."deletedAt" IS NULL
    )
    SELECT
      "siteId",
      date,
      COALESCE(SUM(taxable) FILTER (WHERE "partyType" = 'SALE'), 0)::numeric     AS "salesTaxable",
      COALESCE(SUM(net) FILTER (WHERE "partyType" = 'SALE'), 0)::numeric         AS "netReceivable",
      COALESCE(SUM(settled) FILTER (WHERE "partyType" = 'SALE'), 0)::numeric     AS "receivableSettled",
      COALESCE(SUM(GREATEST(0, net - settled)) FILTER (WHERE "partyType" = 'SALE'), 0)::numeric
                                                                                 AS "stillToReceive",
      COALESCE(SUM(taxable) FILTER (WHERE "partyType" = 'PURCHASE'), 0)::numeric AS "purchaseTaxable",
      COALESCE(SUM(freelancer_gst) FILTER (WHERE "partyType" = 'PURCHASE'), 0)::numeric
                                                                                 AS "nonCreditableGst",
      COALESCE(SUM(GREATEST(0, net - settled)) FILTER (WHERE "partyType" = 'PURCHASE'), 0)::numeric
                                                                                 AS "stillToPay"
    FROM inv
    GROUP BY "siteId", date
  `,
  params: [siteIds],
});

/** Approved advance write-offs (a cost) and contractor advances retained, by day. */
export const getCompanyAdvanceLossByDayQuery = (siteIds: string[]) => ({
  query: `
    SELECT l."siteId", to_char(l."lossDate", 'YYYY-MM-DD') AS date,
           COALESCE(SUM(l.amount) FILTER (WHERE l."partyType" = 'PURCHASE'), 0)::numeric AS "advanceLoss",
           COALESCE(SUM(l.amount) FILTER (WHERE l."partyType" = 'SALE'), 0)::numeric     AS "advanceRetained"
      FROM advance_losses l
     WHERE l."siteId" = ANY($1::uuid[])
       AND l."deletedAt" IS NULL
       AND l."approvalStatus" = 'APPROVED'
     GROUP BY 1, 2
  `,
  params: [siteIds],
});

/** Contractor and vendor money in the bank, and vendor TDS deposited, by the day it moved. */
export const getCompanyBankByDayQuery = (siteIds: string[]) => ({
  query: `
    SELECT bt."siteId", to_char(bt."transferDate", 'YYYY-MM-DD') AS date,
           COALESCE(SUM(CASE WHEN ${transferSettlesSql('bt')} THEN bt."transferAmount"
                             ELSE -bt."transferAmount" END)
             FILTER (WHERE bt."partyType" = 'SALE'), 0)::numeric     AS "contractorCash",
           COALESCE(SUM(CASE WHEN ${transferSettlesSql('bt')} THEN bt."transferAmount"
                             ELSE -bt."transferAmount" END)
             FILTER (WHERE bt."partyType" = 'PURCHASE'), 0)::numeric AS "vendorCash",
           0::numeric                                                AS "tdsDeposited"
      FROM bank_transfers bt
      LEFT JOIN book_payments bp ON bp.id = bt."bookPaymentId"
     WHERE bt."siteId" = ANY($1::uuid[])
       AND ${bankTransferCountsSql('bt', 'bp')}
     GROUP BY 1, 2
    UNION ALL
    SELECT tp."siteId", to_char(tp."paymentDate", 'YYYY-MM-DD'), 0, 0,
           COALESCE(SUM(tp."netAmount"), 0)::numeric
      FROM tds_payments tp
     WHERE tp."siteId" = ANY($1::uuid[])
       AND ${tdsDepositedCountsSql('tp')}
     GROUP BY 1, 2
  `,
  params: [siteIds],
});

/** SQL: last day of the payroll month, the day its salary counts on. */
const monthEndSql = (year: string, month: string): string =>
  `(make_date(${year}, ${month}, 1) + INTERVAL '1 month' - INTERVAL '1 day')::date`;

/** SQL: day the salary was paid; the end of its month when it was saved without a date. */
const paidDateSql = (paidOn: string, year: string, month: string): string =>
  `to_char(COALESCE(${paidOn}, ${monthEndSql(year, month)}), 'YYYY-MM-DD')`;

/** Salary share of each project, by the end of the payroll month and by the day it was paid. */
export const getCompanyProjectSalaryQuery = (siteIds: string[]) => {
  const params: any[] = [siteIds];
  const cte = buildSitePayrollCte(params);
  return {
    query: `
      WITH ${cte}
      SELECT "siteId",
             to_char(${monthEndSql('year', 'month')}, 'YYYY-MM-DD') AS date,
             ${paidDateSql('paid_on', 'year', 'month')}           AS "paidDate",
             (status = 'PAID')                                    AS "isPaid",
             SUM(cost)::numeric                                   AS amount
        FROM site_payroll
       GROUP BY 1, 2, 3, 4
    `,
    params,
  };
};

/** Salary of everyone at company cost, on a project or not (same cost as buildSitePayrollCte). */
export const getCompanySalaryQuery = () => ({
  query: `
    SELECT to_char(${monthEndSql('p.year', 'p.month')}, 'YYYY-MM-DD') AS date,
           ${paidDateSql('COALESCE(p."paidOn"::date, p."paidAt"::date)', 'p.year', 'p.month')}
                                                                  AS "paidDate",
           (p.status = 'PAID')                                    AS "isPaid",
           SUM(p."grossEarnings" + COALESCE(p."employerPf", 0) + COALESCE(p."employerEsic", 0))::numeric
                                                                  AS amount
      FROM payroll p
     WHERE p."deletedAt" IS NULL
       AND p.status IN ('PAID', 'APPROVED')
     GROUP BY 1, 2, 3
  `,
  params: [],
});

/**
 * Money given to staff for expenses and fuel, one row per payment and project it counts on, the
 * way getSitesStaffMoneyQuery places it: tagged to the project or allocated there on its date
 * (`onSite`), else given after they left their last project. `siteId` null = on no project.
 */
export const getCompanyStaffGivenQuery = (siteIds: string[]) => ({
  query: `
    WITH given AS (
      SELECT e.id, 'EXPENSE' AS kind, e."userId", e."siteId" AS tagged,
             e."expenseDate"::date AS on_date, e.amount::numeric AS amount, true AS can_be_late
        FROM expenses e
       WHERE e."deletedAt" IS NULL AND e."approvalStatus" = 'approved' AND e."isActive" = true
         AND ${expenseGivenSql('e')}
      UNION ALL
      SELECT fe.id, 'FUEL', fe."userId", NULL::uuid, fe."fillDate"::date, fe."fuelAmount"::numeric,
             fe."transactionType" = 'credit'
        FROM fuel_expenses fe
       WHERE fe."deletedAt" IS NULL AND fe."approvalStatus" = 'approved' AND fe."isActive" = true
         AND ${fuelGivenSql('fe')}
    )
    SELECT g.id, g.kind, g."userId", to_char(g.on_date, 'YYYY-MM-DD') AS date, g.amount,
           placed."siteId", COALESCE(placed.on_site, false) AS "onSite"
      FROM given g
      LEFT JOIN LATERAL (
        SELECT here."siteId", true AS on_site
          FROM (
            SELECT g.tagged AS "siteId" WHERE g.tagged IS NOT NULL
            UNION
            SELECT sa."siteId"
              FROM site_allocations sa
             WHERE sa."userId" = g."userId" AND sa."deletedAt" IS NULL
               AND g.on_date >= sa."allocatedAt"
               AND (sa."deallocatedAt" IS NULL OR g.on_date <= sa."deallocatedAt")
          ) here
        UNION ALL
        SELECT late."siteId", false
          FROM (
            SELECT la."siteId", la."deallocatedAt"
              FROM site_allocations la
             WHERE la."userId" = g."userId" AND la."deletedAt" IS NULL
               AND la."allocatedAt" <= g.on_date
             ORDER BY la."deallocatedAt" DESC NULLS FIRST, la."allocatedAt" DESC
             LIMIT 1
          ) late
         WHERE g.can_be_late AND g.tagged IS NULL AND late."deallocatedAt" < g.on_date
      ) placed ON placed."siteId" = ANY($1::uuid[])
  `,
  params: [siteIds],
});
