import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Configurations get an isDeletable flag next to isEditable. Payroll rules are managed on the
 * Payroll Rules page (versions, locks, validation), so the generic Configurations screen may show
 * them but neither edit nor delete them.
 */
export class LockPayrollRulesConfiguration1860000000119 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "configurations"
        ADD COLUMN IF NOT EXISTS "isDeletable" boolean NOT NULL DEFAULT true
    `);
    await queryRunner.query(`
      UPDATE "configurations"
         SET "isEditable" = false,
             "isDeletable" = false,
             description = 'PF, ESIC and salary split rules. Managed on the Payroll Rules page (Payroll > Rules).'
       WHERE key = 'payroll_rules'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "configurations" SET "isEditable" = true WHERE key = 'payroll_rules'`,
    );
    await queryRunner.query(`ALTER TABLE "configurations" DROP COLUMN IF EXISTS "isDeletable"`);
  }
}
