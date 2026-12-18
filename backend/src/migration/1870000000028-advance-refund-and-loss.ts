import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Closing the part of a vendor advance that no invoice will ever consume.
 *
 * When work on a PO finishes and the invoices together come to less than the advance, the rest
 * stays open forever. It is closed in one of two ways:
 *  - Refund: the vendor sends the money back. It is a bank transfer in the other direction —
 *    `bank_transfers.direction` = RECEIVED on the vendor side, linked to the advance through the
 *    new `bank_transfers.advancePaymentId`. Like every bank transfer it is final once saved.
 *  - Loss: the money will not come back. No money moves, so it lives in `advance_losses` and
 *    waits for approval.
 *
 * Both add their amount to the advance's `settledAmount` (so every existing
 * "advance balance = amount − settledAmount" stays right) and to the new `recoveredAmount`, which
 * says how much of that was refund / loss rather than invoices.
 *
 * `direction` is the money's way relative to us: PAID (out) or RECEIVED (in). Existing vendor-side
 * transfers are payments (PAID); existing contractor-side ones are receipts (RECEIVED).
 */
export class AdvanceRefundAndLoss1870000000028 implements MigrationInterface {
  name = 'AdvanceRefundAndLoss1870000000028';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── advance_payments ──
    await queryRunner.query(`
      ALTER TABLE "advance_payments"
        ADD COLUMN IF NOT EXISTS "recoveredAmount" numeric(15,2) NOT NULL DEFAULT 0
    `);
    // Safe to re-run over the earlier draft of this feature, which already added these.
    await queryRunner.query(`
      ALTER TABLE "advance_payments" DROP CONSTRAINT IF EXISTS "CHK_advance_payments_recovered_range"
    `);
    await queryRunner.query(`
      ALTER TABLE "advance_payments"
        ADD CONSTRAINT "CHK_advance_payments_recovered_range"
        CHECK ("recoveredAmount" >= 0 AND "recoveredAmount" <= "settledAmount")
    `);

    // ── bank_transfers: direction + refund link ──
    await queryRunner.query(`
      ALTER TABLE "bank_transfers"
        ADD COLUMN IF NOT EXISTS "direction" varchar(10) NOT NULL DEFAULT 'PAID'
    `);
    await queryRunner.query(`
      UPDATE "bank_transfers" SET "direction" = 'RECEIVED' WHERE "partyType" = 'SALE'
    `);
    await queryRunner.query(`
      ALTER TABLE "bank_transfers" DROP CONSTRAINT IF EXISTS "CHK_bank_transfers_direction"
    `);
    await queryRunner.query(`
      ALTER TABLE "bank_transfers"
        ADD CONSTRAINT "CHK_bank_transfers_direction" CHECK ("direction" IN ('PAID', 'RECEIVED'))
    `);
    await queryRunner.query(`
      ALTER TABLE "bank_transfers" ADD COLUMN IF NOT EXISTS "advancePaymentId" uuid NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "bank_transfers" DROP CONSTRAINT IF EXISTS "FK_bank_transfers_advancePayment"
    `);
    await queryRunner.query(`
      ALTER TABLE "bank_transfers"
        ADD CONSTRAINT "FK_bank_transfers_advancePayment" FOREIGN KEY ("advancePaymentId")
        REFERENCES "advance_payments"("id")
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_BANK_TRANSFER_ADVANCE_PAYMENT" ON "bank_transfers" ("advancePaymentId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_BANK_TRANSFER_DIRECTION" ON "bank_transfers" ("direction")`,
    );

