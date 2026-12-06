import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPayrollManualOverrides1860000000108 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll"
        ADD COLUMN IF NOT EXISTS "manualOverrides" JSONB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll" DROP COLUMN IF EXISTS "manualOverrides"
    `);
  }
}
