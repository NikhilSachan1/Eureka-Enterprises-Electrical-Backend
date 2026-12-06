import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1860000000109 meant to give payroll.edit and the food-allowance permissions to
 * ADMIN and SUPERADMIN, but matched the role name 'superadmin' while the role is 'SUPER_ADMIN',
 * so super admins never got them (no Review / bulk edit, no payslip edit, no food allowance).
 */
export class GrantPayrollEditToSuperAdmin1860000000132 implements MigrationInterface {
  name = 'GrantPayrollEditToSuperAdmin1860000000132';

  private readonly permissionNames = [
    'payroll.edit',
    'food-allowance.view-list',
    'food-allowance.edit',
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT r.id, p.id
       FROM roles r
       CROSS JOIN permissions p
       WHERE LOWER(r.name) IN ('super_admin', 'superadmin')
         AND p.name = ANY($1)
         AND NOT EXISTS (
           SELECT 1 FROM role_permissions rp
           WHERE rp."roleId" = r.id AND rp."permissionId" = p.id AND rp."deletedAt" IS NULL
         )`,
      [this.permissionNames],
    );
  }

  public async down(): Promise<void> {
    // Not revoked: super admins are meant to have these.
  }
}
