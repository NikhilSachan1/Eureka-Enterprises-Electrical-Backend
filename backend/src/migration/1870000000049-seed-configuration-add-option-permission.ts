import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * configuration.add-option: the "Add bank" / "Add city" option inside the bank name and city
 * dropdowns of the employee, vendor, company, contractor, project and company bank account forms.
 * It only appends a missing option (POST /config-settings/options); editing a configuration still
 * needs configuration.edit.
 *
 * Granted to the roles that fill those forms; other roles can get it from the permission screens.
 * Idempotent: NOT EXISTS on the permission, ON CONFLICT DO NOTHING on the grants.
 */
export class SeedConfigurationAddOptionPermission1870000000049 implements MigrationInterface {
  name = 'SeedConfigurationAddOptionPermission1870000000049';

  private readonly permission = 'configuration.add-option';
  private readonly grantToRoles = ['SUPER_ADMIN', 'ADMIN', 'HR', 'OPERATION_MANAGER'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
       SELECT $1::text, 'configuration', 'Add Dropdown Option',
              'Add a missing bank name or city straight from the dropdown of a form', true, true, 'web'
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
