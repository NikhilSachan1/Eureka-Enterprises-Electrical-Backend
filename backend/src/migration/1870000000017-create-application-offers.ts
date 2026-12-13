import { MigrationInterface, QueryRunner } from 'typeorm';

/** Recruitment offers: one row per version, monthly salary split like the salary structure. */
export class CreateApplicationOffers1870000000017 implements MigrationInterface {
  name = 'CreateApplicationOffers1870000000017';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "application_offers" (
        "id"                  uuid NOT NULL DEFAULT uuid_generate_v4(),
        "applicationId"       uuid NOT NULL,
        "candidateId"         uuid NOT NULL,
        "version"             int NOT NULL,
        "status"              varchar(20) NOT NULL DEFAULT 'SENT',
        "designation"         varchar(150) NOT NULL,
        "workLocation"        varchar(255),
        "joiningDate"         date NOT NULL,
        "validUntil"          date NOT NULL,
        "isProbation"         boolean NOT NULL DEFAULT true,
        "probationMonths"     int,
        "probationNoticeDays" int,
        "noticePeriodDays"    int NOT NULL,
        "terms"               text,
        "basicSalary"         decimal(12,2) NOT NULL DEFAULT 0,
        "hra"                 decimal(12,2) NOT NULL DEFAULT 0,
        "conveyanceAllowance" decimal(12,2) NOT NULL DEFAULT 0,
        "medicalAllowance"    decimal(12,2) NOT NULL DEFAULT 0,
        "specialAllowance"    decimal(12,2) NOT NULL DEFAULT 0,
        "pfApplicable"        boolean NOT NULL DEFAULT true,
        "grossSalary"         decimal(12,2) NOT NULL DEFAULT 0,
        "employeePf"          decimal(12,2) NOT NULL DEFAULT 0,
        "employeeEsic"        decimal(12,2) NOT NULL DEFAULT 0,
        "totalDeductions"     decimal(12,2) NOT NULL DEFAULT 0,
        "netSalary"           decimal(12,2) NOT NULL DEFAULT 0,
        "employerPf"          decimal(12,2) NOT NULL DEFAULT 0,
        "employerEsic"        decimal(12,2) NOT NULL DEFAULT 0,
        "ctc"                 decimal(12,2) NOT NULL DEFAULT 0,
        "counter"             jsonb,
        "events"              jsonb NOT NULL DEFAULT '[]',
        "createdBy"           uuid,
        "updatedBy"           uuid,
        "deletedBy"           uuid,
        "createdAt"           timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"           timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"           timestamp,
        CONSTRAINT "PK_application_offers" PRIMARY KEY ("id"),
        CONSTRAINT "FK_application_offers_application" FOREIGN KEY ("applicationId")
          REFERENCES "job_applications"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_APPLICATION_OFFER_APPLICATION" ON "application_offers" ("applicationId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_APPLICATION_OFFER_CANDIDATE" ON "application_offers" ("candidateId")`,
    );
    // One offer waiting for an answer per application.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_APPLICATION_OFFER_OPEN" ON "application_offers" ("applicationId")
      WHERE "deletedAt" IS NULL AND status IN ('SENT', 'COUNTERED')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "application_offers"`);
  }
}
