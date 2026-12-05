import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Professional tax is not used (never deducted). Removes it everywhere it is stored: the payroll
 * column, the payroll_rules config versions, salary change-log snapshots and the old statutory
 * backup table. Every stored amount was 0, so `down` only restores the empty structure.
 */
export class RemoveProfessionalTax1860000000113 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "payroll" DROP COLUMN IF EXISTS "professionalTax"`);

    await queryRunner.query(`
      UPDATE config_settings cs
         SET value = cs.value::jsonb - 'professionalTax'
        FROM configurations c
       WHERE c.id = cs."configId"
         AND c.key = 'payroll_rules'
         AND cs.value::jsonb ? 'professionalTax'
    `);

    await queryRunner.query(`
      UPDATE salary_change_logs
         SET "newValues" = "newValues" - 'professionalTax',
             "previousValues" = CASE WHEN "previousValues" IS NULL THEN NULL
                                     ELSE "previousValues" - 'professionalTax' END
       WHERE "newValues" ? 'professionalTax' OR "previousValues" ? 'professionalTax'
    `);

    await queryRunner.query(`
      ALTER TABLE IF EXISTS "salary_structures_statutory_backup" DROP COLUMN IF EXISTS "professionalTax"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll"
        ADD COLUMN IF NOT EXISTS "professionalTax" DECIMAL(12,2) NOT NULL DEFAULT 0
    `);
    await queryRunner.query(`
      UPDATE config_settings cs
         SET value = cs.value::jsonb || '{"professionalTax": {"enabled": false, "slabs": []}}'::jsonb
        FROM configurations c
       WHERE c.id = cs."configId" AND c.key = 'payroll_rules'
    `);
  }
}
