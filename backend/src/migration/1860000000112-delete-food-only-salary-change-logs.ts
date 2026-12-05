import { MigrationInterface, QueryRunner } from 'typeorm';

const PAY_FIELDS = [
  'basic',
  'hra',
  'conveyanceAllowance',
  'medicalAllowance',
  'specialAllowance',
  'tds',
];

/**
 * Food allowance moved off the salary structure, so the change-log entries that only changed
 * foodAllowance (₹8,400 → ₹9,000 in May 2026) are removed. The structure's initial entry then
 * becomes its latest, i.e. "Current" in revision history. Removed rows are kept in a backup
 * table so `down` can restore them.
 */
export class DeleteFoodOnlySalaryChangeLogs1860000000112 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    const samePay = PAY_FIELDS.map(
      (f) =>
        `NULLIF(cl."previousValues"->>'${f}', '')::numeric IS NOT DISTINCT FROM NULLIF(cl."newValues"->>'${f}', '')::numeric`,
    ).join(' AND ');

    const foodOnly = `
      cl."changeType" = 'UPDATE'
      AND cl."previousValues" IS NOT NULL
      AND ${samePay}
      AND (cl."previousValues"->>'pfApplicable') IS NOT DISTINCT FROM (cl."newValues"->>'pfApplicable')
      AND NULLIF(cl."previousValues"->>'foodAllowance', '')::numeric
          IS DISTINCT FROM NULLIF(cl."newValues"->>'foodAllowance', '')::numeric
    `;

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "salary_change_logs_food_only_backup"
        (LIKE "salary_change_logs" INCLUDING DEFAULTS)
    `);
    await queryRunner.query(`
      INSERT INTO "salary_change_logs_food_only_backup"
      SELECT cl.* FROM "salary_change_logs" cl
       WHERE ${foodOnly}
         AND NOT EXISTS (SELECT 1 FROM "salary_change_logs_food_only_backup" b WHERE b.id = cl.id)
    `);
    await queryRunner.query(`DELETE FROM "salary_change_logs" cl WHERE ${foodOnly}`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "salary_change_logs"
      SELECT b.* FROM "salary_change_logs_food_only_backup" b
       WHERE NOT EXISTS (SELECT 1 FROM "salary_change_logs" cl WHERE cl.id = b.id)
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS "salary_change_logs_food_only_backup"`);
  }
}
