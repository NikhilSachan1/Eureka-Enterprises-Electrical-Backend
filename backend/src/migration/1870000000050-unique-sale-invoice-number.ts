import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sale invoice numbers (EE/26-27/001…) are our own series, so two live sale invoices may not share
 * one. The service already refuses a duplicate with a readable message; this index is the backstop
 * for two saves racing each other. Compared trimmed and case-blind, deleted invoices and blank
 * (draft) numbers left out.
 *
 * Purchase numbers are not indexed: they are only unique per vendor, and existing data already has
 * repeated vendor bills, so that rule is enforced by the service alone.
 */
export class UniqueSaleInvoiceNumber1870000000050 implements MigrationInterface {
  name = 'UniqueSaleInvoiceNumber1870000000050';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_INVOICE_SALE_NUMBER"
         ON site_invoices (UPPER(TRIM("invoiceNumber")))
      WHERE "partyType" = 'SALE' AND "deletedAt" IS NULL AND "invoiceNumber" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_INVOICE_SALE_NUMBER"`);
  }
}
