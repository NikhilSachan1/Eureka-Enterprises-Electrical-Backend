import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * resignation.submit-own: the "My Resignation" page (resign, withdraw, own letter). Granted to
 * EMPLOYEE and DRIVER; other roles can get it from the permission screens.
 * Idempotent: NOT EXISTS on the permission, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedOwnResignationPermission1870000000043 implements MigrationInterface {
  name = 'SeedOwnResignationPermission1870000000043';

  private readonly permission = 'resignation.submit-own';
  private readonly grantToRoles = ['EMPLOYEE', 'DRIVER'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
       SELECT $1::text, 'resignation', 'Submit Own Resignation',
              'Open My Resignation: resign, withdraw it, and see the acceptance letter', true, true, 'web'
       WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1::text)`,
      [this.permission],
    );
    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT r.id, p.id
         FROM roles r
        CROSS JOIN permissions p
        WHERE r.name = ANY($2) AND r."deletedAt" IS NULL
          AND p.name = $1::text AND p."deletedAt" IS NULL
       ON CONFLICT DO NOTHING`,
      [this.permission, this.grantToRoles],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = $1::text)`,
      [this.permission],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = $1`, [this.permission]);
  }
}
