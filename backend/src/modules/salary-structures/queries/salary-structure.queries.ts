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
      h.remarks,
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
export const buildFoodAllowanceListQuery = () => ({
  query: `
    SELECT u.id AS "userId",
           u."employeeId",
           TRIM(COALESCE(u."firstName", '') || ' ' || COALESCE(u."lastName", '')) AS "employeeName",
           u.designation,
           u."foodAllowanceMonthly"::float AS "ownAmount"
      FROM users u
     WHERE u."deletedAt" IS NULL
       AND u.status = 'ACTIVE'
       AND EXISTS (
         SELECT 1 FROM salary_structures ss
          WHERE ss."userId" = u.id AND ss."deletedAt" IS NULL AND ss."isActive" = true
       )
     ORDER BY u."employeeId" NULLS LAST, u."firstName"
  `,
  params: [] as unknown[],
});
