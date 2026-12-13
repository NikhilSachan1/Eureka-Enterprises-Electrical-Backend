import { MigrationInterface, QueryRunner } from 'typeorm';

/** Recruitment: a candidate's application for a job, one per candidate and job. */
export class CreateJobApplications1870000000011 implements MigrationInterface {
  name = 'CreateJobApplications1870000000011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "job_applications" (
        "id"              uuid NOT NULL DEFAULT uuid_generate_v4(),
        "candidateId"     uuid NOT NULL,
        "jobOpeningId"    uuid NOT NULL,
        "status"          varchar(20) NOT NULL DEFAULT 'APPLIED',
        "appliedAt"       timestamp NOT NULL,
        "statusChangedAt" timestamp NOT NULL,
        "withdrawnAt"     timestamp,
        "profileSnapshot" jsonb NOT NULL,
        "createdBy"       uuid,
        "updatedBy"       uuid,
        "deletedBy"       uuid,
        "createdAt"       timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"       timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"       timestamp,
        CONSTRAINT "PK_job_applications" PRIMARY KEY ("id"),
        CONSTRAINT "FK_job_applications_candidate" FOREIGN KEY ("candidateId")
          REFERENCES "candidates"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_job_applications_job_opening" FOREIGN KEY ("jobOpeningId")
          REFERENCES "job_openings"("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_JOB_APPLICATION_CANDIDATE_JOB"
        ON "job_applications" ("candidateId", "jobOpeningId") WHERE "deletedAt" IS NULL
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_JOB_APPLICATION_JOB" ON "job_applications" ("jobOpeningId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "job_applications"`);
  }
}
