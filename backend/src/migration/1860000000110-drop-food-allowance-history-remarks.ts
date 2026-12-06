import { MigrationInterface, QueryRunner } from 'typeorm';

/** Remove the unused `remarks` column from `user_food_allowance_history`. */
export class DropFoodAllowanceHistoryRemarks1860000000110 implements MigrationInterface {
  name = 'DropFoodAllowanceHistoryRemarks1860000000110';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE user_food_allowance_history DROP COLUMN IF EXISTS remarks`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE user_food_allowance_history ADD COLUMN IF NOT EXISTS remarks text NULL`,
    );
  }
}
