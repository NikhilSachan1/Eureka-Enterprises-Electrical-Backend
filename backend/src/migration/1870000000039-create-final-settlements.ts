import { MigrationInterface, QueryRunner } from 'typeorm';

/** Full and final settlements: one per leaving employee, drafted, approved and paid. */
export class CreateFinalSettlements1870000000039 implements MigrationInterface {
  name = 'CreateFinalSettlements1870000000039';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "final_settlements" (
        "id"                 uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId"             uuid NOT NULL,
        "status"             varchar(20) NOT NULL DEFAULT 'DRAFT',
        "exitType"           varchar(20) NOT NULL,
        "resignationId"      uuid,
        "exitNote"           text,
        "lastWorkingDate"    date NOT NULL,
        "netAmount"          decimal(12,2) NOT NULL DEFAULT 0,
        "calculation"        jsonb NOT NULL,
        "clearance"          jsonb,
        "approvedAt"         timestamp,
        "approvedBy"         uuid,
        "paidAt"             timestamp,
        "paidBy"             uuid,
        "paidFromAccountId"  uuid,
        "paidOn"             date,
        "relievingLetterKey" varchar(500),
        "events"             jsonb NOT NULL DEFAULT '[]',
        "createdBy"          uuid,
        "updatedBy"          uuid,
        "deletedBy"          uuid,
        "createdAt"          timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"          timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"          timestamp,
        CONSTRAINT "PK_final_settlements" PRIMARY KEY ("id"),
        CONSTRAINT "FK_final_settlements_user" FOREIGN KEY ("userId")
          REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_final_settlements_resignation" FOREIGN KEY ("resignationId")
          REFERENCES "resignations"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_FINAL_SETTLEMENT_USER" ON "final_settlements" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_FINAL_SETTLEMENT_STATUS" ON "final_settlements" ("status")`,
    );
    // One settlement per employee; cancelled drafts stay as history.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_FINAL_SETTLEMENT_LIVE" ON "final_settlements" ("userId")
      WHERE "deletedAt" IS NULL AND status <> 'CANCELLED'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "final_settlements"`);
  }
}
