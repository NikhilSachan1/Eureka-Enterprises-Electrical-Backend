import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A job opening can accept more than one degree (e.g. B.Tech or Diploma), so the single
 * `qualification` code becomes a `qualifications` list of codes from the `degrees` configuration.
 * An existing value is kept as a one-item list.
 */
export class JobOpeningsMultipleQualifications1870000000005 implements MigrationInterface {
  name = 'JobOpeningsMultipleQualifications1870000000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "job_openings" ADD COLUMN IF NOT EXISTS "qualifications" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `UPDATE "job_openings"
          SET "qualifications" = jsonb_build_array("qualification")
        WHERE "qualification" IS NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "job_openings" DROP COLUMN "qualification"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "job_openings" ADD COLUMN "qualification" varchar(255)`);
    await queryRunner.query(`UPDATE "job_openings" SET "qualification" = "qualifications" ->> 0`);
    await queryRunner.query(`ALTER TABLE "job_openings" DROP COLUMN "qualifications"`);
  }
}
