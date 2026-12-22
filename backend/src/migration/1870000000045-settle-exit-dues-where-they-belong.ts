import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A settlement is no longer approved and paid as one amount: the salary is paid through payroll,
 * the rest through the expense and fuel ledgers, and the settlement is then closed.
 */
export class SettleExitDuesWhereTheyBelong1870000000045 implements MigrationInterface {
  name = 'SettleExitDuesWhereTheyBelong1870000000045';

  private readonly permissions = [
    {
      from: 'final-settlement.approve',
      to: 'final-settlement.close',
      label: 'Close Full and Final Settlements',
      description: 'Close a settlement once everything is settled, and archive the employee',
    },
    {
      from: 'final-settlement.pay',
      to: 'final-settlement.pay',
      label: 'Settle Full and Final Dues',
      description:
        'Add leave and notice to the expense ledger, and settle the expense and fuel ledgers',
    },
    {
      from: 'final-settlement.manage',
      to: 'final-settlement.manage',
      label: 'Prepare Full and Final Settlements',
      description: 'Start or cancel a settlement',
    },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "final_settlements"
        ADD COLUMN IF NOT EXISTS "closedAt" timestamp,
        ADD COLUMN IF NOT EXISTS "closedBy" uuid
    `);
    await queryRunner.query(`
      UPDATE "final_settlements"
         SET status = 'CLOSED', "closedAt" = "paidAt", "closedBy" = "paidBy"
       WHERE status = 'PAID'
    `);
    // The history keeps its steps, under the names that are left.
    await queryRunner.query(`
      UPDATE "final_settlements"
         SET events = REPLACE(
               REPLACE(events::text, '"kind": "APPROVED"', '"kind": "RECALCULATED"'),
               '"kind": "PAID"', '"kind": "CLOSED"')::jsonb
       WHERE events::text ~ '"kind": "(APPROVED|PAID)"'
    `);
    await queryRunner.query(`
      ALTER TABLE "final_settlements"
        DROP COLUMN IF EXISTS "approvedAt",
        DROP COLUMN IF EXISTS "approvedBy",
        DROP COLUMN IF EXISTS "paidAt",
        DROP COLUMN IF EXISTS "paidBy",
        DROP COLUMN IF EXISTS "paidFromAccountId",
        DROP COLUMN IF EXISTS "paidOn"
    `);
    for (const { from, to, label, description } of this.permissions) {
      await queryRunner.query(
        `UPDATE permissions SET name = $2, label = $3, description = $4 WHERE name = $1`,
        [from, to, label, description],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE permissions SET name = 'final-settlement.approve' WHERE name = 'final-settlement.close'`,
    );
    await queryRunner.query(`
      ALTER TABLE "final_settlements"
        ADD COLUMN IF NOT EXISTS "approvedAt" timestamp,
        ADD COLUMN IF NOT EXISTS "approvedBy" uuid,
        ADD COLUMN IF NOT EXISTS "paidAt" timestamp,
        ADD COLUMN IF NOT EXISTS "paidBy" uuid,
        ADD COLUMN IF NOT EXISTS "paidFromAccountId" uuid,
        ADD COLUMN IF NOT EXISTS "paidOn" date
    `);
    await queryRunner.query(`
      UPDATE "final_settlements"
         SET status = 'PAID', "paidAt" = "closedAt", "paidBy" = "closedBy"
       WHERE status = 'CLOSED'
    `);
    await queryRunner.query(`
      ALTER TABLE "final_settlements"
        DROP COLUMN IF EXISTS "closedAt",
        DROP COLUMN IF EXISTS "closedBy"
    `);
  }
}
