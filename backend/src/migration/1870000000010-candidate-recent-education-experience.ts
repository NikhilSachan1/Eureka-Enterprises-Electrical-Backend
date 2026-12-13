import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Candidates now give only their most recent degree and most recent job, plus total years of
 * experience (like add-employee's previous experience). Existing lists keep their first entry.
 */
export class CandidateRecentEducationExperience1870000000010 implements MigrationInterface {
  name = 'CandidateRecentEducationExperience1870000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "candidate_profiles"
        ADD COLUMN IF NOT EXISTS "totalExperienceYears" int
    `);
    await queryRunner.query(`
      UPDATE "candidate_profiles"
      SET "education" = jsonb_build_array("education" -> 0)
      WHERE jsonb_array_length("education") > 1
    `);
    await queryRunner.query(`
      UPDATE "candidate_profiles"
      SET "experience" = jsonb_build_array("experience" -> 0)
      WHERE jsonb_array_length("experience") > 1
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Trimmed list entries cannot be restored.
    await queryRunner.query(`
      ALTER TABLE "candidate_profiles" DROP COLUMN IF EXISTS "totalExperienceYears"
    `);
  }
}
