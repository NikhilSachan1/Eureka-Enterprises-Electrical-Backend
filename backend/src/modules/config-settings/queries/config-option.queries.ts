/**
 * Settings of a configuration key, locked for the rest of the transaction so two people adding an
 * option at the same moment queue up instead of one overwriting the other's addition.
 */
export const buildLockSettingsByKeyQuery = (key: string) => ({
  query: `
    SELECT cs.id, cs.value
      FROM config_settings cs
      JOIN configurations c ON c.id = cs."configId" AND c."deletedAt" IS NULL
     WHERE c.key = $1
       AND cs."deletedAt" IS NULL
     ORDER BY cs."isActive" DESC, cs."createdAt" DESC
       FOR UPDATE OF cs
  `,
  params: [key],
});

export const buildUpdateSettingValueQuery = (id: string, value: unknown, userId: string) => ({
  query: `
    UPDATE config_settings
       SET value = $2::jsonb,
           "updatedBy" = $3,
           "updatedAt" = NOW()
     WHERE id = $1
  `,
  params: [id, JSON.stringify(value), userId],
});
