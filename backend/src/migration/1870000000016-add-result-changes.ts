import { MigrationInterface, QueryRunner } from 'typeorm';

/** Keeps every correction of a test or interview result: from, to, why, who and when. */
export class AddResultChanges1870000000016 implements MigrationInterface {
  name = 'AddResultChanges1870000000016';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "application_tests" ADD COLUMN IF NOT EXISTS "resultChanges" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "application_interviews" ADD COLUMN IF NOT EXISTS "resultChanges" jsonb NOT NULL DEFAULT '[]'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "application_interviews" DROP COLUMN IF EXISTS "resultChanges"`,
    );
    await queryRunner.query(
      `ALTER TABLE "application_tests" DROP COLUMN IF EXISTS "resultChanges"`,
    );
  }
}
