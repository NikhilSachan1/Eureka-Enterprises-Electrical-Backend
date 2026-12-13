import { MigrationInterface, QueryRunner } from 'typeorm';

/** HR can skip the MCQ test or the interviews; each skip is kept with its reason. */
export class CreateJobApplicationSkips1870000000018 implements MigrationInterface {
  name = 'CreateJobApplicationSkips1870000000018';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "job_application_skips" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "applicationId" uuid NOT NULL,
        "stage"         varchar(20) NOT NULL,
        "reason"        text NOT NULL,
        "createdBy"     uuid,
        "updatedBy"     uuid,
        "deletedBy"     uuid,
        "createdAt"     TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"     TIMESTAMP NOT NULL DEFAULT now(),
        "deletedAt"     TIMESTAMP,
        CONSTRAINT "PK_job_application_skips" PRIMARY KEY ("id"),
        CONSTRAINT "FK_job_application_skips_application" FOREIGN KEY ("applicationId")
          REFERENCES "job_applications"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_JOB_APPLICATION_SKIP_APPLICATION" ON "job_application_skips" ("applicationId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "job_application_skips"`);
  }
}
