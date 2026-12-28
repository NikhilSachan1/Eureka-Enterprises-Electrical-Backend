import {
  ADVANCE_MONEY_MOVED_SQL,
  transferIsRefundSql,
  transferSettlesSql,
} from 'src/modules/common/financials/advance-closure.helper';
import { partyNameSql } from 'src/modules/common/financials/party-name.helper';

/**
 * Regular (non-GST) bank transfers that paid one invoice. SALE transfers carry the invoice id;
 * PURCHASE ones reach it through their booking — two indexed lookups (UNION ALL) rather than one
 * OR, so neither has to scan every transfer.
 */
const invoiceTransfersSql = (invoiceId: string) => `
      SELECT bt."transferDate", bt."transferAmount", bt."createdAt"
        FROM bank_transfers bt
       WHERE bt."invoiceId" = ${invoiceId}
         AND bt."paymentType" = 'REGULAR' AND bt."deletedAt" IS NULL
      UNION ALL
      SELECT bt."transferDate", bt."transferAmount", bt."createdAt"
        FROM book_payments bp
        JOIN bank_transfers bt ON bt."bookPaymentId" = bp."id"
       WHERE bp."invoiceId" = ${invoiceId} AND bp."deletedAt" IS NULL
         AND bt."paymentType" = 'REGULAR' AND bt."deletedAt" IS NULL`;

/**
 * Paid columns of `base` when no period is chosen: everything paid so far, from the invoice's
 * running total.
 */
export const invoiceLedgerPaidAllTime = `
      COALESCE(i."paidTotal", 0)::numeric AS "paidAmount",
      0::numeric                          AS "paidEarlier",
      NULL::text                          AS "outsidePeriodSide"`;

/**
 * Paid columns of `base` when a period (financial year / quarter / date range) is chosen, read
 * from the transfers themselves so each counts on its transfer date:
 *   paidAmount  = received / paid inside the period
 *   paidEarlier = received / paid outside the period, up to its end (before it, or in a gap
 *                 between two chosen quarters)
 * Transfers after the period end are left out, so the outstanding is as at the period end.
 *   outsidePeriodSide = null for a bill dated in the period; for one listed only for its payment
 *                       in the period: BEFORE (an earlier bill), AFTER (a later bill), BETWEEN
 *                       (in a gap between two chosen quarters) or UNDATED
 * `{transferInPeriod}` / `{transferUpToEnd}` are conditions on `t."transferDate"`,
 * `{invoiceInPeriod}` / `{invoiceBeforePeriod}` / `{invoiceAfterPeriod}` on `i."invoiceDate"`.
 */
export const invoiceLedgerPaidInPeriod = `
      pp."paidInPeriod"                     AS "paidAmount",
      pp."paidToEnd" - pp."paidInPeriod"    AS "paidEarlier",
      CASE
        WHEN COALESCE({invoiceInPeriod}, false) THEN NULL
        WHEN i."invoiceDate" IS NULL            THEN 'UNDATED'
        WHEN {invoiceBeforePeriod}              THEN 'BEFORE'
        WHEN {invoiceAfterPeriod}               THEN 'AFTER'
        ELSE 'BETWEEN'
      END                                   AS "outsidePeriodSide"`;

export const invoiceLedgerPeriodPaidJoin = `
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(t."transferAmount") FILTER (WHERE {transferInPeriod}), 0)::numeric AS "paidInPeriod",
        COALESCE(SUM(t."transferAmount") FILTER (WHERE {transferUpToEnd}), 0)::numeric  AS "paidToEnd"
      FROM (${invoiceTransfersSql('i."id"')}) t
    ) pp ON true`;

/**
 * Invoice ledger SQL. `{where}` is filled with the invoice-level conditions and `{ledgerWhere}`
 * with the conditions on computed columns (quarter, payment status); `{paidColumns}` /
 * `{paidJoin}` with the all-time or the period paid columns above. All are built from
 * whitelisted fragments and bound parameters only.
 *
 * With a period, a row is an invoice dated in it, or an invoice from another period that was
 * paid / received in it (`isOutsidePeriod`) — so the period's payments are all in the ledger.
 *
 * Amount rules match `buildInvoicePaymentSummary`, so the ledger agrees with the invoice screens:
 *   net payable = taxable − TDS + GST (GST left out when it is held)
 *   outstanding = net payable − advances adjusted − paid earlier − paid, never below zero
 * GST is split by the PO's tax type: CGST_SGST halves it, IGST keeps it whole.
 */
