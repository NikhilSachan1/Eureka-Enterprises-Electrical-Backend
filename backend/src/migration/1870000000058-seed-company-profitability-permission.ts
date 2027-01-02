import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * project.company-profitability: see the profit of the whole company (its page, menu and dashboard
 * section). Separate from project.profitability, and starts with the admin roles only; give it to
 * others from the role or user permissions screen.
 * Idempotent: NOT EXISTS on the permission, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedCompanyProfitabilityPermission1870000000058 implements MigrationInterface {
  name = 'SeedCompanyProfitabilityPermission1870000000058';

  private readonly permission = 'project.company-profitability';
  private readonly grantToRoles = ['SUPER_ADMIN', 'ADMIN'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
       SELECT $1, 'project', 'Company Profitability',
              'View the profit of the whole company, on its page and on the dashboard',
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
