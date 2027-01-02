import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Separate permissions for the TDS Ledger (Ledger menu), apart from the party ledgers:
 *   ledger.tds.contractor.view — Contractor TDS tab (GET /site-invoices/ledger/contractor/tds)
 *   ledger.tds.vendor.view     — Vendor TDS tab     (GET /site-invoices/ledger/vendor/tds)
 *
 * The TDS Ledger opened with the party ledger's view permission until now, so each one goes to
 * the roles that hold that side's ledger view (ledger.contractor.view / ledger.vendor.view) and
 * nobody loses access. Grant or revoke them per role from the permission screen afterwards.
 *
 * Idempotent: NOT EXISTS on each permission, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedTdsLedgerPermissions1870000000057 implements MigrationInterface {
  name = 'SeedTdsLedgerPermissions1870000000057';

  private static readonly MODULE = 'ledger';
  private static readonly PERMISSIONS = [
    {
      name: 'ledger.tds.contractor.view',
      label: 'view contractor TDS ledger',
      description:
        'Open the contractor TDS ledger: TDS deducted on sale invoices and its 26AS check',
      grantLike: 'ledger.contractor.view',
    },
    {
      name: 'ledger.tds.vendor.view',
      label: 'view vendor TDS ledger',
      description:
        'Open the vendor TDS ledger: TDS deducted on purchase invoices, its challan and 26Q check',
      grantLike: 'ledger.vendor.view',
    },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    const { MODULE, PERMISSIONS } = SeedTdsLedgerPermissions1870000000057;

    for (const permission of PERMISSIONS) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, $2, $3, $4, true, true, 'web'
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [permission.name, MODULE, permission.label, permission.description],
      );

      // Same roles that can open that side's ledger today.
      await queryRunner.query(
        `INSERT INTO role_permissions ("roleId", "permissionId")
         SELECT existing."roleId", p.id
           FROM role_permissions existing
           JOIN permissions source ON source.id = existing."permissionId"
                                  AND source.name = $1
                                  AND source."deletedAt" IS NULL
          CROSS JOIN permissions p
          WHERE existing."deletedAt" IS NULL
            AND existing."isActive" = true
            AND p.name = $2
            AND p."deletedAt" IS NULL
         ON CONFLICT DO NOTHING`,
        [permission.grantLike, permission.name],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const names = SeedTdsLedgerPermissions1870000000057.PERMISSIONS.map((p) => p.name);

    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [names],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [names]);
  }
}