export const invoiceLedgerCte = `
  WITH base AS (
    SELECT
      i."id",
      i."invoiceNumber",
      i."invoiceDate",
      i."isGstHold",
      i."createdAt",
      COALESCE(i."taxableAmount", 0)::numeric        AS "taxableAmount",
      COALESCE(i."gstAmount", 0)::numeric            AS "gstAmount",
      i."gstPercentage",
      COALESCE(i."tdsAmount", 0)::numeric            AS "tdsAmount",
      i."tdsPercentage",
      COALESCE(i."taxableAmount", 0)::numeric
        + COALESCE(i."gstAmount", 0)::numeric        AS "grossAmount",
      COALESCE(i."advanceSettledAmount", 0)::numeric AS "advanceAdjusted",
      {paidColumns},
      COALESCE(i."paidTotal", 0)::numeric            AS "paidToDate",
      COALESCE(po."gstType", 'CGST_SGST')            AS "gstType",
      po."poNumber",
      s."name"  AS "siteName",
      s."city"  AS "siteCity",
      s."state" AS "siteState",
      c."name"  AS "companyName",
      COALESCE(${partyNameSql('ct')}, ${partyNameSql('v')}) AS "partyName",
      CASE WHEN i."invoiceDate" IS NULL THEN NULL ELSE
        (EXTRACT(YEAR FROM i."invoiceDate")::int
          - CASE WHEN EXTRACT(MONTH FROM i."invoiceDate") < 4 THEN 1 ELSE 0 END)
      END AS "fyStartYear",
      CASE WHEN i."invoiceDate" IS NULL THEN NULL ELSE
        'Q' || (((EXTRACT(MONTH FROM i."invoiceDate")::int + 8) % 12) / 3 + 1)
      END AS "quarter"
    FROM site_invoices i
    INNER JOIN sites s           ON s."id" = i."siteId"
    LEFT JOIN companies c        ON c."id" = s."companyId"
    LEFT JOIN purchase_orders po ON po."id" = i."poId"
    LEFT JOIN contractors ct     ON ct."id" = i."contractorId"
    LEFT JOIN vendors v          ON v."id" = i."vendorId"
    {paidJoin}
    WHERE {where}
  ),
  amounts AS (
    SELECT
      b.*,
      ROUND(b."taxableAmount" - b."tdsAmount"
        + CASE WHEN b."isGstHold" AND b."gstAmount" > 0 THEN 0 ELSE b."gstAmount" END, 2) AS "netPayable"
    FROM base b
  ),
  settled AS (
    SELECT
      a.*,
      GREATEST(
        ROUND(a."netPayable" - a."advanceAdjusted" - a."paidEarlier" - a."paidAmount", 2), 0
      ) AS "outstandingAmount"
    FROM amounts a
  ),
  ledger AS (
    SELECT
      st.*,
      st."outsidePeriodSide" IS NOT NULL AS "isOutsidePeriod",
      -- Status as at the period end, like the outstanding beside it: a bill raised in FY 25-26
      -- and cleared in FY 26-27 is PARTIAL in 25-26 and PAID in 26-27. Without a period it is
      -- where the bill stands today.
      CASE
        WHEN st."outstandingAmount" = 0 THEN 'PAID'
        WHEN st."paidAmount" + st."paidEarlier" + st."advanceAdjusted" > 0 THEN 'PARTIAL'
        ELSE 'UNPAID'
      END AS "paymentStatus",
      -- Where the bill stands today, whatever the period (tells "partly paid then, cleared later").
      CASE
        WHEN ROUND(st."netPayable" - st."advanceAdjusted" - st."paidToDate", 2) <= 0 THEN 'PAID'
        WHEN st."paidToDate" + st."advanceAdjusted" > 0 THEN 'PARTIAL'
        ELSE 'UNPAID'
      END AS "paymentStatusToday",
      CASE WHEN st."gstType" = 'IGST' THEN 0 ELSE ROUND(st."gstAmount" / 2, 2) END AS "cgstAmount",
      CASE WHEN st."gstType" = 'IGST' THEN 0 ELSE st."gstAmount" - ROUND(st."gstAmount" / 2, 2) END AS "sgstAmount",
      CASE WHEN st."gstType" = 'IGST' THEN st."gstAmount" ELSE 0 END AS "igstAmount"
    FROM settled st
  ),
  filtered AS (
    SELECT * FROM ledger WHERE {ledgerWhere}
  )
`;

