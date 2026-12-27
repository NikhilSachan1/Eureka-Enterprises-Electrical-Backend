import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * TDS Bank Account: a system company bank account that every TDS movement goes through.
 *
 *  - company_bank_accounts gets `isTdsAccount`; one such account is created with a fixed id
 *    (TDS_BANK_ACCOUNT_ID). It cannot be edited, deactivated, made default or deleted, and is not
 *    offered as a "paid from" account for ordinary payments.
 *  - tds_register_entries gets `tdsAccountId` (TDS deducted by us from a vendor, or deducted from us
 *    by a client) and tds_payments gets `paidFromAccountId` (the challan deposited with the
 *    government). Both point at the TDS account; every existing row is moved to it.
 *  - Party ledgers no longer post a TDS journal: TDS never reaches the bank, it is tracked in
 *    26AS / 26Q, so a bill counts in the ledger at its net value (basic + GST − TDS).
 */
export class TdsBankAccount1870000000056 implements MigrationInterface {
  name = 'TdsBankAccount1870000000056';

  private static readonly TDS_ACCOUNT_ID = 'd5000000-0000-4000-8000-000000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const id = TdsBankAccount1870000000056.TDS_ACCOUNT_ID;

    await queryRunner.query(
      `ALTER TABLE "company_bank_accounts" ADD COLUMN IF NOT EXISTS "isTdsAccount" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_COMPANY_BANK_ACCOUNT_TDS"
         ON "company_bank_accounts" ("isTdsAccount")
         WHERE "isTdsAccount" = true AND "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `INSERT INTO "company_bank_accounts"
         ("id", "accountName", "accountHolderName", "bankName", "accountNumber", "ifscCode",
          "branchName", "isActive", "isDefault", "isTdsAccount", "remarks")
       SELECT $1, 'TDS Bank Account', 'TDS Bank Account', 'TDS', 'TDS', 'TDS', NULL,
              true, false, true,
              'System account: every TDS deducted, received and deposited (challan) goes through it.'
        WHERE NOT EXISTS (SELECT 1 FROM "company_bank_accounts" WHERE "id" = $1)`,
      [id],
    );

    await queryRunner.query(
      `ALTER TABLE "tds_register_entries" ADD COLUMN IF NOT EXISTS "tdsAccountId" uuid NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "tds_register_entries" DROP CONSTRAINT IF EXISTS "FK_tds_register_entries_tdsAccount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tds_register_entries" ADD CONSTRAINT "FK_tds_register_entries_tdsAccount"
         FOREIGN KEY ("tdsAccountId") REFERENCES "company_bank_accounts"("id")`,
    );
    await queryRunner.query(`UPDATE "tds_register_entries" SET "tdsAccountId" = $1`, [id]);

    await queryRunner.query(
      `ALTER TABLE "tds_payments" ADD COLUMN IF NOT EXISTS "paidFromAccountId" uuid NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "tds_payments" DROP CONSTRAINT IF EXISTS "FK_tds_payments_paidFromAccount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tds_payments" ADD CONSTRAINT "FK_tds_payments_paidFromAccount"
         FOREIGN KEY ("paidFromAccountId") REFERENCES "company_bank_accounts"("id")`,
    );
    await queryRunner.query(`UPDATE "tds_payments" SET "paidFromAccountId" = $1`, [id]);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tds_payments" DROP CONSTRAINT IF EXISTS "FK_tds_payments_paidFromAccount"`,
    );
    await queryRunner.query(`ALTER TABLE "tds_payments" DROP COLUMN IF EXISTS "paidFromAccountId"`);
    await queryRunner.query(
      `ALTER TABLE "tds_register_entries" DROP CONSTRAINT IF EXISTS "FK_tds_register_entries_tdsAccount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tds_register_entries" DROP COLUMN IF EXISTS "tdsAccountId"`,
    );
    await queryRunner.query(`DELETE FROM "company_bank_accounts" WHERE "isTdsAccount" = true`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_COMPANY_BANK_ACCOUNT_TDS"`);
    await queryRunner.query(
      `ALTER TABLE "company_bank_accounts" DROP COLUMN IF EXISTS "isTdsAccount"`,
    );
  }
}
