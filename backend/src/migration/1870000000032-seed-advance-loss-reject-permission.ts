import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reject on an advance loss gets its own permission, split from loss-approve:
 *  - loss-reject: reject a pending loss, or reverse an approved one (the balance opens again)
 *
 * Granted to the roles that hold loss-approve today, so nobody loses access.
 * loss-approve is relabelled, since it no longer covers reject.
 * Idempotent: NOT EXISTS on the permission, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedAdvanceLossRejectPermission1870000000032 implements MigrationInterface {
  name = 'SeedAdvanceLossRejectPermission1870000000032';

  private readonly name_ = 'financials.advance-payments.loss-reject';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
       SELECT $1, 'financials', 'Reject Advance Loss',
              'Reject a pending advance loss, or reverse an approved one (the balance opens again)',
              true, true, 'web'
       WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
      [this.name_],
    );
    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT rp."roleId", p.id
         FROM role_permissions rp
         JOIN permissions src ON src.id = rp."permissionId"
                             AND src.name = 'financials.advance-payments.loss-approve'
                             AND src."deletedAt" IS NULL
        CROSS JOIN permissions p
        WHERE p.name = $1 AND p."deletedAt" IS NULL
       ON CONFLICT DO NOTHING`,
      [this.name_],
    );
    await queryRunner.query(
      `UPDATE permissions
          SET label = 'Approve Advance Loss',
              description = 'Approve a pending advance loss (closes the advance balance by its amount)'
        WHERE name = 'financials.advance-payments.loss-approve'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = $1)`,
      [this.name_],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = $1`, [this.name_]);
    await queryRunner.query(
      `UPDATE permissions
          SET label = 'Approve / Reject Advance Loss',
              description = 'Approve a pending advance loss, or reject / reverse one (the balance opens again)'
        WHERE name = 'financials.advance-payments.loss-approve'`,
    );
  }
}
