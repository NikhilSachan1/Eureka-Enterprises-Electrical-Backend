import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Advance loss gets its own permissions, next to financials.advance-payments.refund:
 *  - loss-create:  book an advance balance as loss (Close Balance → Loss)
 *  - loss-approve: approve, and reject / reverse, a loss
 *  - loss-delete:  delete a pending or rejected loss
 * Listing losses stays on financials.advance-payments.view-list.
 *
 * Each is granted to the roles that hold the advance permission it used to ride on, so nobody
 * loses access. Idempotent: NOT EXISTS on the permissions, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedAdvanceLossPermissions1870000000031 implements MigrationInterface {
  name = 'SeedAdvanceLossPermissions1870000000031';

  /** [name, label, description, advance permission whose roles receive it] */
  private readonly permissions: Array<[string, string, string, string]> = [
    [
      'financials.advance-payments.loss-create',
      'Book Advance Loss',
      'Close an advance balance that will not come back as a loss (waits for approval)',
      'financials.advance-payments.create',
    ],
    [
      'financials.advance-payments.loss-approve',
      'Approve / Reject Advance Loss',
      'Approve a pending advance loss, or reject / reverse one (the balance opens again)',
      'financials.advance-payments.approve',
    ],
    [
      'financials.advance-payments.loss-delete',
      'Delete Advance Loss',
      'Delete an advance loss that is pending or rejected',
      'financials.advance-payments.delete',
    ],
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [name, label, description, grantFrom] of this.permissions) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, 'financials', $2, $3, true, true, 'web'
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [name, label, description],
      );
      await queryRunner.query(
        `INSERT INTO role_permissions ("roleId", "permissionId")
         SELECT rp."roleId", p.id
           FROM role_permissions rp
           JOIN permissions src ON src.id = rp."permissionId"
                               AND src.name = $2
                               AND src."deletedAt" IS NULL
          CROSS JOIN permissions p
          WHERE p.name = $1 AND p."deletedAt" IS NULL
         ON CONFLICT DO NOTHING`,
        [name, grantFrom],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const names = this.permissions.map(([name]) => name);
    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [names],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [names]);
  }
}
