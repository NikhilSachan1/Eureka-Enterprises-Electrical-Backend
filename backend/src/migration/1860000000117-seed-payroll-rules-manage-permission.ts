import { MigrationInterface, QueryRunner } from 'typeorm';

/** payroll-rules.manage: add / edit / remove payroll rules versions, for ADMIN and SUPER_ADMIN. */
export class SeedPayrollRulesManagePermission1860000000117 implements MigrationInterface {
  name = 'SeedPayrollRulesManagePermission1860000000117';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
       SELECT $1, 'payroll', 'Manage Payroll Rules',
              'Add payroll rules versions and edit or remove upcoming ones', true, true, 'web'
       WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
      ['payroll-rules.manage'],
    );
    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT r.id, p.id
         FROM roles r
         CROSS JOIN permissions p
        WHERE UPPER(REPLACE(r.name, '_', '')) IN ('ADMIN', 'SUPERADMIN')
          AND p.name = $1
          AND NOT EXISTS (
            SELECT 1 FROM role_permissions rp WHERE rp."roleId" = r.id AND rp."permissionId" = p.id
          )`,
      ['payroll-rules.manage'],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = $1)`,
      ['payroll-rules.manage'],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = $1`, ['payroll-rules.manage']);
  }
}
