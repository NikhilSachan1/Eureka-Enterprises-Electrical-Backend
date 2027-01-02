import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * financials.advance-payments.receive — record money a contractor paid against a contractor
 * advance (saved as a bank transfer received on the contractor side). It is an advance action, so
 * it has its own permission instead of financials.bank-transfers.create, like the refund.
 *
 * Granted to the roles that already hold financials.advance-payments.create.
 * Idempotent: NOT EXISTS on the permission, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedAdvanceReceiptPermission1870000000055 implements MigrationInterface {
  name = 'SeedAdvanceReceiptPermission1870000000055';

  private static readonly PERMISSION = 'financials.advance-payments.receive';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
       SELECT $1, 'financials', 'Record Advance Receipt',
              'Record money a contractor paid against a contractor advance (saved as a bank transfer received)',
              true, true, 'web'
       WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
      [SeedAdvanceReceiptPermission1870000000055.PERMISSION],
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
      [SeedAdvanceReceiptPermission1870000000055.PERMISSION],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = $1)`,
      [SeedAdvanceReceiptPermission1870000000055.PERMISSION],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = $1`, [
      SeedAdvanceReceiptPermission1870000000055.PERMISSION,
    ]);
  }
}
