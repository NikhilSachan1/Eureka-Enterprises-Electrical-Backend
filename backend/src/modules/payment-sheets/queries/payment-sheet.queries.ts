/**
 * Live-pending recompute helpers — mirror the pending-settlement logic so the sheet
 * can reconcile against current data (§8 of the spec).
 */

/** Expense pending for a single user = Σ(approved debit) − Σ(approved credit), active rows only. */
export const userExpensePendingQuery = (userId: string) => ({
  query: `
    SELECT (
      COALESCE(SUM(CASE WHEN e."transactionType" = 'debit' AND e."approvalStatus" = 'approved' THEN e."amount"::numeric ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN e."transactionType" = 'credit' AND e."approvalStatus" = 'approved' THEN e."amount"::numeric ELSE 0 END), 0)
    ) AS "pending"
    FROM "expenses" e
    WHERE e."isActive" = true AND e."userId" = $1
  `,
  params: [userId],
});

/** Fuel pending for a single user = Σ(approved debit) − Σ(approved credit), active rows only. */
export const userFuelPendingQuery = (userId: string) => ({
  query: `
    SELECT (
      COALESCE(SUM(CASE WHEN fe."transactionType" = 'debit' AND fe."approvalStatus" = 'approved' THEN fe."fuelAmount"::numeric ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN fe."transactionType" = 'credit' AND fe."approvalStatus" = 'approved' THEN fe."fuelAmount"::numeric ELSE 0 END), 0)
    ) AS "pending"
    FROM "fuel_expenses" fe
    WHERE fe."isActive" = true AND fe."userId" = $1
  `,
  params: [userId],
});

/**
 * Transferable amount of specific book payments that are still un-transferred and
 * approved. Used both to value a vendor allocation and to recompute its live pending.
 */
export const bookPaymentsTransferableQuery = (bookPaymentIds: string[]) => ({
  query: `
    SELECT
      bp."id" AS "bookPaymentId",
      (bp."paymentTotalAmount"::numeric - COALESCE(bp."paymentHoldAmount"::numeric, 0)) AS "transferable",
      bp."hasTransfer",
      bp."approvalStatus",
      bp."vendorId"
    FROM "book_payments" bp
    WHERE bp."id" = ANY($1) AND bp."deletedAt" IS NULL
  `,
  params: [bookPaymentIds],
});

/** Aggregate live pending (expense) for a batch of users, one row per user — for GET enrichment. */
export const usersExpensePendingQuery = (userIds: string[]) => ({
  query: `
    SELECT
      e."userId",
      (
        COALESCE(SUM(CASE WHEN e."transactionType" = 'debit' AND e."approvalStatus" = 'approved' THEN e."amount"::numeric ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN e."transactionType" = 'credit' AND e."approvalStatus" = 'approved' THEN e."amount"::numeric ELSE 0 END), 0)
      ) AS "pending"
    FROM "expenses" e
    WHERE e."isActive" = true AND e."userId" = ANY($1)
    GROUP BY e."userId"
  `,
  params: [userIds],
});

/** Aggregate live pending (fuel) for a batch of users, one row per user — for GET enrichment. */
export const usersFuelPendingQuery = (userIds: string[]) => ({
  query: `
    SELECT
      fe."userId",
      (
        COALESCE(SUM(CASE WHEN fe."transactionType" = 'debit' AND fe."approvalStatus" = 'approved' THEN fe."fuelAmount"::numeric ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN fe."transactionType" = 'credit' AND fe."approvalStatus" = 'approved' THEN fe."fuelAmount"::numeric ELSE 0 END), 0)
      ) AS "pending"
    FROM "fuel_expenses" fe
    WHERE fe."isActive" = true AND fe."userId" = ANY($1)
    GROUP BY fe."userId"
  `,
  params: [userIds],
});

/**
 * Per-book-payment invoice/site/company detail, for the vendor item settlement
 * breakdown in GET /payment-sheets/:id. One row per book payment id.
 *
 * invoiceNetPayable: isGstHold ? taxable − tds : taxable + gst − tds.
 * invoicePendingToBook = invoiceNetPayable − invoiceBookedTotal (still un-booked, overall).
 *
 * Serves both kinds of book payment. `sourceType` says which set of columns is populated: the
 * invoice ones for INVOICE, the advance + PO ones for ADVANCE. The other set comes back null.
 */
