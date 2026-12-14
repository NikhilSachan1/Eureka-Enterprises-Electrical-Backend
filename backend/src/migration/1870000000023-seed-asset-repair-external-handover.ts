import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Send an asset for repair, or hand it to a person outside the portal, and later mark it back.
 *
 * 1. Permissions. The holder sends the asset out, so every key goes to the roles that may already
 *    start a handover (copied from `asset.handover-initiate` at run time, so each environment keeps
 *    what it curated on the permission screen):
 *
 *      asset.send-for-repair     asset.repair-returned
 *      asset.external-handover   asset.external-returned
 *
 *    The service still allows only the holder to act on an assigned asset.
 *
 * 2. `asset_statuses` gets IN_REPAIR and WITH_EXTERNAL_PARTY, and `asset_event_types` gets the four
 *    new events, so the list, filters and event history show a label. Only missing values are
 *    appended; an admin-curated list is kept as it is.
 *
 * The `module` is copied from the existing `asset.add` permission (falling back to 'asset').
 *
 * Idempotent: NOT EXISTS per permission and per grant, values appended only when absent.
 */
export class SeedAssetRepairExternalHandover1870000000023 implements MigrationInterface {
  name = 'SeedAssetRepairExternalHandover1870000000023';

  private static readonly GRANTS_FROM = 'asset.handover-initiate';

  // [name, label, description]
  private static readonly PERMISSIONS: Array<[string, string, string]> = [
    [
      'asset.send-for-repair',
      'Send Asset for Repair',
      'Send an asset to an outside repair company, with its city and the issue',
    ],
    [
      'asset.repair-returned',
      'Mark Asset Back from Repair',
      'Mark an asset sent for repair as back',
    ],
    [
      'asset.external-handover',
      'Hand Over Asset to External Party',
      'Give an asset to a person who has no portal account, with their contact and company',
    ],
    [
      'asset.external-returned',
      'Mark Asset Received from External Party',
      'Mark an asset given to an external party as received back',
    ],
  ];

  private static readonly CONFIG_VALUES: Array<[string, { value: string; label: string }[]]> = [
    [
      'asset_statuses',
      [
        { value: 'IN_REPAIR', label: 'In Repair' },
        { value: 'WITH_EXTERNAL_PARTY', label: 'With External Party' },
      ],
    ],
    [
      'asset_event_types',
      [
        { value: 'SENT_FOR_REPAIR', label: 'Sent for Repair' },
        { value: 'REPAIR_RETURNED', label: 'Back from Repair' },
        { value: 'EXTERNAL_HANDOVER', label: 'External Handover' },
        { value: 'EXTERNAL_RETURNED', label: 'Received from External Party' },
      ],
    ],
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [
      name,
      label,
      description,
    ] of SeedAssetRepairExternalHandover1870000000023.PERMISSIONS) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1,
                COALESCE(
                  (SELECT module FROM permissions WHERE name = 'asset.add' AND "deletedAt" IS NULL LIMIT 1),
                  'asset'
                ),
                $2, $3, true, true, 'web'
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [name, label, description],
      );

      await queryRunner.query(
        `INSERT INTO role_permissions ("roleId", "permissionId")
         SELECT DISTINCT rp."roleId", p.id
           FROM role_permissions rp
           JOIN permissions src ON src.id = rp."permissionId"
                               AND src.name = $2
                               AND src."deletedAt" IS NULL
           JOIN roles r ON r.id = rp."roleId" AND r."deletedAt" IS NULL
          CROSS JOIN permissions p
          WHERE p.name = $1
            AND p."deletedAt" IS NULL
            AND rp."isActive" = true
            AND rp."deletedAt" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM role_permissions x
               WHERE x."roleId" = rp."roleId" AND x."permissionId" = p.id)
         ON CONFLICT DO NOTHING`,
        [name, SeedAssetRepairExternalHandover1870000000023.GRANTS_FROM],
      );
    }

    for (const [key, options] of SeedAssetRepairExternalHandover1870000000023.CONFIG_VALUES) {
      for (const option of options) {
        await queryRunner.query(
          `UPDATE config_settings cs
              SET value = COALESCE(cs.value, '[]'::jsonb) || jsonb_build_array($2::jsonb),
                  "updatedAt" = NOW()
             FROM configurations c
            WHERE c.id = cs."configId"
              AND c.key = $1
              AND c.module = 'asset'
              AND cs."deletedAt" IS NULL
              AND jsonb_typeof(COALESCE(cs.value, '[]'::jsonb)) = 'array'
              AND NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements(COALESCE(cs.value, '[]'::jsonb)) e
                 WHERE e->>'value' = $3)`,
          [key, JSON.stringify(option), option.value],
        );
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [key, options] of SeedAssetRepairExternalHandover1870000000023.CONFIG_VALUES) {
      await queryRunner.query(
        `UPDATE config_settings cs
            SET value = COALESCE(
                  (SELECT jsonb_agg(e) FROM jsonb_array_elements(cs.value) e
                    WHERE NOT (e->>'value' = ANY($2))),
                  '[]'::jsonb),
                "updatedAt" = NOW()
           FROM configurations c
          WHERE c.id = cs."configId"
            AND c.key = $1
            AND c.module = 'asset'
            AND cs."deletedAt" IS NULL
            AND jsonb_typeof(cs.value) = 'array'`,
        [key, options.map((option) => option.value)],
      );
    }

    const names = SeedAssetRepairExternalHandover1870000000023.PERMISSIONS.map(([name]) => name);
    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [names],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [names]);
  }
}