/**
 * One page of ledger rows with the regular (non-GST) bank transfers that paid each invoice —
 * with a period, only the ones inside it (`{paymentPeriod}`, a condition on `t."transferDate"`).
 */
export const invoiceLedgerPageQuery = `
  ${invoiceLedgerCte}
  SELECT
    f."id", f."invoiceNumber",
    TO_CHAR(f."invoiceDate", 'YYYY-MM-DD') AS "invoiceDate",
    CASE WHEN f."fyStartYear" IS NULL THEN NULL
      ELSE f."fyStartYear"::text || '-' || LPAD(((f."fyStartYear" + 1) % 100)::text, 2, '0')
    END AS "financialYear",
    f."quarter", f."isGstHold", f."gstPercentage", f."tdsPercentage",
    f."taxableAmount", f."cgstAmount", f."sgstAmount", f."igstAmount", f."gstAmount",
    f."grossAmount", f."tdsAmount", f."advanceAdjusted", f."paidAmount", f."paidEarlier",
    f."outstandingAmount", f."paymentStatus", f."paymentStatusToday",
    f."isOutsidePeriod", f."outsidePeriodSide",
    f."poNumber", f."siteName", f."siteCity", f."siteState", f."companyName", f."partyName",
    pay."payments"
  FROM filtered f
  LEFT JOIN LATERAL (
    SELECT COALESCE(
      json_agg(
        json_build_object('date', TO_CHAR(t."transferDate", 'YYYY-MM-DD'), 'amount', t."transferAmount")
        ORDER BY t."transferDate", t."createdAt"
      ),
      '[]'::json
    ) AS "payments"
    FROM (${invoiceTransfersSql('f."id"')}) t
    WHERE {paymentPeriod}
  ) pay ON true
  ORDER BY {orderBy}
  LIMIT {limit} OFFSET {offset}
`;

/**
 * Everything above the table, in one statement so the filtered ledger is built once:
 * totals over every matching row, billed vs outstanding for the latest 12 invoice months
 * (oldest first), the five contractors / vendors with the most outstanding, invoice count per
 * payment status, and outstanding aged by invoice date (0–30 / 31–60 / 61–90 / 90+ days).
 */
