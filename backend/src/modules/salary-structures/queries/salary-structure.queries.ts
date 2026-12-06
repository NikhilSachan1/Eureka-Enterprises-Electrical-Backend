import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
/**
 * Food allowance that was in effect for a given employee on a specific date.
 * Falls back to NULL when no custom row covers that date (caller uses company config).
 */
export const buildFoodAllowanceOnDateQuery = (userId: string, dateStr: string) => ({
  query: `
    SELECT amount
      FROM user_food_allowance_history
     WHERE "userId" = $1
       AND "effectiveFrom" <= $2::date
       AND ("effectiveTo" IS NULL OR "effectiveTo" >= $2::date)
     ORDER BY "effectiveFrom" DESC
     LIMIT 1
  `,
  params: [userId, dateStr],
});

/** Full history for one employee, most-recent first. */
export const buildFoodAllowanceHistoryQuery = (userId: string) => ({
  query: `
    SELECT
      h.id,
      h.amount,
      h."effectiveFrom",
      h."effectiveTo",
      h."changedAt",
      u."firstName" AS "changedByFirstName",
      u."lastName"  AS "changedByLastName",
      u."employeeId" AS "changedByEmployeeId"
    FROM user_food_allowance_history h
    JOIN users u ON u.id = h."changedBy"
    WHERE h."userId" = $1
    ORDER BY h."effectiveFrom" DESC, h."changedAt" DESC
  `,
  params: [userId],
});

export const buildSalaryHistoryQuery = (userId: string) => {
  const query = `
    SELECT 
      ss.*,
      json_agg(
        json_build_object(
          'id', scl."id",
          'changeType', scl."changeType",
          'previousValues', scl."previousValues",
          'newValues', scl."newValues",
          'changedBy', scl."changedBy",
          'changedAt', scl."changedAt",
          'reason', scl."reason"
        )
      ) FILTER (WHERE scl."id" IS NOT NULL) as "changeLogs"
    FROM "salary_structures" ss
    LEFT JOIN "salary_change_logs" scl ON scl."salaryStructureId" = ss."id"
    WHERE ss."userId" = $1
    GROUP BY ss."id"
    ORDER BY ss."effectiveFrom" DESC
  `;

  return { query, params: [userId] };
};

/** Employees on payroll (active, with an active salary structure) and their own food allowance. */
export const buildFoodAllowanceListQuery = (page: number, limit: number, search?: string) => {
  const offset = (page - 1) * limit;
  const params: unknown[] = [];
  let searchClause = '';
  if (search?.trim()) {
    params.push(`%${search.trim()}%`);
    searchClause = `AND (TRIM(COALESCE(u."firstName", '') || ' ' || COALESCE(u."lastName", '')) ILIKE $${params.length} OR u."employeeId" ILIKE $${params.length})`;
  }
  params.push(limit, offset);
  const limitIdx = params.length - 1;
  const offsetIdx = params.length;
  return {
    query: `
      SELECT u.id AS "userId",
             u."employeeId",
             TRIM(COALESCE(u."firstName", '') || ' ' || COALESCE(u."lastName", '')) AS "employeeName",
             u."foodAllowanceMonthly"::float AS "ownAmount",
             COUNT(*) OVER() AS "totalCount"
        FROM users u
       WHERE u."deletedAt" IS NULL
         AND u.status = 'ACTIVE'
         ${searchClause}
         AND EXISTS (
           SELECT 1 FROM salary_structures ss
            WHERE ss."userId" = u.id AND ss."deletedAt" IS NULL AND ss."isActive" = true
         )
       ORDER BY u."employeeId" NULLS LAST, u."firstName"
       LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `,
    params,
  };
};

/** A payroll (not cancelled) of the employee for the month of `date` or later. */
export const buildPayrollFromMonthQuery = (userId: string, date: string) => ({
  query: `
    SELECT month, year, status
      FROM payroll
     WHERE "userId" = $1
       AND "deletedAt" IS NULL
       AND status <> 'CANCELLED'
       AND make_date(year, month, 1) >= date_trunc('month', $2::date)::date
     ORDER BY year, month
     LIMIT 1
  `,
  params: [userId, date],
});

/** The employee's latest month with payroll (not cancelled). */
export const buildLatestPayrollMonthQuery = (userId: string) => ({
  query: `
    SELECT month, year, status
      FROM payroll
     WHERE "userId" = $1
       AND "deletedAt" IS NULL
       AND status <> 'CANCELLED'
     ORDER BY year DESC, month DESC
     LIMIT 1
  `,
  params: [userId],
});

/** The food_allowance configuration and its version starting on a date (if any). */
export const buildCompanyFoodAllowanceVersionQuery = (effectiveFrom: string) => ({
  query: `
    SELECT c.id AS "configId",
           (SELECT cs.id FROM config_settings cs
             WHERE cs."configId" = c.id AND cs."deletedAt" IS NULL AND cs."contextKey" IS NULL
               AND cs."effectiveFrom" = $2::date
             LIMIT 1) AS "versionId"
      FROM configurations c
     WHERE c.key = $1 AND c."deletedAt" IS NULL
     LIMIT 1
  `,
  params: [CONFIGURATION_KEYS.FOOD_ALLOWANCE, effectiveFrom],
});

export const buildInsertCompanyFoodAllowanceQuery = (
  configId: string,
  amount: number,
  effectiveFrom: string,
  createdBy: string,
) => ({
  query: `
    INSERT INTO config_settings ("configId", value, "effectiveFrom", "isActive", "createdBy", "updatedBy")
    VALUES ($1, $2::jsonb, $3::date, true, $4, $4)
  `,
  params: [configId, JSON.stringify(amount), effectiveFrom, createdBy],
});

export const buildUpdateCompanyFoodAllowanceQuery = (
  versionId: string,
  amount: number,
  updatedBy: string,
) => ({
  query: `
    UPDATE config_settings
       SET value = $2::jsonb, "updatedBy" = $3, "updatedAt" = now()
     WHERE id = $1
  `,
  params: [versionId, JSON.stringify(amount), updatedBy],
});
