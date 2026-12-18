import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * chk_bank_transfer_party let a vendor-side (PURCHASE) transfer exist only with a book payment.
 * An advance refund is vendor money coming back: no book payment and no invoice, only the
 * advance it belongs to. Adds that third shape; the two existing ones stay as they were.
 * Set on the partitioned parent, so every partition gets it.
 */
export class BankTransferPartyAllowsAdvanceRefund1870000000029 implements MigrationInterface {
  name = 'BankTransferPartyAllowsAdvanceRefund1870000000029';

  public async up(queryRunner: QueryRunner): Promise<void> {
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
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Refund rows do not fit the old rule; the previous migration's down removes them anyway.
    await queryRunner.query(
      `DELETE FROM "bank_transfers" WHERE "partyType" = 'PURCHASE' AND "direction" = 'RECEIVED'`,
    );
    await queryRunner.query(
      `ALTER TABLE "bank_transfers" DROP CONSTRAINT IF EXISTS "chk_bank_transfer_party"`,
    );
    await queryRunner.query(`
      ALTER TABLE "bank_transfers"
      ADD CONSTRAINT "chk_bank_transfer_party" CHECK (
        ("partyType" = 'SALE' AND "invoiceId" IS NOT NULL AND "bookPaymentId" IS NULL
          AND "contractorId" IS NOT NULL AND "vendorId" IS NULL)
        OR ("partyType" = 'PURCHASE' AND "bookPaymentId" IS NOT NULL AND "invoiceId" IS NULL
          AND "vendorId" IS NOT NULL AND "contractorId" IS NULL)
      )
    `);
  }
}
