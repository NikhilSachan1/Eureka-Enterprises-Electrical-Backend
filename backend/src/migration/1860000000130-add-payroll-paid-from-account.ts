import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * When a payroll is marked paid, keep which company bank account it was paid from and the
 * date it was paid on (the date the money went out, not the day it was recorded: paidAt).
 * Both stay empty for payroll paid before this.
 */
export class AddPayrollPaidFromAccount1860000000130 implements MigrationInterface {
  name = 'AddPayrollPaidFromAccount1860000000130';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll"
        ADD COLUMN IF NOT EXISTS "paidFromAccountId" uuid,
        ADD COLUMN IF NOT EXISTS "paidOn" date
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll"
        DROP COLUMN IF EXISTS "paidOn",
        DROP COLUMN IF EXISTS "paidFromAccountId"
    `);
  }
}
