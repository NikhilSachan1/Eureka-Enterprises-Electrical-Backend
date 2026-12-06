import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Seed permissions for the food-allowance module and the new payroll.edit action.
 *
 * - food-allowance.view-list  → view the food-allowance employee list
 * - food-allowance.edit       → update an employee's monthly food-allowance amount
 * - payroll.edit              → edit component amounts on a DRAFT payslip
 *
 * All three are granted to ADMIN and SUPERADMIN automatically; HR can be granted via the UI.
 */
export class SeedFoodAllowancePayrollEditPermissions1860000000109 implements MigrationInterface {
  name = 'SeedFoodAllowancePayrollEditPermissions1860000000109';

  private readonly newPermissions = [
    {
      name: 'food-allowance.view-list',
      label: 'View Food Allowance List',
      module: 'payroll',
      description: 'View the food allowance table showing every employee and their monthly amount',
    },
    {
      name: 'food-allowance.edit',
      label: 'Edit Employee Food Allowance',
      module: 'payroll',
      description: "Override an employee's monthly food-allowance amount",
    },
    {
      name: 'payroll.edit',
      label: 'Edit Draft Payslip',
      module: 'payroll',
      description:
        'Edit individual salary component amounts on a DRAFT payslip before it is approved',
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

    const roles = await queryRunner.query(
      `SELECT id FROM roles WHERE LOWER(name) IN ('admin', 'superadmin')`,
    );
    if (roles.length === 0) return;

    const permNames = this.newPermissions.map((p) => p.name);
    const perms = await queryRunner.query(`SELECT id FROM permissions WHERE name = ANY($1)`, [
      permNames,
    ]);

    for (const role of roles) {
      for (const perm of perms) {
        await queryRunner.query(
          `INSERT INTO role_permissions ("roleId", "permissionId")
           SELECT $1, $2
           WHERE NOT EXISTS (
             SELECT 1 FROM role_permissions WHERE "roleId" = $1 AND "permissionId" = $2
           )`,
          [role.id, perm.id],
        );
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const permNames = this.newPermissions.map((p) => p.name);
    await queryRunner.query(
      `DELETE FROM role_permissions WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [permNames],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [permNames]);
  }
}
