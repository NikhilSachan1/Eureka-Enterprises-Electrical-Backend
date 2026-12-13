import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Recruitment: each application's history (who moved it and why), HR's permissions for the
 * applications screens, and a history start for applications made before this.
 */
export class JobApplicationEventsAndPermissions1870000000012 implements MigrationInterface {
  name = 'JobApplicationEventsAndPermissions1870000000012';

  private readonly permissionNames = [
    'recruitment.applications.view-list',
    'recruitment.applications.update',
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "job_application_events" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "applicationId" uuid NOT NULL,
        "fromStatus"    varchar(20),
        "toStatus"      varchar(20) NOT NULL,
        "note"          text,
        "actorType"     varchar(20) NOT NULL,
        "actorId"       uuid NOT NULL,
        "createdBy"     uuid,
        "updatedBy"     uuid,
        "deletedBy"     uuid,
        "createdAt"     timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"     timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"     timestamp,
        CONSTRAINT "PK_job_application_events" PRIMARY KEY ("id"),
        CONSTRAINT "FK_job_application_events_application" FOREIGN KEY ("applicationId")
          REFERENCES "job_applications"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_JOB_APPLICATION_EVENT_APPLICATION" ON "job_application_events" ("applicationId")`,
    );

    // Existing applications: the latest apply, and the withdrawal if there was one.
    await queryRunner.query(`
      INSERT INTO "job_application_events" ("applicationId", "fromStatus", "toStatus", "actorType", "actorId", "createdAt", "updatedAt")
      SELECT a.id, NULL, 'APPLIED', 'CANDIDATE', a."candidateId", a."appliedAt", a."appliedAt"
      FROM "job_applications" a
      WHERE NOT EXISTS (SELECT 1 FROM "job_application_events" e WHERE e."applicationId" = a.id)
    `);
    await queryRunner.query(`
      INSERT INTO "job_application_events" ("applicationId", "fromStatus", "toStatus", "actorType", "actorId", "createdAt", "updatedAt")
      SELECT a.id, 'APPLIED', 'WITHDRAWN', 'CANDIDATE', a."candidateId", a."withdrawnAt", a."withdrawnAt"
      FROM "job_applications" a
      WHERE a.status = 'WITHDRAWN' AND a."withdrawnAt" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "job_application_events" e
          WHERE e."applicationId" = a.id AND e."toStatus" = 'WITHDRAWN'
        )
    `);

    await queryRunner.query(`
      INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
      VALUES
        ('recruitment.applications.view-list', 'recruitment', 'View Applications',   'See applications and the profile each candidate sent', false, false, 'web'),
        ('recruitment.applications.update',    'recruitment', 'Update Applications', 'Review, shortlist or reject applications',             false, false, 'web')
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
    await queryRunner.query(`DROP TABLE IF EXISTS "job_application_events"`);
  }
}