export const invoiceLedgerSummaryQuery = `
  ${invoiceLedgerCte}
  SELECT
    (
      SELECT row_to_json(t) FROM (
        SELECT
          COUNT(*)::int                          AS "totalRecords",
          COALESCE(SUM("taxableAmount"), 0)     AS "taxableAmount",
          COALESCE(SUM("cgstAmount"), 0)        AS "cgstAmount",
          COALESCE(SUM("sgstAmount"), 0)        AS "sgstAmount",
          COALESCE(SUM("igstAmount"), 0)        AS "igstAmount",
          COALESCE(SUM("gstAmount"), 0)         AS "gstAmount",
          COALESCE(SUM("grossAmount"), 0)       AS "grossAmount",
          COALESCE(SUM("tdsAmount"), 0)         AS "tdsAmount",
          COALESCE(SUM("netPayable"), 0)        AS "netPayable",
          COALESCE(SUM("advanceAdjusted"), 0)   AS "advanceAdjusted",
          COALESCE(SUM("paidEarlier"), 0)       AS "paidEarlier",
          COALESCE(SUM("paidAmount"), 0)        AS "paidAmount",
          COALESCE(SUM("outstandingAmount"), 0) AS "outstandingAmount"
        FROM filtered
      ) t
    ) AS "totals",
    (
      SELECT COALESCE(json_agg(m ORDER BY m."month"), '[]'::json) FROM (
        SELECT
          TO_CHAR(date_trunc('month', "invoiceDate"), 'YYYY-MM') AS "month",
          COALESCE(SUM("grossAmount"), 0)                       AS "billed",
          COALESCE(SUM("outstandingAmount"), 0)                 AS "outstanding"
        FROM filtered
        -- Only invoices billed in the period; one here just for its payment adds no billing.
        WHERE "invoiceDate" IS NOT NULL AND NOT "isOutsidePeriod"
        GROUP BY 1
        ORDER BY 1 DESC
        LIMIT 12
      ) m
    ) AS "byMonth",
    (
      SELECT COALESCE(json_agg(p ORDER BY p."outstanding" DESC), '[]'::json) FROM (
        SELECT
          COALESCE("partyName", '—')            AS "partyName",
          COUNT(*)::int                         AS "count",
          COALESCE(SUM("outstandingAmount"), 0) AS "outstanding"
        FROM filtered
        GROUP BY 1
        HAVING SUM("outstandingAmount") > 0
        ORDER BY SUM("outstandingAmount") DESC
        LIMIT 5
      ) p
    ) AS "topParties",
    (
      SELECT COALESCE(json_agg(s), '[]'::json) FROM (
        SELECT
          "paymentStatus"                       AS "status",
          COUNT(*)::int                         AS "count",
          COALESCE(SUM("grossAmount"), 0)       AS "gross",
          COALESCE(SUM("outstandingAmount"), 0) AS "outstanding"
        FROM filtered
        GROUP BY 1
      ) s
    ) AS "statusMix",
    (
      SELECT COALESCE(json_agg(a ORDER BY a."bucket"), '[]'::json) FROM (
        SELECT
          CASE
            WHEN "invoiceDate" IS NULL               THEN 'UNDATED'
            WHEN CURRENT_DATE - "invoiceDate" <= 30 THEN 'D0_30'
            WHEN CURRENT_DATE - "invoiceDate" <= 60 THEN 'D31_60'
            WHEN CURRENT_DATE - "invoiceDate" <= 90 THEN 'D61_90'
            ELSE 'D90_PLUS'
          END                                   AS "bucket",
          COUNT(*)::int                         AS "count",
          SUM("outstandingAmount")              AS "outstanding"
        FROM filtered
        WHERE "outstandingAmount" > 0
        GROUP BY 1
      ) a
    ) AS "ageing",
    (
      SELECT MAX(CURRENT_DATE - "invoiceDate")
        FROM filtered
       WHERE "outstandingAmount" > 0
    ) AS "oldestOutstandingDays"
`;

/**
 * When an invoice's TDS lands in the party account: the date it was released (the TDS challan's
 * deposit date — what the books post the TDS journal on), or the invoice date while it is not yet
 * released. Contractor (SALE) TDS has no challan, so it stays on the invoice date. Expects the
 * invoice as `i`; gives `tr."tdsDate"` and `tr.challan` (the challan's UTR, null until released).
 */
const tdsReleaseJoin = `
      LEFT JOIN LATERAL (
        SELECT MAX(p."paymentDate")::date AS "tdsDate", MAX(p."utrNumber") AS challan
          FROM tds_register_entries r
          JOIN tds_payments p ON p."id" = r."tdsPaymentId" AND p."deletedAt" IS NULL
         WHERE r."invoiceId" = i."id" AND r."deletedAt" IS NULL
      ) tr ON true`;

/**
 * Opening / billed / paid / closing of the party's account, the way Tally keeps it — never
 * narrowed by payment status or search, only by side, party, company, project and period.
 *   + an invoice, on its invoice date, at its gross value: basic + GST (held or not — held GST is
 *     still owed)
 *   − the TDS on that invoice, on the date it was released (challan), or on the invoice date
 *     until then: deducted and deposited on the party's behalf, so it settles the account just
 *     like a payment
 *   − every approved bank transfer, on its transfer date: invoice payments, advances, GST releases
 * An advance therefore counts the day it was paid; settling it against an invoice later moves no
 * money and is not counted again. `$start` / `$end` may be null (from the beginning / up to now).
 * Positive = still owed: payable to the vendor (PURCHASE) or receivable from the contractor (SALE).
 */
