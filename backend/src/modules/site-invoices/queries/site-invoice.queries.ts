/**
 * Site-invoice-related SQL queries
 */
import { TDS_BANK_ACCOUNT_ID } from 'src/modules/company-bank-accounts/constants/company-bank-account.constants';

/**
 * Another live invoice that already uses this invoice number, compared trimmed and case-blind.
 *
 * SALE numbers are our own series (EE/26-27/001…), so they are unique across every client.
 * PURCHASE numbers come from each vendor's own series, so they only clash for the same party.
 * $1 number, $2 partyType, $3 contractorId, $4 vendorId, $5 invoice to leave out (null on create).
 */
export const findDuplicateInvoiceNumberQuery = `
  SELECT i."invoiceNumber"
    FROM site_invoices i
   WHERE i."deletedAt" IS NULL
     AND UPPER(TRIM(i."invoiceNumber")) = UPPER(TRIM($1::text))
     AND i."partyType" = $2::text
     AND ($2::text = 'SALE'
          OR (i."contractorId" IS NOT DISTINCT FROM $3::uuid
              AND i."vendorId" IS NOT DISTINCT FROM $4::uuid))
     AND ($5::uuid IS NULL OR i.id <> $5::uuid)
   LIMIT 1
`;

/**
 * Insert a GST register entry for an approved invoice.
 *
 * Always created pending (isVerified=false): the GST portal has to be checked whether or not the
 * GST was held. `isGstHold` ($11) is snapshotted so the register knows whether the amount is to be
 * settled through it (held) or already moved with the invoice payment (not held).
 *
 * ON CONFLICT DO NOTHING — a verified or settled entry survives the pre-insert delete and keeps
 * its locked-in amounts.
 */
export const insertGstRegisterEntryQuery = `
  INSERT INTO gst_register_entries
    (id, "invoiceId", "siteId", "partyType", "contractorId", "vendorId",
     "invoiceMonth", "financialYear", "gstType", "taxableAmount", "gstAmount",
     "isGstHold", "isVerified", "createdAt", "updatedAt")
  VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, false, NOW(), NOW())
  ON CONFLICT DO NOTHING
`;

/**
 * Delete an unverified, unpaid GST register entry for an invoice.
 * Called before every re-insert so that edits to taxable/gst amounts,
 * invoice date (FY shift), or party are picked up on re-approval.
 * Safe: does nothing if the entry is verified or payment-released.
 */
export const deleteGstRegisterEntryForInvoiceQuery = `
  DELETE FROM gst_register_entries
  WHERE "invoiceId" = $1
    AND "isVerified" = false
    AND "gstPaymentId" IS NULL
    AND "gstBookPaymentId" IS NULL
    AND "gstBankTransferId" IS NULL
`;

/**
 * Upsert a TDS register entry from a book payment (PURCHASE side).
 * ON CONFLICT: updates amounts when not yet verified or paid.
 */
export const insertTdsRegisterEntryFromBookPaymentQuery = `
  INSERT INTO tds_register_entries
    (id, "invoiceId", "bookPaymentId", "siteId", "partyType", "contractorId", "vendorId",
     "invoiceMonth", "financialYear", "taxableAmount", "tdsAmount",
     "isVerified", "createdAt", "updatedAt")
  VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false, NOW(), NOW())
  ON CONFLICT DO NOTHING
`;

/**
 * Delete an unverified, unpaid TDS register entry for a book payment.
 * Called before re-insert on edit, and on delete of the book payment.
 */
export const deleteTdsRegisterEntryForBookPaymentQuery = `
  DELETE FROM tds_register_entries
  WHERE "bookPaymentId" = $1
    AND "isVerified" = false
    AND "tdsPaymentId" IS NULL
`;

/**
 * Upsert a TDS register entry from a SALE-side bank transfer.
 * ON CONFLICT: updates amounts when not yet verified or paid.
 */
export const insertTdsRegisterEntryFromBankTransferQuery = `
  INSERT INTO tds_register_entries
    (id, "invoiceId", "bankTransferId", "siteId", "partyType", "contractorId", "vendorId",
     "invoiceMonth", "financialYear", "taxableAmount", "tdsAmount",
     "isVerified", "createdAt", "updatedAt")
  VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false, NOW(), NOW())
  ON CONFLICT DO NOTHING
`;

/**
 * Delete an unverified, unpaid TDS register entry for a bank transfer.
 * Called before re-insert on edit, and on delete of the bank transfer.
 */
export const deleteTdsRegisterEntryForBankTransferQuery = `
  DELETE FROM tds_register_entries
  WHERE "bankTransferId" = $1
    AND "isVerified" = false
    AND "tdsPaymentId" IS NULL
`;

/**
 * Insert a TDS register entry when an invoice is approved (both SALE and PURCHASE).
 * bookPaymentId and bankTransferId are NULL — TDS is now at invoice level.
 * $1=invoiceId, $2=siteId, $3=partyType, $4=contractorId, $5=vendorId,
 * $6=invoiceMonth, $7=financialYear, $8=taxableAmount, $9=tdsAmount
 * The entry always runs through the system TDS Bank Account.
 */
export const insertTdsRegisterEntryFromInvoiceQuery = `
  INSERT INTO tds_register_entries
    (id, "invoiceId", "siteId", "partyType", "contractorId", "vendorId",
     "invoiceMonth", "financialYear", "taxableAmount", "tdsAmount",
     "isVerified", "tdsAccountId", "createdAt", "updatedAt")
  VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, false,
          '${TDS_BANK_ACCOUNT_ID}', NOW(), NOW())
  ON CONFLICT DO NOTHING
`;

/**
 * Delete an unverified, unpaid invoice-level TDS register entry.
 * Targets only entries where bookPaymentId IS NULL and bankTransferId IS NULL
 * (i.e., entries created from invoice approval, not from book payments or transfers).
 * Called on invoice grantUnlock to allow re-projection on re-approval.
 */
export const deleteTdsRegisterEntryForInvoiceQuery = `
  DELETE FROM tds_register_entries
  WHERE "invoiceId" = $1
    AND "bookPaymentId" IS NULL
    AND "bankTransferId" IS NULL
    AND "isVerified" = false
    AND "tdsPaymentId" IS NULL
`;
