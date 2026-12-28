import { partyNameSql } from 'src/modules/common/financials/party-name.helper';

/**
 * TDS ledger: one row per TDS register entry, with its invoice, party, project, challan and
 * verification, plus totals over every matching entry and one page of rows.
 *
 * `{invoiceWhere}` is the party account's invoice conditions (`i`, `s`), `{entryWhere}` the period
 * (on the invoice date) and the invoice-number search, `{statusWhere}` the TDS status on the computed `status`,
 * `{orderBy}` a whitelisted sort, `{limit}` / `{offset}` bound parameters.
 *
 * Status: VERIFIED once seen in 26Q / 26AS, else DEPOSITED once a live challan holds it (vendor
 * only), else PENDING.
 */
export const tdsLedgerQuery = `
  WITH entries AS (
    SELECT
      e."id", e."invoiceId", e."createdAt",
      i."invoiceNumber", i."invoiceDate"::date AS "invoiceDate", i."tdsPercentage",
      s."id" AS "siteId", s."name" AS "siteName", s."city" AS "siteCity", s."state" AS "siteState",
      c."name" AS "companyName",
      COALESCE(${partyNameSql('ct')}, ${partyNameSql('v')}) AS "partyName",
      COALESCE(e."taxableAmount", 0)::numeric AS "taxableAmount",
      COALESCE(e."tdsAmount", 0)::numeric     AS "tdsAmount",
      p."paymentDate"::date AS "depositedOn", p."utrNumber" AS "challanUtr",
      e."isVerified", e."verifiedAt",
      CASE
        WHEN e."isVerified"    THEN 'VERIFIED'
        WHEN p."id" IS NOT NULL THEN 'DEPOSITED'
        ELSE 'PENDING'
      END AS "status"
    FROM tds_register_entries e
    INNER JOIN site_invoices i     ON i."id" = e."invoiceId"
    INNER JOIN sites s             ON s."id" = i."siteId"
    LEFT JOIN companies c          ON c."id" = s."companyId"
    LEFT JOIN contractors ct       ON ct."id" = i."contractorId"
    LEFT JOIN vendors v            ON v."id" = i."vendorId"
    LEFT JOIN tds_payments p       ON p."id" = e."tdsPaymentId" AND p."deletedAt" IS NULL
    WHERE e."deletedAt" IS NULL AND COALESCE(e."tdsAmount", 0) <> 0
      AND {invoiceWhere} AND {entryWhere}
  ),
  matched AS (
    SELECT * FROM entries WHERE {statusWhere}
  )
  SELECT
    (SELECT COUNT(*) FROM matched)::int AS "totalRecords",
    (SELECT json_build_object(
       'taxableAmount',   COALESCE(SUM("taxableAmount"), 0),
       'tdsAmount',       COALESCE(SUM("tdsAmount"), 0),
       'pendingAmount',   COALESCE(SUM("tdsAmount") FILTER (WHERE "status" = 'PENDING'), 0),
       'depositedAmount', COALESCE(SUM("tdsAmount") FILTER (WHERE "depositedOn" IS NOT NULL), 0),
       'verifiedAmount',  COALESCE(SUM("tdsAmount") FILTER (WHERE "isVerified"), 0)
     ) FROM matched) AS totals,
    (SELECT COALESCE(json_agg(r), '[]'::json) FROM (
       SELECT * FROM matched ORDER BY {orderBy} LIMIT {limit} OFFSET {offset}
     ) r) AS records`;
