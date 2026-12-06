import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Payroll kept who approved it, but not who paid or cancelled it (that only went into
 * `updatedBy`, which the next update overwrites). Adds paidBy, cancelledBy and cancelledAt.
 *
 * Existing rows are filled from updatedBy / updatedAt: PAID and CANCELLED are final states,
 * so the last update on those rows is the pay or cancel itself.
 */
export class AddPayrollPaidCancelledBy1860000000127 implements MigrationInterface {
  name = 'AddPayrollPaidCancelledBy1860000000127';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll"
        ADD COLUMN IF NOT EXISTS "paidBy" uuid,
        ADD COLUMN IF NOT EXISTS "cancelledBy" uuid,
        ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP
    `);

    await queryRunner.query(`
      UPDATE "payroll"
         SET "paidBy" = "updatedBy"
       WHERE status = 'PAID' AND "paidBy" IS NULL
    `);

    await queryRunner.query(`
      UPDATE "payroll"
         SET "cancelledBy" = "updatedBy",
             "cancelledAt" = COALESCE("updatedAt", now())
       WHERE status = 'CANCELLED' AND "cancelledAt" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll"
        DROP COLUMN IF EXISTS "cancelledAt",
        DROP COLUMN IF EXISTS "cancelledBy",
        DROP COLUMN IF EXISTS "paidBy"
    `);
  }
}
