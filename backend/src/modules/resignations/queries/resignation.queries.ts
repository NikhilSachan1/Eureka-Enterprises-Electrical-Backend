/** Active employees with no exit open: HR can record a resignation or a termination for them. */
export const buildExitCandidatesQuery = (viewerId: string) => ({
  query: `
    SELECT u.id, TRIM(CONCAT(u."firstName", ' ', COALESCE(u."lastName", ''))) AS name,
           u."employeeId" AS "employeeCode"
      FROM users u
     WHERE u."deletedAt" IS NULL AND u.status = 'ACTIVE' AND u."isSystemUser" = false
       AND u."lastWorkingDate" IS NULL
       AND u.id <> $1
       AND EXISTS (
         SELECT 1 FROM user_roles ur
           JOIN roles r ON r.id = ur."roleId" AND r."deletedAt" IS NULL
          WHERE ur."userId" = u.id AND r.name IN ('EMPLOYEE', 'DRIVER')
       )
       AND NOT EXISTS (
         SELECT 1 FROM resignations x
          WHERE x."userId" = u.id AND x.status IN ('SUBMITTED', 'ACCEPTED')
            AND x."deletedAt" IS NULL
       )
     ORDER BY name ASC
  `,
  params: [viewerId],
});
