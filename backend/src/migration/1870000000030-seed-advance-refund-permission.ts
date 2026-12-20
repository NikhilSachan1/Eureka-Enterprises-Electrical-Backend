import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * financials.advance-payments.refund — record a vendor's refund of an advance (Close Balance →
 * Refund). The refund is stored as a bank transfer received, but it is an advance action, so it has
 * its own permission instead of financials.bank-transfers.create.
 *
 * Granted to the roles that already hold financials.advance-payments.create.
 * Idempotent: NOT EXISTS on the permission, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedAdvanceRefundPermission1870000000030 implements MigrationInterface {
  name = 'SeedAdvanceRefundPermission1870000000030';

  private static readonly PERMISSION = 'financials.advance-payments.refund';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
       SELECT $1, 'financials', 'Record Advance Refund',
              'Record money a vendor paid back against an advance (saved as a bank transfer received)',
              true, true, 'web'
       WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
      [SeedAdvanceRefundPermission1870000000030.PERMISSION],
    );
    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT rp."roleId", p.id
         FROM role_permissions rp
         JOIN permissions src ON src.id = rp."permissionId"
                             AND src.name = 'financials.advance-payments.create'
                             AND src."deletedAt" IS NULL
        CROSS JOIN permissions p
        WHERE p.name = $1 AND p."deletedAt" IS NULL
       ON CONFLICT DO NOTHING`,
      [SeedAdvanceRefundPermission1870000000030.PERMISSION],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = $1)`,
      [SeedAdvanceRefundPermission1870000000030.PERMISSION],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = $1`, [
      SeedAdvanceRefundPermission1870000000030.PERMISSION,
    ]);
  }
}