export const invoiceLedgerBalanceQuery = `
  WITH inv AS (
    SELECT i."invoiceDate"::date AS d,
           COALESCE(tr."tdsDate", i."invoiceDate"::date) AS tdsd,
           COALESCE(i."taxableAmount", 0)::numeric AS basic,
           COALESCE(i."gstAmount", 0)::numeric     AS gst,
           COALESCE(i."tdsAmount", 0)::numeric     AS tds
      FROM site_invoices i
      INNER JOIN sites s ON s."id" = i."siteId"
      ${tdsReleaseJoin}
     WHERE i."invoiceDate" IS NOT NULL AND {invoiceWhere}
  ),
  pay AS (
    SELECT bt."transferDate"::date AS d, bt."transferAmount"::numeric AS amt
      FROM bank_transfers bt
      INNER JOIN sites s ON s."id" = bt."siteId"
     WHERE {transferWhere} AND ${transferSettlesSql('bt')}
  ),
  -- Advance money closed without an invoice: refunds (bank transfers the other way — back from
  -- the vendor, or back to the contractor) and approved losses / retained amounts. They close money
  -- that moved ahead of the bills, so they add back to the account on their date (a refund like a
  -- receipt, a loss / retained amount a journal).
  recv AS (
    SELECT bt."transferDate"::date AS d, bt."transferAmount"::numeric AS amt
      FROM bank_transfers bt
      INNER JOIN sites s ON s."id" = bt."siteId"
     WHERE {transferWhere} AND ${transferIsRefundSql('bt')}
    UNION ALL
    SELECT l."lossDate"::date AS d, l."amount"::numeric AS amt
      FROM advance_losses l
      INNER JOIN advance_payments a ON a."id" = l."advancePaymentId"
      INNER JOIN sites s ON s."id" = l."siteId"
     WHERE l."deletedAt" IS NULL AND l."approvalStatus" = 'APPROVED' AND {advanceWhere}
  ),
  before AS (
    SELECT
      (SELECT COALESCE(SUM(basic + gst), 0) FROM inv WHERE {start} IS NOT NULL AND d < {start})
        - (SELECT COALESCE(SUM(tds), 0) FROM inv WHERE {start} IS NOT NULL AND tdsd < {start})
        - (SELECT COALESCE(SUM(amt), 0) FROM pay WHERE {start} IS NOT NULL AND d < {start})
        + (SELECT COALESCE(SUM(amt), 0) FROM recv WHERE {start} IS NOT NULL AND d < {start}) AS opening
  ),
  inv_period AS (
    SELECT
      COALESCE(SUM(basic), 0) AS "billedBasic",
      COALESCE(SUM(gst), 0)   AS "billedGst",
      (SELECT COALESCE(SUM(tds), 0) FROM inv
        WHERE ({start} IS NULL OR tdsd >= {start}) AND ({end} IS NULL OR tdsd <= {end})) AS "paidTds"
    FROM inv
    WHERE ({start} IS NULL OR d >= {start}) AND ({end} IS NULL OR d <= {end})
  ),
  pay_period AS (
    SELECT COALESCE(SUM(amt), 0) AS "paidTransfers"
    FROM pay
    WHERE ({start} IS NULL OR d >= {start}) AND ({end} IS NULL OR d <= {end})
  ),
  recv_period AS (
    SELECT COALESCE(SUM(amt), 0) AS recovered
    FROM recv
    WHERE ({start} IS NULL OR d >= {start}) AND ({end} IS NULL OR d <= {end})
  ),
  -- Advances paid (vendor) / received (contractor) by the period end and not yet adjusted against
  -- any invoice. They are in the closing balance but on no invoice row, so they are what bridges
  -- invoice-wise outstanding and the account closing.
  adv AS (
    SELECT COALESCE(SUM(GREATEST(p.paid - COALESCE(a."settledAmount", 0), 0)), 0) AS "advanceUnadjusted"
      FROM advance_payments a
      INNER JOIN sites s ON s."id" = a."siteId"
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(m."transferAmount"), 0)::numeric AS paid
          FROM (${ADVANCE_MONEY_MOVED_SQL}) m
         WHERE m."advancePaymentId" = a."id" AND m."approvalStatus" = 'APPROVED'
           AND ({end} IS NULL OR m."transferDate"::date <= {end})
      ) p
     WHERE {advanceWhere}
  )
  SELECT
    adv."advanceUnadjusted",
    b.opening,
    ip."billedBasic", ip."billedGst",
    ip."billedBasic" + ip."billedGst"   AS billed,
    pp."paidTransfers", ip."paidTds", rp.recovered,
    pp."paidTransfers" + ip."paidTds" - rp.recovered AS paid,
    b.opening + ip."billedBasic" + ip."billedGst" - pp."paidTransfers" - ip."paidTds" + rp.recovered AS closing
  FROM before b, inv_period ip, pay_period pp, recv_period rp, adv
`;

