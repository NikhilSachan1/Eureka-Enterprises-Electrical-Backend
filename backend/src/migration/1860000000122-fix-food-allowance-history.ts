import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Daily food credits read user_food_allowance_history first and fall back to the company amount
 * only when the row in force has no amount. Two data problems broke that:
 *
 * 1. The back-fill of migration 107 copied 9000 into the open row of employees who follow the
 *    company amount (users."foodAllowanceMonthly" IS NULL), so they would keep 9000 when the
 *    company amount changes. Their open row gets no amount (= company amount). Credits already
 *    posted are not touched, and the company amount was 9000 while those rows were open.
 * 2. Employees added with their own amount got no history row, so credits used the company
 *    amount. They get an open row with their amount from today.
 */
export class FixFoodAllowanceHistory1860000000122 implements MigrationInterface {
  name = 'FixFoodAllowanceHistory1860000000122';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE user_food_allowance_history h
         SET amount = NULL
        FROM users u
       WHERE u.id = h."userId"
         AND h."effectiveTo" IS NULL
         AND h.amount IS NOT NULL
         AND u."foodAllowanceMonthly" IS NULL
    `);

    await queryRunner.query(`
      INSERT INTO user_food_allowance_history
        ("userId", amount, "effectiveFrom", "effectiveTo", "changedBy", "changedAt")
      SELECT u.id, u."foodAllowanceMonthly", (now() AT TIME ZONE 'Asia/Kolkata')::date, NULL,
             COALESCE(u."updatedBy", u."createdBy"), now()
        FROM users u
       WHERE u."deletedAt" IS NULL
         AND u."foodAllowanceMonthly" IS NOT NULL
         AND COALESCE(u."updatedBy", u."createdBy") IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM user_food_allowance_history h
            WHERE h."userId" = u.id AND h."effectiveTo" IS NULL
         )
    `);
  }

  public async down(): Promise<void> {
    // Data fix: the old values were wrong, nothing to restore.
  }
}
