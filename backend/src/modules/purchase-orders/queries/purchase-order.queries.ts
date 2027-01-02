/**
 * Purchase-order-related SQL queries
 */

/**
 * Check if a PO has any child JMC records.
 * Returns 1 row if found, 0 rows if safe to delete.
 */
export const checkPoHasJmcsQuery = `
  SELECT 1 FROM jmcs WHERE "poId" = $1 AND "deletedAt" IS NULL LIMIT 1
`;

/**
 * Another live PO with this number for the same site and party, compared trimmed and case-blind.
 *
 * One PO can be split across sites (each site books its own share), so the same number on another
 * site, or for another party, is not a clash: only the same site + party is a double entry.
 * $1 number, $2 siteId, $3 partyType, $4 contractorId, $5 vendorId, $6 PO to leave out (null on create).
 */
export const findDuplicatePoNumberQuery = `
  SELECT po.id
    FROM purchase_orders po
   WHERE po."deletedAt" IS NULL
     AND UPPER(TRIM(po."poNumber")) = UPPER(TRIM($1::text))
     AND po."siteId" = $2::uuid
     AND po."partyType" = $3::text
     AND po."contractorId" IS NOT DISTINCT FROM $4::uuid
     AND po."vendorId" IS NOT DISTINCT FROM $5::uuid
     AND ($6::uuid IS NULL OR po.id <> $6::uuid)
   LIMIT 1
`;
