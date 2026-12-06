import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';

/**
 * Every payroll rules version in timeline order (newest first) with its end date (the day before
 * the newer one starts) and status: UPCOMING (starts after today), CURRENT (newest one started),
 * PAST. $1 = config key, $2 = today.
 */
const RULES_VERSIONS_CTE = `
  WITH v AS (
    SELECT cs.id,
           cs."effectiveFrom",
           cs."effectiveTo",
           cs.value,
           cs."createdAt",
           cs."createdBy",
           ROW_NUMBER() OVER w AS pos,
           LAG(cs."effectiveFrom") OVER w AS "newerFrom",
           LEAD(cs.value) OVER w AS "previousRules"
      FROM config_settings cs
      JOIN configurations c ON c.id = cs."configId" AND c."deletedAt" IS NULL
     WHERE c.key = $1
       AND cs."deletedAt" IS NULL
       AND cs."contextKey" IS NULL
    WINDOW w AS (ORDER BY cs."effectiveFrom" DESC NULLS LAST, cs."createdAt" DESC)
  ),
  cur AS (
    SELECT id FROM v
     WHERE v."effectiveFrom" IS NULL OR v."effectiveFrom" <= $2::date
     ORDER BY pos
     LIMIT 1
  )
`;

const RULES_VERSION_SUMMARY_COLUMNS = `
  v.id,
  v."effectiveFrom"::text AS "effectiveFrom",
  COALESCE(v."effectiveTo", v."newerFrom" - 1)::text AS "effectiveTo",
  CASE
    WHEN v."effectiveFrom" > $2::date THEN 'UPCOMING'
    WHEN v.id = (SELECT id FROM cur) THEN 'CURRENT'
    ELSE 'PAST'
  END AS status,
  (SELECT COUNT(*) FROM payroll p
    WHERE p."rulesVersionId" = v.id AND p."deletedAt" IS NULL AND p.status <> 'CANCELLED'
  )::int AS "payrollCount",
  NULLIF(TRIM(COALESCE(u."firstName", '') || ' ' || COALESCE(u."lastName", '')), '') AS "createdByName",
  v."createdAt"
`;

/**
 * One page of versions (no rule values), newest first, with the total count.
 * $5 fromDate / $6 toDate (optional): only versions in force at some point in that period.
 */
export const buildRulesVersionsPageQuery = (
  today: string,
  page: number,
  limit: number,
  fromDate: string | null = null,
  toDate: string | null = null,
) => ({
  query: `
    ${RULES_VERSIONS_CTE}
    SELECT ${RULES_VERSION_SUMMARY_COLUMNS},
           COUNT(*) OVER()::int AS total
      FROM v
      LEFT JOIN users u ON u.id = v."createdBy"
     WHERE ($5::date IS NULL
            OR COALESCE(v."effectiveTo", v."newerFrom" - 1) IS NULL
            OR COALESCE(v."effectiveTo", v."newerFrom" - 1) >= $5::date)
       AND ($6::date IS NULL OR v."effectiveFrom" IS NULL OR v."effectiveFrom" <= $6::date)
     ORDER BY v.pos
     LIMIT $3 OFFSET $4
  `,
  params: [CONFIGURATION_KEYS.PAYROLL_RULES, today, limit, (page - 1) * limit, fromDate, toDate],
});

/** One version with its rules and the rules of the version before it. */
export const buildRulesVersionDetailQuery = (today: string, id: string) => ({
  query: `
    ${RULES_VERSIONS_CTE}
    SELECT ${RULES_VERSION_SUMMARY_COLUMNS},
           v.value AS rules,
           v."previousRules"
      FROM v
      LEFT JOIN users u ON u.id = v."createdBy"
     WHERE v.id = $3::uuid
  `,
  params: [CONFIGURATION_KEYS.PAYROLL_RULES, today, id],
});

export const buildRulesConfigIdQuery = () => ({
  query: `SELECT id FROM configurations WHERE key = $1 AND "deletedAt" IS NULL LIMIT 1`,
  params: [CONFIGURATION_KEYS.PAYROLL_RULES],
});

/** Another live version already starting on this date. */
export const buildRulesVersionOnSameDateQuery = (
  effectiveFrom: string,
  exceptId: string | null,
) => ({
  query: `
    SELECT cs.id
      FROM config_settings cs
      JOIN configurations c ON c.id = cs."configId"
     WHERE c.key = $1
       AND cs."deletedAt" IS NULL
       AND cs."contextKey" IS NULL
       AND cs."effectiveFrom" = $2::date
       AND ($3::uuid IS NULL OR cs.id <> $3::uuid)
     LIMIT 1
  `,
  params: [CONFIGURATION_KEYS.PAYROLL_RULES, effectiveFrom, exceptId],
});

export const buildInsertRulesVersionQuery = (
  configId: string,
  rules: unknown,
  effectiveFrom: string,
  createdBy: string,
) => ({
  query: `
    INSERT INTO config_settings ("configId", value, "effectiveFrom", "isActive", "createdBy", "updatedBy")
    VALUES ($1, $2::jsonb, $3::date, true, $4, $4)
    RETURNING id
  `,
  params: [configId, JSON.stringify(rules), effectiveFrom, createdBy],
});

export const buildUpdateRulesVersionQuery = (
  id: string,
  rules: unknown,
  effectiveFrom: string,
  updatedBy: string,
) => ({
  query: `
    UPDATE config_settings
       SET value = $2::jsonb, "effectiveFrom" = $3::date, "updatedBy" = $4, "updatedAt" = now()
     WHERE id = $1
  `,
  params: [id, JSON.stringify(rules), effectiveFrom, updatedBy],
});

export const buildDeleteRulesVersionQuery = (id: string, deletedBy: string) => ({
  query: `UPDATE config_settings SET "deletedAt" = now(), "deletedBy" = $2 WHERE id = $1`,
  params: [id, deletedBy],
});
