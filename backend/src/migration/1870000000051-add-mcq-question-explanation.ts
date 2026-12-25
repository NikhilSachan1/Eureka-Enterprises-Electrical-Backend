import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An optional note on each bank question saying why the correct option is correct. It is copied
 * into a test when the test is sent, and shown with the answers once the test is submitted.
 */
export class AddMcqQuestionExplanation1870000000051 implements MigrationInterface {
  name = 'AddMcqQuestionExplanation1870000000051';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "mcq_questions" ADD COLUMN IF NOT EXISTS "explanation" text NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "mcq_questions" DROP COLUMN IF EXISTS "explanation"`);
  }
}
