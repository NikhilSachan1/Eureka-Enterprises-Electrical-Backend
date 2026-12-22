import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One open full and final draft per employee, instead of one settlement ever. An employee who
 * left, rejoined and leaves again gets a new settlement; the closed one stays as history.
 */
export class AllowSettlementAfterRejoin1870000000047 implements MigrationInterface {
  name = 'AllowSettlementAfterRejoin1870000000047';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_FINAL_SETTLEMENT_LIVE"`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_FINAL_SETTLEMENT_LIVE" ON "final_settlements" ("userId")
      WHERE "deletedAt" IS NULL AND status = 'DRAFT'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_FINAL_SETTLEMENT_LIVE"`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_FINAL_SETTLEMENT_LIVE" ON "final_settlements" ("userId")
      WHERE "deletedAt" IS NULL AND status <> 'CANCELLED'
    `);
  }
}
