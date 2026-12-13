import { MigrationInterface, QueryRunner } from 'typeorm';

export class SeedJobOpeningPermissions1870000000002 implements MigrationInterface {
  name = 'SeedJobOpeningPermissions1870000000002';

  private readonly permissionNames = [
    'recruitment.jobs.create',
    'recruitment.jobs.view-list',
    'recruitment.jobs.update',
    'recruitment.jobs.delete',
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
      VALUES
        ('recruitment.jobs.create',    'recruitment', 'Create Job Openings', 'Add job openings for the careers page',   false, false, 'web'),
        ('recruitment.jobs.view-list', 'recruitment', 'View Job Openings',   'View all job openings, drafts included',  false, false, 'web'),
        ('recruitment.jobs.update',    'recruitment', 'Update Job Openings', 'Edit, publish, close or reopen openings', false, false, 'web'),
        ('recruitment.jobs.delete',    'recruitment', 'Delete Job Openings', 'Delete job openings',                     false, false, 'web')
      ON CONFLICT DO NOTHING
    `);

    await queryRunner.query(
      `
      INSERT INTO role_permissions ("roleId", "permissionId", "isActive")
      SELECT r.id, p.id, true
      FROM roles r, permissions p
      WHERE r.name = ANY($1) AND p.name = ANY($2) AND r."deletedAt" IS NULL
      ON CONFLICT DO NOTHING
      `,
      [['SUPER_ADMIN', 'ADMIN', 'HR'], this.permissionNames],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions
       WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [this.permissionNames],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [this.permissionNames]);
  }
}
