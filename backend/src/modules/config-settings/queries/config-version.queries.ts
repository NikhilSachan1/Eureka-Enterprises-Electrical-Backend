/**
 * Version of a versioned configuration in force on a date: the row whose effectiveFrom is on or
 * before it and that had not ended by then. Not by isActive — that flag only says which version
 * is current today, while payroll or a back-dated credit may be for an earlier date.
 */
export const buildConfigVersionOnDateQuery = (key: string, date: string) => ({
  query: `
    SELECT cs.id, cs."effectiveFrom"::text AS "effectiveFrom", cs.value
      FROM config_settings cs
      JOIN configurations c ON c.id = cs."configId" AND c."deletedAt" IS NULL
     WHERE c.key = $1
       AND cs."deletedAt" IS NULL
       AND cs."contextKey" IS NULL
       AND (cs."effectiveFrom" IS NULL OR cs."effectiveFrom" <= $2::date)
       AND (cs."effectiveTo" IS NULL OR cs."effectiveTo" >= $2::date)
     ORDER BY cs."effectiveFrom" DESC NULLS LAST, cs."createdAt" DESC
     LIMIT 1
  `,
  params: [key, date],
});