export const bookPaymentInvoiceDetailQuery = (bookPaymentIds: string[]) => {
  const invNetPayable = `(CASE WHEN inv."isGstHold" = true
      THEN COALESCE(inv."taxableAmount"::numeric, 0) - COALESCE(inv."tdsAmount"::numeric, 0)
      ELSE COALESCE(inv."taxableAmount"::numeric, 0) + COALESCE(inv."gstAmount"::numeric, 0) - COALESCE(inv."tdsAmount"::numeric, 0)
    END)`;
  return {
    query: `
      SELECT
        bp."id"                  AS "bookPaymentId",
        bp."sourceType"          AS "sourceType",
        inv."id"                 AS "invoiceId",
        inv."invoiceNumber",
        inv."invoiceDate",
        inv."bookedTotal"        AS "invoiceBookedTotal",
        ${invNetPayable}         AS "invoiceNetPayableAmount",
        (${invNetPayable} - COALESCE(inv."bookedTotal"::numeric, 0)) AS "invoicePendingToBook",
        ap."id"                  AS "advancePaymentId",
        ap."advanceNumber",
        ap."advanceDate",
        ap."amount"              AS "advanceAmount",
        ap."settledAmount"       AS "advanceSettledAmount",
        po."id"                  AS "poId",
        po."poNumber",
        c."id"                   AS "companyId",
        c."name"                 AS "companyName",
        s."id"                   AS "siteId",
        s."name"                 AS "siteName",
        s."city"                 AS "siteCity",
        s."state"                AS "siteState"
      FROM "book_payments" bp
      -- LEFT, not INNER: an advance-backed book payment has no invoiceId, and an inner join here
      -- dropped those rows from the sheet's enrichment entirely — the line showed with no detail.
      LEFT  JOIN "site_invoices"    inv ON inv."id" = bp."invoiceId"        AND inv."deletedAt" IS NULL
      LEFT  JOIN "advance_payments" ap  ON ap."id"  = bp."advancePaymentId" AND ap."deletedAt" IS NULL
      LEFT  JOIN "purchase_orders"  po  ON po."id"  = bp."poId"             AND po."deletedAt" IS NULL
      INNER JOIN "sites"            s   ON s."id"   = bp."siteId"           AND s."deletedAt" IS NULL
      INNER JOIN "companies"        c   ON c."id"   = s."companyId"         AND c."deletedAt" IS NULL
      WHERE bp."id" = ANY($1) AND bp."deletedAt" IS NULL
    `,
    params: [bookPaymentIds],
  };
};

/** A settlement already in the employee's ledger from this sheet (its text names the sheet). */
export const sheetSettlementEntryQuery = (
  table: 'expenses' | 'fuel_expenses',
  userId: string,
  sheetNumber: string,
) => ({
  query: `
    SELECT e."id"
    FROM "${table}" e
    WHERE e."userId" = $1 AND e."transactionType" = 'credit' AND e."approvalStatus" = 'approved'
      AND e."isActive" = true AND e."deletedAt" IS NULL
      AND e."description" ~ ('Payment Sheet ' || $2 || '([^0-9]|$)')
    LIMIT 1
  `,
  params: [userId, sheetNumber],
});

/** New payment details of a paid line, as written to its ledger entry. */
interface CorrectedPayment {
  utrNumber: string | null;
  paidDate: string;
  paidFromAccountId: string | null;
  updatedBy: string;
}

/** Expense / fuel credit entry of a paid line: UTR, date and paid-from account corrected. */
export const correctSettlementEntryQuery = (
  table: 'expenses' | 'fuel_expenses',
  entryId: string,
  p: CorrectedPayment,
) => {
  const dateColumn = table === 'expenses' ? 'expenseDate' : 'fillDate';
  return {
    query: `
      UPDATE "${table}"
      SET "transactionId" = $2, "${dateColumn}" = $3::date, "paidFromAccountId" = $4,
          "updatedBy" = $5, "updatedAt" = now()
      WHERE "id" = $1 AND "transactionType" = 'credit' AND "deletedAt" IS NULL
      RETURNING "id"
    `,
    params: [entryId, p.utrNumber, p.paidDate, p.paidFromAccountId, p.updatedBy],
  };
};

/** Wallet recharge of a paid line: reference, date and paid-from account corrected. */
export const correctWalletRechargeQuery = (itemId: string, p: CorrectedPayment) => ({
  query: `
    UPDATE "petro_card_wallet_recharges"
    SET "referenceNumber" = $2, "rechargeDate" = $3::date, "paidFromAccountId" = $4,
        "updatedBy" = $5, "updatedAt" = now()
    WHERE "paymentSheetItemId" = $1 AND "deletedAt" IS NULL
    RETURNING "id"
  `,
  params: [itemId, p.utrNumber, p.paidDate, p.paidFromAccountId, p.updatedBy],
});

/** "HDFC Current (A/c ••1234)" labels of company bank accounts, for the history note. */
export const companyAccountLabelsQuery = (accountIds: string[]) => ({
  query: `
    SELECT a."id", a."accountName", a."accountNumber", a."isActive"
    FROM "company_bank_accounts" a
    WHERE a."id" = ANY($1) AND a."deletedAt" IS NULL
  `,
  params: [accountIds],
});
