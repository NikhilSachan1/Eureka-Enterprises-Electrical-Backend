import { MigrationInterface, QueryRunner } from 'typeorm';

/** Recruitment phase 1: careers-portal accounts, separate from `users`. */
export class CreateCandidatesTable1870000000006 implements MigrationInterface {
  name = 'CreateCandidatesTable1870000000006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "candidates" (
        "id"              uuid NOT NULL DEFAULT uuid_generate_v4(),
        "firstName"       varchar(100) NOT NULL,
        "lastName"        varchar(100) NOT NULL,
        "email"           varchar(150) NOT NULL,
        "phone"           varchar(15)  NOT NULL,
        "password"        varchar(255) NOT NULL,
        "isEmailVerified" boolean NOT NULL DEFAULT false,
        "emailVerifiedAt" timestamp,
        "status"          varchar(20) NOT NULL DEFAULT 'ACTIVE',
        "otpHash"         varchar(255),
        "otpPurpose"      varchar(30),
        "otpExpiresAt"    timestamp,
        "otpSentAt"       timestamp,
        "otpAttempts"     int NOT NULL DEFAULT 0,
        "tokenVersion"    int NOT NULL DEFAULT 0,
        "lastLoginAt"     timestamp,
        "createdBy"       uuid,
        "updatedBy"       uuid,
        "deletedBy"       uuid,
        "createdAt"       timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"       timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"       timestamp,
        CONSTRAINT "PK_candidates" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_CANDIDATE_EMAIL_ACTIVE" ON "candidates" ("email") WHERE "deletedAt" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "candidates"`);
  }
}
