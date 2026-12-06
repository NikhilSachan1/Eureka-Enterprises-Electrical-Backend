import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Correcting payment details after a payment is recorded.
 *
 * payment_sheet_items."settlementEntryId": the expense / fuel credit entry a paid line was
 * written to, so its UTR / date / account can be corrected later. Lines paid before this are
 * linked by their sheet number in the entry's description + user + amount + UTR, only where
 * exactly one entry matches.
 *
 * No new permission: whoever can record a payment (payroll.paid / payment-sheets.item-pay)
 * can also correct it.
 */
export class PaymentCorrection1860000000131 implements MigrationInterface {
  name = 'PaymentCorrection1860000000131';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payment_sheet_items" ADD COLUMN IF NOT EXISTS "settlementEntryId" uuid
    `);

    for (const [sourceType, table, amountColumn] of [
      ['EXPENSE', 'expenses', 'amount'],
      ['FUEL_EXPENSE', 'fuel_expenses', 'fuelAmount'],
    ]) {
      await queryRunner.query(
        `
        UPDATE "payment_sheet_items" i
        SET "settlementEntryId" = m."entryId"
        FROM (
          SELECT i2."id" AS "itemId", MIN(x."id"::text)::uuid AS "entryId"
          FROM "payment_sheet_items" i2
          JOIN "payment_sheets" s ON s."id" = i2."paymentSheetId"
          JOIN "${table}" x
            ON x."userId" = i2."userId"
           AND x."transactionType" = 'credit'
           AND x."deletedAt" IS NULL
           AND x."${amountColumn}"::numeric = i2."paidAmount"::numeric
           AND x."description" LIKE '%' || s."sheetNumber" || '%'
           AND x."transactionId" IS NOT DISTINCT FROM i2."utrNumber"
          WHERE i2."sourceType" = $1
            AND i2."itemStatus" = 'PAID'
            AND i2."settlementEntryId" IS NULL
          GROUP BY i2."id"
          HAVING COUNT(*) = 1
        ) m
        WHERE i."id" = m."itemId"
        `,
        [sourceType],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payment_sheet_items" DROP COLUMN IF EXISTS "settlementEntryId"`,
    );
  }
}
