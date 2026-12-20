import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * employee.id-card: open and download any employee's digital ID card. Separate from
 * employee.view-list, and starts with the HR and admin roles only. An employee's own card needs no permission.
 * Idempotent: NOT EXISTS on the permission, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedEmployeeIdCardPermission1870000000033 implements MigrationInterface {
  name = 'SeedEmployeeIdCardPermission1870000000033';

  private readonly permission = 'employee.id-card';
  private readonly grantToRoles = ['SUPER_ADMIN', 'ADMIN', 'HR'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
       SELECT $1, 'employee', 'Employee ID Card',
              'View and download the digital ID card of any employee',
              true, true, 'web'
       WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
      [this.permission],
    );
    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT r.id, p.id
         FROM roles r
        CROSS JOIN permissions p
        WHERE r.name = ANY($2) AND r."deletedAt" IS NULL
          AND p.name = $1 AND p."deletedAt" IS NULL
       ON CONFLICT DO NOTHING`,
      [this.permission, this.grantToRoles],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = $1)`,
      [this.permission],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = $1`, [this.permission]);
  }
}
