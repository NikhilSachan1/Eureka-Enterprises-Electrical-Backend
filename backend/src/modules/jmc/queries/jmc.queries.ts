/**
 * JMC-related SQL queries
 */

/**
 * Check if a JMC has any child records (site reports or site invoices).
 * Returns 1 row if found, 0 rows if safe to delete.
 */
export const checkJmcHasChildrenQuery = `
  SELECT 1 FROM site_reports WHERE "jmcId" = $1 AND "deletedAt" IS NULL
  UNION ALL
  SELECT 1 FROM site_invoices WHERE "jmcId" = $1 AND "deletedAt" IS NULL
  LIMIT 1
`;

/**
 * Another live JMC under this PO with this number, compared trimmed and case-blind.
 *
 * JMC numbers come from the client and restart with every PO (JMC#1, JMC#2...), so the same
 * number under another PO, even on the same site, is not a clash. No-JMC entries have no number
 * (null) and never match.
 * $1 number, $2 poId, $3 JMC to leave out (null on create).
 */
export const findDuplicateJmcNumberQuery = `
  SELECT j.id
    FROM jmcs j
   WHERE j."deletedAt" IS NULL
     AND UPPER(TRIM(j."jmcNumber")) = UPPER(TRIM($1::text))
     AND j."poId" = $2::uuid
     AND ($3::uuid IS NULL OR j.id <> $3::uuid)
   LIMIT 1
`;
