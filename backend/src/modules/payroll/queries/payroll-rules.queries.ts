import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';

/** Every payroll rules version, newest effective date first, with who added it and its use. */
export const buildRulesVersionsListQuery = () => ({
  query: `
    SELECT cs.id,
           cs."effectiveFrom"::text AS "effectiveFrom",
           cs."effectiveTo"::text AS "effectiveTo",
           cs.value AS rules,
           cs."createdAt",
           cs."updatedAt",
           TRIM(COALESCE(u."firstName", '') || ' ' || COALESCE(u."lastName", '')) AS "createdByName",
           (SELECT COUNT(*) FROM payroll p
             WHERE p."rulesVersionId" = cs.id AND p."deletedAt" IS NULL AND p.status <> 'CANCELLED'
           )::int AS "payrollCount"
      FROM config_settings cs
      JOIN configurations c ON c.id = cs."configId" AND c."deletedAt" IS NULL
      LEFT JOIN users u ON u.id = cs."createdBy"
     WHERE c.key = $1
       AND cs."deletedAt" IS NULL
       AND cs."contextKey" IS NULL
     ORDER BY cs."effectiveFrom" DESC NULLS LAST, cs."createdAt" DESC
  `,
  params: [CONFIGURATION_KEYS.PAYROLL_RULES],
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
