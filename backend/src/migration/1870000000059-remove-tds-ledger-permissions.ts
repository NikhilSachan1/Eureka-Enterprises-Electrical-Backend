import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The TDS Ledger page is gone (the project's TDS Summary covers it), so its two permissions go too,
 * with every role grant and user override of them:
 *   ledger.tds.contractor.view
 *   ledger.tds.vendor.view
 *
 * Only permissions are removed. TDS entries and challans are untouched.
 * `down` puts the permissions back for the roles that can open that side's ledger, as migration
 * 1870000000057 did; user overrides do not come back.
 */
export class RemoveTdsLedgerPermissions1870000000059 implements MigrationInterface {
  name = 'RemoveTdsLedgerPermissions1870000000059';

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
    const names = RemoveTdsLedgerPermissions1870000000059.PERMISSIONS.map((p) => p.name);

    for (const table of ['user_permission_overrides', 'role_permissions']) {
      await queryRunner.query(
        `DELETE FROM ${table}
          WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
        [names],
      );
    }
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [names]);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const permission of RemoveTdsLedgerPermissions1870000000059.PERMISSIONS) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, 'ledger', $2, $3, true, true, 'web'
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [permission.name, permission.label, permission.description],
      );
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
}
