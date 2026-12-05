import { MigrationInterface, QueryRunner } from 'typeorm';

/** The company food allowance is set on the Food Allowance page, not the Configurations screen. */
export class LockFoodAllowanceConfiguration1860000000120 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "configurations"
         SET "isEditable" = false,
             "isDeletable" = false,
             description = 'Company monthly food allowance. Managed on the Food Allowance page (Employees > Food Allowance).'
       WHERE key = 'food_allowance'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "configurations" SET "isEditable" = true, "isDeletable" = true WHERE key = 'food_allowance'`,
    );
  }
}
