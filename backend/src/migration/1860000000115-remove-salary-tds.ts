import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * TDS is no longer a salary deduction (it was never set: every stored amount was 0). Drops it
 * from salary structures and payroll and from salary change-log snapshots. Invoice / vendor TDS
 * (tds_register_entries, site_invoices) is unrelated and untouched.
 */
export class RemoveSalaryTds1860000000115 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "salary_structures" DROP COLUMN IF EXISTS "tds"`);
    await queryRunner.query(`ALTER TABLE "payroll" DROP COLUMN IF EXISTS "tds"`);
    await queryRunner.query(`
      UPDATE salary_change_logs
         SET "newValues" = "newValues" - 'tds',
             "previousValues" = CASE WHEN "previousValues" IS NULL THEN NULL
                                     ELSE "previousValues" - 'tds' END
       WHERE "newValues" ? 'tds' OR "previousValues" ? 'tds'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "salary_structures" ADD COLUMN IF NOT EXISTS "tds" DECIMAL(12,2) NOT NULL DEFAULT 0
    `);
    await queryRunner.query(`
      ALTER TABLE "payroll" ADD COLUMN IF NOT EXISTS "tds" DECIMAL(12,2) NOT NULL DEFAULT 0
    `);
  }
}