    // ── advance_losses ──
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "advance_losses" (
        "id"               uuid NOT NULL DEFAULT uuid_generate_v4(),
        "advancePaymentId" uuid NOT NULL,
        "poId"             uuid NOT NULL,
        "siteId"           uuid NOT NULL,
        "vendorId"         uuid NOT NULL,
        "lossDate"         date NOT NULL,
        "amount"           numeric(15,2) NOT NULL,
        "fileKey"          varchar(500) NULL,
        "fileName"         varchar(255) NULL,
        "remarks"          text NOT NULL,
        "approvalStatus"   varchar(20) NOT NULL DEFAULT 'PENDING',
        "approvalBy"       uuid NULL,
        "approvalAt"       timestamp NULL,
        "rejectionReason"  text NULL,
        "createdBy"        uuid NULL,
        "updatedBy"        uuid NULL,
        "deletedBy"        uuid NULL,
        "createdAt"        timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"        timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"        timestamp NULL,
        CONSTRAINT "PK_advance_losses" PRIMARY KEY ("id"),
        CONSTRAINT "FK_advance_losses_advance"  FOREIGN KEY ("advancePaymentId") REFERENCES "advance_payments"("id"),
        CONSTRAINT "FK_advance_losses_po"       FOREIGN KEY ("poId")             REFERENCES "purchase_orders"("id"),
        CONSTRAINT "FK_advance_losses_site"     FOREIGN KEY ("siteId")           REFERENCES "sites"("id"),
        CONSTRAINT "FK_advance_losses_vendor"   FOREIGN KEY ("vendorId")         REFERENCES "vendors"("id"),
        CONSTRAINT "FK_advance_losses_approver" FOREIGN KEY ("approvalBy")       REFERENCES "users"("id"),
        CONSTRAINT "CHK_advance_losses_amount_positive" CHECK ("amount" > 0)
      )
    `);
    for (const col of [
      'advancePaymentId',
      'poId',
      'siteId',
      'vendorId',
      'approvalStatus',
      'lossDate',
    ]) {
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "IDX_ADVANCE_LOSSES_${col}" ON "advance_losses" ("${col}")`,
      );
    }
    await queryRunner.query(`
      COMMENT ON TABLE "advance_losses" IS
        'Vendor advance money that will not come back, closed as a loss (project cost). Approved rows are counted in advance_payments.settledAmount and recoveredAmount.'
    `);

    await this.moveDraftRecoveries(queryRunner);
  }

  /**
   * The earlier draft of this feature kept refunds and write-offs in "advance_recoveries". Where
   * that table exists: write-offs move to advance_losses as they are (their approved amounts stay
   * in settledAmount / recoveredAmount); approved refunds are taken back out of the advance, since
   * a refund is now a bank transfer and is recorded again from Close Balance. Then the table goes.
   */
  private async moveDraftRecoveries(queryRunner: QueryRunner): Promise<void> {
    const [{ exists }] = await queryRunner.query(
      `SELECT to_regclass('public.advance_recoveries') IS NOT NULL AS "exists"`,
    );
    if (!exists) return;

    await queryRunner.query(`
      INSERT INTO "advance_losses" (
        "id", "advancePaymentId", "poId", "siteId", "vendorId", "lossDate", "amount",
        "fileKey", "fileName", "remarks", "approvalStatus", "approvalBy", "approvalAt",
        "rejectionReason", "createdBy", "createdAt", "updatedAt"
      )
      SELECT r."id", r."advancePaymentId", r."poId", r."siteId", r."vendorId", r."recoveryDate",
             r."amount", r."fileKey", r."fileName",
             COALESCE(NULLIF(TRIM(r."remarks"), ''), 'Advance write-off'),
             r."approvalStatus", r."approvalBy", r."approvalAt", r."rejectionReason",
             r."createdBy", r."createdAt", r."updatedAt"
        FROM "advance_recoveries" r
       WHERE r."recoveryType" = 'WRITE_OFF' AND r."deletedAt" IS NULL
      ON CONFLICT ("id") DO NOTHING
    `);
    await queryRunner.query(`
      UPDATE "advance_payments" ap
         SET "settledAmount"   = ap."settledAmount" - x.total,
             "recoveredAmount" = ap."recoveredAmount" - x.total
        FROM (
          SELECT "advancePaymentId", SUM("amount") AS total
            FROM "advance_recoveries"
           WHERE "recoveryType" = 'REFUND' AND "approvalStatus" = 'APPROVED'
             AND "deletedAt" IS NULL
           GROUP BY "advancePaymentId"
        ) x
       WHERE ap."id" = x."advancePaymentId"
    `);
    await queryRunner.query(`DROP TABLE "advance_recoveries"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Refunds go with the column that marks them; take refunds and losses back out of settledAmount.
    await queryRunner.query(`
      UPDATE "advance_payments"
         SET "settledAmount" = GREATEST("settledAmount" - "recoveredAmount", 0)
       WHERE "recoveredAmount" > 0
    `);
    await queryRunner.query(
      `DELETE FROM "bank_transfers" WHERE "partyType" = 'PURCHASE' AND "direction" = 'RECEIVED'`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "advance_losses"`);

    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_BANK_TRANSFER_DIRECTION"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_BANK_TRANSFER_ADVANCE_PAYMENT"`);
    await queryRunner.query(
      `ALTER TABLE "bank_transfers" DROP CONSTRAINT IF EXISTS "FK_bank_transfers_advancePayment"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_transfers" DROP COLUMN IF EXISTS "advancePaymentId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_transfers" DROP CONSTRAINT IF EXISTS "CHK_bank_transfers_direction"`,
    );
    await queryRunner.query(`ALTER TABLE "bank_transfers" DROP COLUMN IF EXISTS "direction"`);

    await queryRunner.query(
      `ALTER TABLE "advance_payments" DROP CONSTRAINT IF EXISTS "CHK_advance_payments_recovered_range"`,
    );
    await queryRunner.query(
      `ALTER TABLE "advance_payments" DROP COLUMN IF EXISTS "recoveredAmount"`,
    );
  }
}
