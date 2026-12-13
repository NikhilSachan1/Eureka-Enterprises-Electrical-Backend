import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Candidates give the identity and bank details an employee gives (Aadhaar, PAN, passport,
 * driving licence, ESIC, UAN, bank account). Education items take a branch from the branches
 * list in place of free-text specialisation.
 */
export class CandidateIdentityAndBranch1870000000009 implements MigrationInterface {
  name = 'CandidateIdentityAndBranch1870000000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "candidate_profiles"
        ADD COLUMN IF NOT EXISTS "aadharNumber" varchar(12),
        ADD COLUMN IF NOT EXISTS "panNumber" varchar(10),
        ADD COLUMN IF NOT EXISTS "passportNumber" varchar(8),
        ADD COLUMN IF NOT EXISTS "drivingLicenseNumber" varchar(16),
        ADD COLUMN IF NOT EXISTS "esicNumber" varchar(10),
        ADD COLUMN IF NOT EXISTS "uanNumber" varchar(12),
        ADD COLUMN IF NOT EXISTS "bankName" varchar(100),
        ADD COLUMN IF NOT EXISTS "accountNumber" varchar(18),
        ADD COLUMN IF NOT EXISTS "ifscCode" varchar(11),
        ADD COLUMN IF NOT EXISTS "accountHolderName" varchar(100)
    `);
    // Free-text specialisation cannot be matched to the branches list, so it is dropped.
    await queryRunner.query(`
      UPDATE "candidate_profiles"
      SET "education" = (
        SELECT COALESCE(
          jsonb_agg((item - 'specialization') || jsonb_build_object('branch', NULL)),
          '[]'::jsonb
        )
        FROM jsonb_array_elements("education") AS item
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "candidate_profiles"
      SET "education" = (
        SELECT COALESCE(
          jsonb_agg((item - 'branch') || jsonb_build_object('specialization', NULL)),
          '[]'::jsonb
        )
        FROM jsonb_array_elements("education") AS item
      )
    `);
    await queryRunner.query(`
      ALTER TABLE "candidate_profiles"
        DROP COLUMN IF EXISTS "aadharNumber",
        DROP COLUMN IF EXISTS "panNumber",
        DROP COLUMN IF EXISTS "passportNumber",
        DROP COLUMN IF EXISTS "drivingLicenseNumber",
        DROP COLUMN IF EXISTS "esicNumber",
        DROP COLUMN IF EXISTS "uanNumber",
        DROP COLUMN IF EXISTS "bankName",
        DROP COLUMN IF EXISTS "accountNumber",
        DROP COLUMN IF EXISTS "ifscCode",
        DROP COLUMN IF EXISTS "accountHolderName"
    `);
  }
}