/**
 * Account statement, the way Marg / Tally print a party ledger: every voucher in date order with
 * a running balance. Same scope and amounts as the balance query above, so its opening and
 * closing are the account balance:
 *   BILL    + gross value (basic + GST, held or not), on the invoice date
 *   TDS     − TDS, one journal per party and date: on the date it was released (challan), or on
 *             the invoice date until then
 *   PAYMENT − approved bank transfers (invoice payments and advances), one voucher per party,
 *             date and UTR, so a bulk payment split across bills reads as one line with the bills
 *             it paid in its narration
 *   GST     − approved GST transfers (held GST released / received), grouped the same way
 * Within a day: bills, then TDS, then payments. `{invoiceWhere}` / `{transferWhere}` are the
 * balance query's; `{start}` / `{end}` may be null. Balance positive = still owed.
 * The running balance is always worked out oldest first; `{dir}` (ASC / DESC) only orders the
 * page, so newest-first still shows each line's true balance.
 */
export const invoiceLedgerStatementQuery = `
  WITH bills AS (
    SELECT i."invoiceDate"::date AS d, 0 AS ord, i."createdAt" AS ts, i."id"::text AS uid,
           'BILL' AS kind, i."invoiceNumber" AS ref, COALESCE(${partyNameSql('ct')}, ${partyNameSql(
  'v',
)}) AS party,
           COALESCE(i."taxableAmount", 0)::numeric + COALESCE(i."gstAmount", 0)::numeric AS "amountIn",
           0::numeric AS "amountOut",
           COALESCE(i."tdsAmount", 0)::numeric AS tds,
           COALESCE(tr."tdsDate", i."invoiceDate"::date) AS tdsd, tr.challan,
           json_build_object(
             'basic', COALESCE(i."taxableAmount", 0), 'gst', COALESCE(i."gstAmount", 0),
             'gstPercentage', i."gstPercentage", 'gstType', COALESCE(po."gstType", 'CGST_SGST'),
             'isGstHold', i."isGstHold", 'tdsPercentage', i."tdsPercentage",
             'poNumber', po."poNumber", 'siteName', s."name", 'siteCity', s."city",
             'siteState', s."state", 'companyName', c."name"
           ) AS info
      FROM site_invoices i
      INNER JOIN sites s           ON s."id" = i."siteId"
      LEFT JOIN companies c        ON c."id" = s."companyId"
      LEFT JOIN purchase_orders po ON po."id" = i."poId"
      LEFT JOIN contractors ct     ON ct."id" = i."contractorId"
      LEFT JOIN vendors v          ON v."id" = i."vendorId"
      ${tdsReleaseJoin}
     WHERE i."invoiceDate" IS NOT NULL AND {invoiceWhere}
  ),
  -- One TDS journal per party and date, as the books post it: every bill whose TDS was released
  -- that day (or, until released, whose invoice is of that day), each with its TDS and PO.
  tds AS (
    SELECT tdsd AS d, 1 AS ord, MIN(ts) AS ts, MIN(uid) AS uid, 'TDS' AS kind,
           COALESCE(MAX(challan), CASE WHEN COUNT(*) = 1 THEN MIN(ref) END) AS ref, party,
           0::numeric AS "amountIn", SUM(tds) AS "amountOut",
           json_build_object(
             'released', bool_and(challan IS NOT NULL),
             'against', json_agg(json_build_object(
               'ref', ref, 'amount', tds, 'po', info->>'poNumber',
               'basic', info->'basic', 'tdsPercentage', info->'tdsPercentage'
             ) ORDER BY ts),
             'sites', jsonb_agg(DISTINCT jsonb_build_object(
               'siteName', info->>'siteName', 'siteCity', info->>'siteCity',
               'siteState', info->>'siteState', 'companyName', info->>'companyName'
             ))
           ) AS info
      FROM bills WHERE tds > 0
     GROUP BY tdsd, party
  ),
  transfers AS (
    SELECT bt."transferDate"::date AS d, bt."createdAt" AS ts, bt."id"::text AS uid,
           CASE WHEN bt."paymentType" = 'GST' THEN 'GST' ELSE 'PAYMENT' END AS kind,
           bt."utrNumber" AS utr, bt."vendorId", bt."contractorId",
           COALESCE(${partyNameSql('ct')}, ${partyNameSql(
  'v',
)}) AS party, bt."transferAmount"::numeric AS amount,
           COALESCE(i1."invoiceNumber", i2."invoiceNumber",
                    CASE WHEN COALESCE(ap."advanceNumber", dap."advanceNumber") IS NOT NULL
                         THEN 'Advance ' || COALESCE(ap."advanceNumber", dap."advanceNumber") END) AS against,
           cba."bankName" AS bank, cba."accountNumber" AS account, tpo."poNumber" AS "poNumber",
           jsonb_build_object(
             'siteName', s."name", 'siteCity', s."city", 'siteState', s."state", 'companyName', c."name"
           ) AS site
      FROM bank_transfers bt
      INNER JOIN sites s                    ON s."id" = bt."siteId"
      LEFT JOIN companies c                 ON c."id" = s."companyId"
      LEFT JOIN site_invoices i1            ON i1."id" = bt."invoiceId"
      LEFT JOIN book_payments bp            ON bp."id" = bt."bookPaymentId"
      LEFT JOIN site_invoices i2            ON i2."id" = bp."invoiceId"
      LEFT JOIN advance_payments ap         ON ap."id" = bp."advancePaymentId"
      -- A contractor advance receipt names its advance directly (no booking).
      LEFT JOIN advance_payments dap        ON dap."id" = bt."advancePaymentId"
      LEFT JOIN company_bank_accounts cba   ON cba."id" = bt."paidFromAccountId"
      LEFT JOIN purchase_orders tpo         ON tpo."id" = bt."poId"
      LEFT JOIN contractors ct              ON ct."id" = bt."contractorId"
      LEFT JOIN vendors v                   ON v."id" = bt."vendorId"
     WHERE {transferWhere} AND ${transferSettlesSql('bt')}
  ),
  payments AS (
    SELECT d, 2 AS ord, MIN(ts) AS ts, MIN(uid) AS uid, kind, utr AS ref, party,
           0::numeric AS "amountIn", SUM(amount) AS "amountOut",
           json_build_object(
             'bank', MAX(bank), 'account', MAX(account),
             'against', json_agg(json_build_object('ref', against, 'amount', amount, 'po', "poNumber") ORDER BY ts),
             -- One bank transfer can pay bills of several projects.
             'sites', jsonb_agg(DISTINCT site),
             'poNumbers', COALESCE(
               jsonb_agg(DISTINCT "poNumber") FILTER (WHERE "poNumber" IS NOT NULL), '[]'::jsonb
             )
           ) AS info
      FROM transfers
     GROUP BY d, kind, utr, "vendorId", "contractorId", party
  ),
  -- Advance money closed without an invoice, one line each: refunds (bank transfers the other
  -- way) and approved losses / retained amounts. They add back what the advance had taken off.
  recoveries AS (
    SELECT bt."transferDate"::date AS d, 3 AS ord, bt."createdAt" AS ts, bt."id"::text AS uid,
           'REFUND' AS kind, bt."utrNumber" AS ref,
           COALESCE(${partyNameSql('ct')}, ${partyNameSql('v')}) AS party,
           bt."transferAmount"::numeric AS "amountIn", 0::numeric AS "amountOut",
           json_build_object(
             'bank', cba."bankName", 'account', cba."accountNumber",
             'against', json_build_array(json_build_object(
               'ref', 'Advance ' || a."advanceNumber", 'amount', bt."transferAmount", 'po', po."poNumber"
             )),
             'poNumber', po."poNumber",
             'siteName', s."name", 'siteCity', s."city", 'siteState', s."state", 'companyName', c."name"
           ) AS info
      FROM bank_transfers bt
      INNER JOIN sites s                   ON s."id" = bt."siteId"
      LEFT JOIN advance_payments a         ON a."id" = bt."advancePaymentId"
      LEFT JOIN companies c                ON c."id" = s."companyId"
      LEFT JOIN purchase_orders po         ON po."id" = bt."poId"
      LEFT JOIN vendors v                  ON v."id" = bt."vendorId"
      LEFT JOIN contractors ct             ON ct."id" = bt."contractorId"
      LEFT JOIN company_bank_accounts cba  ON cba."id" = bt."paidFromAccountId"
     WHERE {transferWhere} AND ${transferIsRefundSql('bt')}
    UNION ALL
    SELECT l."lossDate"::date AS d, 3 AS ord, l."createdAt" AS ts, l."id"::text AS uid,
           'LOSS' AS kind, a."advanceNumber" AS ref,
           COALESCE(${partyNameSql('ct')}, ${partyNameSql('v')}) AS party,
           l."amount"::numeric AS "amountIn", 0::numeric AS "amountOut",
           json_build_object(
             'bank', NULL, 'account', NULL,
             'against', json_build_array(json_build_object(
               'ref', 'Advance ' || a."advanceNumber", 'amount', l."amount", 'po', po."poNumber"
             )),
             'poNumber', po."poNumber",
             'siteName', s."name", 'siteCity', s."city", 'siteState', s."state", 'companyName', c."name"
           ) AS info
      FROM advance_losses l
      INNER JOIN advance_payments a        ON a."id" = l."advancePaymentId"
      INNER JOIN sites s                   ON s."id" = l."siteId"
      LEFT JOIN companies c                ON c."id" = s."companyId"
      LEFT JOIN purchase_orders po         ON po."id" = l."poId"
      LEFT JOIN vendors v                  ON v."id" = l."vendorId"
      LEFT JOIN contractors ct             ON ct."id" = l."contractorId"
     WHERE l."deletedAt" IS NULL AND l."approvalStatus" = 'APPROVED' AND {advanceWhere}
  ),
  entries AS (
    SELECT d, ord, ts, uid, kind, ref, party, "amountIn", "amountOut", info FROM bills
    UNION ALL SELECT d, ord, ts, uid, kind, ref, party, "amountIn", "amountOut", info FROM tds
    UNION ALL SELECT d, ord, ts, uid, kind, ref, party, "amountIn", "amountOut", info FROM payments
    UNION ALL SELECT d, ord, ts, uid, kind, ref, party, "amountIn", "amountOut", info FROM recoveries
  ),
  opening AS (
    SELECT COALESCE(SUM("amountIn" - "amountOut"), 0) AS opening
      FROM entries WHERE {start} IS NOT NULL AND d < {start}
  ),
  period AS (
    SELECT * FROM entries
     WHERE ({start} IS NULL OR d >= {start}) AND ({end} IS NULL OR d <= {end})
  ),
  running AS (
    SELECT p.*,
           o.opening + SUM(p."amountIn" - p."amountOut")
             OVER (ORDER BY p.d, p.ord, p.ts, p.uid ROWS UNBOUNDED PRECEDING) AS balance
      FROM period p CROSS JOIN opening o
  )
  SELECT
    (SELECT opening FROM opening) AS opening,
    (SELECT COUNT(*)::int FROM period) AS "totalRecords",
    (SELECT COALESCE(SUM("amountIn"), 0) FROM period) AS "totalIn",
    (SELECT COALESCE(SUM("amountOut"), 0) FROM period) AS "totalOut",
    (SELECT COALESCE(json_agg(r ORDER BY r.d {dir}, r.ord {dir}, r.ts {dir}, r.uid {dir}), '[]'::json) FROM (
       SELECT TO_CHAR(d, 'YYYY-MM-DD') AS date, d, ord, ts, uid, kind, ref, party,
              "amountIn", "amountOut", balance, info
         FROM running
        ORDER BY d {dir}, ord {dir}, ts {dir}, uid {dir}
        LIMIT {limit} OFFSET {offset}
     ) r) AS records
`;
