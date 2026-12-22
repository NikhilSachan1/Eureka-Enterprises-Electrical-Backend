import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * resignation.view-list: see every resignation. resignation.manage: accept, reject, change or cancel,
 * and hear about new ones. The permission for one's own resignation is in 1870000000043.
 * Idempotent: NOT EXISTS on the permissions, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedResignationPermissions1870000000036 implements MigrationInterface {
  name = 'SeedResignationPermissions1870000000036';

  private readonly permissions = [
    {
      name: 'resignation.view-list',
      label: 'View Resignations',
      description: 'View the resignations of all employees',
    },
    {
      name: 'resignation.manage',
      label: 'Manage Resignations',
      description: 'Accept, reject, change or cancel resignations',
    },
  ];
  private readonly grantToRoles = ['SUPER_ADMIN', 'ADMIN', 'HR'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { name, label, description } of this.permissions) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, 'resignation', $2, $3, true, true, 'web'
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
