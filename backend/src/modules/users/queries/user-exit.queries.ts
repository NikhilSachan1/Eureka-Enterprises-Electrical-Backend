/** Whether a full and final draft is open: then making the employee active only lets it go on. */
export const buildOpenSettlementQuery = (userId: string) => ({
  query: `
    SELECT 1 FROM final_settlements
     WHERE "userId" = $1 AND status = 'DRAFT' AND "deletedAt" IS NULL
     LIMIT 1
  `,
  params: [userId] as unknown[],
});

/**
 * The employee is back after leaving: the exit that ended is kept as history, marked rejoined,
 * so a later exit starts fresh.
 */
export const buildRejoinExitQuery = (userId: string, event: Record<string, unknown>) => ({
  query: `
    UPDATE resignations
       SET status = 'REJOINED',
           events = events || $2::jsonb,
           "updatedBy" = $3,
           "updatedAt" = NOW()
     WHERE "userId" = $1 AND status = 'ACCEPTED' AND "deletedAt" IS NULL
  `,
  params: [userId, JSON.stringify([event]), event.by] as unknown[],
});

/**
 * Employees whose exit is still running: a resignation with HR or accepted, or a full and final
 * draft. They cannot be deleted until it is closed or cancelled.
 */
export const buildOpenExitsQuery = (userIds: string[]) => ({
  query: `
    SELECT DISTINCT r."userId"
      FROM resignations r
     WHERE r."userId" = ANY($1::uuid[]) AND r.status IN ('SUBMITTED', 'ACCEPTED')
       AND r."deletedAt" IS NULL
    UNION
    SELECT DISTINCT s."userId"
      FROM final_settlements s
     WHERE s."userId" = ANY($1::uuid[]) AND s.status = 'DRAFT' AND s."deletedAt" IS NULL
  `,
  params: [userIds] as unknown[],
});

/**
 * Keeps the period that ended when the employee rejoins: its joining date, last working day and
 * the exit that ended it. Run before that exit is marked rejoined.
 */
export const buildEndPeriodQuery = (input: {
  userId: string;
  joinedOn: string | null;
  leftOn: string | null;
  rejoinedOn: string;
  actorId: string;
}) => ({
  query: `
    INSERT INTO employment_periods ("userId", "joinedOn", "leftOn", "resignationId", "rejoinedOn", "createdBy")
    SELECT $1, $2::date, $3::date,
           (SELECT r.id FROM resignations r
             WHERE r."userId" = $1 AND r.status = 'ACCEPTED' AND r."deletedAt" IS NULL
             ORDER BY r."createdAt" DESC LIMIT 1),
           $4::date, $5
  `,
  params: [
    input.userId,
    input.joinedOn,
    input.leftOn,
    input.rejoinedOn,
    input.actorId,
  ] as unknown[],
});

/** The period the employee is in now (or ended in, when archived), with its exit and settlement. */
export const buildCurrentPeriodQuery = (userId: string) => ({
  query: `
    SELECT to_char(u."dateOfJoining", 'YYYY-MM-DD') AS "joinedOn",
           to_char(u."lastWorkingDate", 'YYYY-MM-DD') AS "leftOn",
           u.status AS "userStatus",
           r.id AS "resignationId", r.type AS "exitType", r.status AS "exitStatus",
           to_char(r."submittedOn", 'YYYY-MM-DD') AS "exitOn",
           s.id AS "settlementId", s.status AS "settlementStatus", s."closedAt" AS "settlementClosedAt"
      FROM users u
      LEFT JOIN LATERAL (
        SELECT * FROM resignations x
         WHERE x."userId" = u.id AND x.status IN ('SUBMITTED', 'ACCEPTED') AND x."deletedAt" IS NULL
         ORDER BY x."createdAt" DESC LIMIT 1
      ) r ON TRUE
      LEFT JOIN LATERAL (
        SELECT * FROM final_settlements y
         WHERE y."userId" = u.id AND y.status <> 'CANCELLED' AND y."deletedAt" IS NULL
           AND y."resignationId" IS NOT DISTINCT FROM r.id
         ORDER BY y."createdAt" DESC LIMIT 1
      ) s ON r.id IS NOT NULL
     WHERE u.id = $1
  `,
  params: [userId] as unknown[],
});

/** Earlier periods, latest first, with the exit that ended each and who brought them back. */
export const buildPastPeriodsQuery = (userId: string) => ({
  query: `
    SELECT to_char(p."joinedOn", 'YYYY-MM-DD') AS "joinedOn",
           to_char(p."leftOn", 'YYYY-MM-DD') AS "leftOn",
           to_char(p."rejoinedOn", 'YYYY-MM-DD') AS "rejoinedOn",
           p."createdAt" AS "rejoinedAt",
           NULLIF(TRIM(CONCAT(a."firstName", ' ', a."lastName")), '') AS "rejoinedBy",
           r.id AS "resignationId", r.type AS "exitType", r.status AS "exitStatus",
           to_char(r."submittedOn", 'YYYY-MM-DD') AS "exitOn",
           s.id AS "settlementId", s.status AS "settlementStatus", s."closedAt" AS "settlementClosedAt"
      FROM employment_periods p
      LEFT JOIN users a ON a.id = p."createdBy"
      LEFT JOIN resignations r ON r.id = p."resignationId"
      LEFT JOIN LATERAL (
        SELECT * FROM final_settlements y
         WHERE y."resignationId" = p."resignationId" AND y.status = 'CLOSED' AND y."deletedAt" IS NULL
         ORDER BY y."createdAt" DESC LIMIT 1
      ) s ON TRUE
     WHERE p."userId" = $1
     ORDER BY p."createdAt" DESC
  `,
  params: [userId] as unknown[],
});

/**
 * The latest day the employee was last at work, from every place it is kept: the user, their
 * exits, their settlements and earlier periods. A rejoining date must come after it.
 */
export const buildLastExitDayQuery = (userId: string) => ({
  query: `
    SELECT to_char(GREATEST(
             (SELECT u."lastWorkingDate" FROM users u WHERE u.id = $1),
             (SELECT MAX(r."lastWorkingDate") FROM resignations r
               WHERE r."userId" = $1 AND r.status IN ('ACCEPTED', 'REJOINED') AND r."deletedAt" IS NULL),
             (SELECT MAX(s."lastWorkingDate") FROM final_settlements s
               WHERE s."userId" = $1 AND s.status <> 'CANCELLED' AND s."deletedAt" IS NULL),
             (SELECT MAX(p."leftOn") FROM employment_periods p WHERE p."userId" = $1)
           ), 'YYYY-MM-DD') AS "lastDay"
  `,
  params: [userId] as unknown[],
});
