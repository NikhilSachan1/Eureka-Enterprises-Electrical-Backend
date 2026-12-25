import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each bank question gets a level (Basic, Intermediate or Advanced); questions already in the bank
 * become Basic and HR can change them. A test keeps the levels HR picked when sending it; tests
 * sent before this have none.
 */
export class AddMcqQuestionLevel1870000000052 implements MigrationInterface {
  name = 'AddMcqQuestionLevel1870000000052';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "mcq_questions" ADD COLUMN IF NOT EXISTS "level" varchar(20) NOT NULL DEFAULT 'BASIC'`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_MCQ_QUESTION_LEVEL" ON "mcq_questions" ("level")`,
    );
    await queryRunner.query(
      `ALTER TABLE "application_tests" ADD COLUMN IF NOT EXISTS "levels" jsonb NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "application_tests" DROP COLUMN IF EXISTS "levels"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_MCQ_QUESTION_LEVEL"`);
    await queryRunner.query(`ALTER TABLE "mcq_questions" DROP COLUMN IF EXISTS "level"`);
  }
}
