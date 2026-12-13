import { MigrationInterface, QueryRunner } from 'typeorm';

/** Candidate personal details match an employee's: father, blood group, emergency contact, address parts. */
export class CandidatePersonalDetails1870000000008 implements MigrationInterface {
  name = 'CandidatePersonalDetails1870000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "candidate_profiles"
        ADD COLUMN IF NOT EXISTS "fatherName" varchar(100),
        ADD COLUMN IF NOT EXISTS "bloodGroup" varchar(20),
        ADD COLUMN IF NOT EXISTS "emergencyContactNumber" varchar(15),
        ADD COLUMN IF NOT EXISTS "houseNumber" varchar(100),
        ADD COLUMN IF NOT EXISTS "streetName" varchar(150),
        ADD COLUMN IF NOT EXISTS "landmark" varchar(150),
        ALTER COLUMN "gender" TYPE varchar(20),
        DROP COLUMN IF EXISTS "addressLine",
        DROP COLUMN IF EXISTS "linkedinUrl",
        DROP COLUMN IF EXISTS "willingToRelocate"
    `);
    // Gender now holds values from the employee genders list (lower case).
    await queryRunner.query(
      `UPDATE "candidate_profiles" SET "gender" = LOWER("gender") WHERE "gender" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "candidate_profiles"
        ADD COLUMN IF NOT EXISTS "addressLine" varchar(255),
        ADD COLUMN IF NOT EXISTS "linkedinUrl" varchar(255),
        ADD COLUMN IF NOT EXISTS "willingToRelocate" boolean,
        DROP COLUMN IF EXISTS "fatherName",
        DROP COLUMN IF EXISTS "bloodGroup",
        DROP COLUMN IF EXISTS "emergencyContactNumber",
        DROP COLUMN IF EXISTS "houseNumber",
        DROP COLUMN IF EXISTS "streetName",
        DROP COLUMN IF EXISTS "landmark"
    `);
  }
}
