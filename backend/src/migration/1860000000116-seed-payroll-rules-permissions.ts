import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Permissions of the Payroll Rules page, granted to ADMIN and SUPER_ADMIN (other roles via the
 * Roles screen):
 * - payroll-rules.view  → open the Payroll Rules page
 * - payroll-rules.apply → revise every salary structure under the rules in force
 */
export class SeedPayrollRulesPermissions1860000000116 implements MigrationInterface {
  name = 'SeedPayrollRulesPermissions1860000000116';

  private readonly newPermissions = [
    {
      name: 'payroll-rules.view',
      label: 'View Payroll Rules',
      module: 'payroll',
      description: 'View the PF, ESIC and salary split rules in force',
    },
    {
      name: 'payroll-rules.apply',
      label: 'Apply Payroll Rules to All',
      module: 'payroll',
      description:
        'Revise every active salary structure under the payroll rules in force from a date',
    },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const p of this.newPermissions) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, $2, $3, $4, true, true, 'web'
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [p.name, p.module, p.label, p.description],
      );
    }

    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT r.id, p.id
         FROM roles r
         CROSS JOIN permissions p
        WHERE UPPER(REPLACE(r.name, '_', '')) IN ('ADMIN', 'SUPERADMIN')
          AND p.name = ANY($1)
          AND NOT EXISTS (
            SELECT 1 FROM role_permissions rp WHERE rp."roleId" = r.id AND rp."permissionId" = p.id
          )`,
      [this.newPermissions.map((p) => p.name)],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const names = this.newPermissions.map((p) => p.name);
    await queryRunner.query(
      `DELETE FROM role_permissions WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [names],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [names]);
  }
}
