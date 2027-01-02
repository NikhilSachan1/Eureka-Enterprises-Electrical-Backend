import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Contractor advance: money a contractor pays us against a SALE PO before we invoice it — the
 * mirror of the vendor advance, kept in the same tables with a `partyType`.
 *
 *  - advance_payments / advance_losses get `partyType` (SALE | PURCHASE) and `contractorId`;
 *    `vendorId` becomes nullable. Every existing row is a vendor advance (PURCHASE). A CHECK keeps
 *    exactly one party, like bank_transfers.
 *  - A contractor advance has no book payment. The money arrives as a SALE bank transfer RECEIVED
 *    linked to the advance; money we give back is a SALE bank transfer PAID linked to it (refund).
 *    chk_bank_transfer_party gets that fourth shape.
 *  - An `advance_losses` row on the SALE side is a balance we keep ("retained"): it waits for
 *    approval like a vendor loss and closes the advance the same way.
 */
export class ContractorAdvance1870000000054 implements MigrationInterface {
  name = 'ContractorAdvance1870000000054';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['advance_payments', 'advance_losses']) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "partyType" varchar(20) NOT NULL DEFAULT 'PURCHASE'`,
      );
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "contractorId" uuid NULL`,
      );
      await queryRunner.query(`ALTER TABLE "${table}" ALTER COLUMN "vendorId" DROP NOT NULL`);
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "FK_${table}_contractor"`,
      );
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD CONSTRAINT "FK_${table}_contractor"
           FOREIGN KEY ("contractorId") REFERENCES "contractors"("id")`,
      );
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "CHK_${table}_party"`,
      );
      await queryRunner.query(`
        ALTER TABLE "${table}" ADD CONSTRAINT "CHK_${table}_party" CHECK (
          ("partyType" = 'PURCHASE' AND "vendorId" IS NOT NULL AND "contractorId" IS NULL)
          OR ("partyType" = 'SALE' AND "contractorId" IS NOT NULL AND "vendorId" IS NULL)
        )
      `);
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "IDX_${table.toUpperCase()}_partyType" ON "${table}" ("partyType")`,
      );
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "IDX_${table.toUpperCase()}_contractorId" ON "${table}" ("contractorId")`,
      );
    }

    await queryRunner.query(
      `ALTER TABLE "bank_transfers" DROP CONSTRAINT IF EXISTS "chk_bank_transfer_party"`,
    );
    await queryRunner.query(`
      ALTER TABLE "bank_transfers"
      ADD CONSTRAINT "chk_bank_transfer_party" CHECK (
        ("partyType" = 'SALE' AND "invoiceId" IS NOT NULL AND "bookPaymentId" IS NULL
          AND "contractorId" IS NOT NULL AND "vendorId" IS NULL)
        OR ("partyType" = 'PURCHASE' AND "direction" = 'PAID' AND "bookPaymentId" IS NOT NULL
          AND "invoiceId" IS NULL AND "vendorId" IS NOT NULL AND "contractorId" IS NULL)
        OR ("partyType" = 'PURCHASE' AND "direction" = 'RECEIVED' AND "advancePaymentId" IS NOT NULL
          AND "bookPaymentId" IS NULL AND "invoiceId" IS NULL
          AND "vendorId" IS NOT NULL AND "contractorId" IS NULL)
        OR ("partyType" = 'SALE' AND "advancePaymentId" IS NOT NULL
          AND "bookPaymentId" IS NULL AND "invoiceId" IS NULL
          AND "contractorId" IS NOT NULL AND "vendorId" IS NULL)
      )
    `);

    await queryRunner.query(`
      COMMENT ON TABLE "advance_payments" IS
        'Money paid to a vendor (PURCHASE) or received from a contractor (SALE) against a PO before it is invoiced. Settled against invoices of the same PO (advance_settlements). No tax split; nothing enters the GST register.'
    `);
    await queryRunner.query(`
      COMMENT ON TABLE "advance_losses" IS
        'Advance balance closed without an invoice: a vendor advance that will not come back (loss, PURCHASE) or a contractor advance we keep (retained, SALE). Approved rows are counted in advance_payments.settledAmount and recoveredAmount.'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Contractor rows do not fit the vendor-only shapes; they go with the feature.
    await queryRunner.query(
      `DELETE FROM "bank_transfers" WHERE "partyType" = 'SALE' AND "advancePaymentId" IS NOT NULL`,
    );
    await queryRunner.query(`DELETE FROM "advance_losses" WHERE "partyType" = 'SALE'`);
    await queryRunner.query(`
      DELETE FROM "advance_settlements"
       WHERE "advancePaymentId" IN (SELECT id FROM "advance_payments" WHERE "partyType" = 'SALE')
    `);
    await queryRunner.query(`DELETE FROM "advance_payments" WHERE "partyType" = 'SALE'`);

    await queryRunner.query(
      `ALTER TABLE "bank_transfers" DROP CONSTRAINT IF EXISTS "chk_bank_transfer_party"`,
    );
    await queryRunner.query(`
      ALTER TABLE "bank_transfers"
      ADD CONSTRAINT "chk_bank_transfer_party" CHECK (
        ("partyType" = 'SALE' AND "invoiceId" IS NOT NULL AND "bookPaymentId" IS NULL
          AND "contractorId" IS NOT NULL AND "vendorId" IS NULL)
        OR ("partyType" = 'PURCHASE' AND "direction" = 'PAID' AND "bookPaymentId" IS NOT NULL
          AND "invoiceId" IS NULL AND "vendorId" IS NOT NULL AND "contractorId" IS NULL)
        OR ("partyType" = 'PURCHASE' AND "direction" = 'RECEIVED' AND "advancePaymentId" IS NOT NULL
          AND "bookPaymentId" IS NULL AND "invoiceId" IS NULL
          AND "vendorId" IS NOT NULL AND "contractorId" IS NULL)
      )
    `);

    for (const table of ['advance_payments', 'advance_losses']) {
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_${table.toUpperCase()}_contractorId"`);
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_${table.toUpperCase()}_partyType"`);
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "CHK_${table}_party"`,
      );
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "FK_${table}_contractor"`,
      );
      await queryRunner.query(`ALTER TABLE "${table}" ALTER COLUMN "vendorId" SET NOT NULL`);
      await queryRunner.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "contractorId"`);
      await queryRunner.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "partyType"`);
    }
  }
}
