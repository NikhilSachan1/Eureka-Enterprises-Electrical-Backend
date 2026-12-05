import { MigrationInterface, QueryRunner } from 'typeorm';

/** The split the salary form used until now (gross ≤ ₹30,000: 70/15/15, above: 50/25/25). */
const SALARY_SPLIT = {
  slabs: [
    { upTo: 30000, basicPercent: 70, hraPercent: 15, specialAllowancePercent: 15 },
    { upTo: null, basicPercent: 50, hraPercent: 25, specialAllowancePercent: 25 },
  ],
};

/** Adds the Basic / HRA / Special split to every payroll_rules version that does not have one. */
export class AddPayrollSalarySplitRule1860000000114 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = cs.value::jsonb || jsonb_build_object('salarySplit', $1::jsonb)
         FROM configurations c
        WHERE c.id = cs."configId"
          AND c.key = 'payroll_rules'
          AND NOT (cs.value::jsonb ? 'salarySplit')`,
      [JSON.stringify(SALARY_SPLIT)],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE config_settings cs
         SET value = cs.value::jsonb - 'salarySplit'
        FROM configurations c
       WHERE c.id = cs."configId" AND c.key = 'payroll_rules'
    `);
  }
}
