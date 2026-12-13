import { MigrationInterface, QueryRunner } from 'typeorm';

/** Recruitment phase 0: vacancies HR lists on the careers page. */
export class CreateJobOpeningsTable1870000000001 implements MigrationInterface {
  name = 'CreateJobOpeningsTable1870000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "job_openings" (
        "id"                  uuid NOT NULL DEFAULT uuid_generate_v4(),
        "title"               varchar(150) NOT NULL,
        "department"          varchar(100),
        "location"            varchar(150) NOT NULL,
        "employmentType"      varchar(30)  NOT NULL,
        "experienceMinYears"  decimal(4,1) NOT NULL DEFAULT 0,
        "experienceMaxYears"  decimal(4,1),
        "salaryMin"           decimal(12,2),
        "salaryMax"           decimal(12,2),
        "showSalary"          boolean NOT NULL DEFAULT false,
        "openings"            int NOT NULL DEFAULT 1,
        "qualification"       varchar(255),
        "skills"              jsonb NOT NULL DEFAULT '[]',
        "description"         text NOT NULL,
        "responsibilities"    text,
        "requirements"        text,
        "applicationDeadline" date,
        "status"              varchar(20) NOT NULL DEFAULT 'DRAFT',
        "publishedAt"         timestamp,
        "closedAt"            timestamp,
        "createdBy"           uuid,
        "updatedBy"           uuid,
        "deletedBy"           uuid,
        "createdAt"           timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"           timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"           timestamp,
        CONSTRAINT "PK_job_openings" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_JOB_OPENING_STATUS" ON "job_openings" ("status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "job_openings"`);
  }
}
