import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Full and final settlement, like payroll: one permission to see, one to prepare (start, terminate,
 * work out again, cancel), one to approve and one to pay, so different people can do each step.
 * Idempotent: NOT EXISTS on the permissions, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedFinalSettlementPermissions1870000000040 implements MigrationInterface {
  name = 'SeedFinalSettlementPermissions1870000000040';

  private readonly permissions = [
    {
      name: 'final-settlement.view-list',
      label: 'View Full and Final Settlements',
      description: 'View the full and final settlements of all employees, with their letters',
    },
    {
      name: 'final-settlement.manage',
      label: 'Prepare Full and Final Settlements',
      description: 'Start a settlement, terminate an employee, work a draft out again or cancel it',
    },
    {
      name: 'final-settlement.approve',
      label: 'Approve Full and Final Settlements',
      description: 'Approve a settlement: fixes the amounts and pays out the leave left',
    },
    {
      name: 'final-settlement.pay',
      label: 'Pay Full and Final Settlements',
      description: 'Record the payment of an approved settlement and archive the employee',
    },
  ];
  private readonly grantToRoles = ['SUPER_ADMIN', 'ADMIN', 'HR'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { name, label, description } of this.permissions) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, 'final-settlement', $2, $3, true, true, 'web'
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [name, label, description],
      );
    }
    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT r.id, p.id
         FROM roles r
        CROSS JOIN permissions p
        WHERE r.name = ANY($2) AND r."deletedAt" IS NULL
          AND p.name = ANY($1) AND p."deletedAt" IS NULL
       ON CONFLICT DO NOTHING`,
      [this.permissions.map((permission) => permission.name), this.grantToRoles],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const names = this.permissions.map((permission) => permission.name);
    await queryRunner.query(
      `DELETE FROM role_permissions
        WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [names],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [names]);
  }
}
