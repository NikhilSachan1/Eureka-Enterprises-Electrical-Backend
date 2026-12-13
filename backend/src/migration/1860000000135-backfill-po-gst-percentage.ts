import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fills purchase_orders."gstPercentage" where it is NULL. Rows got there because the column was
 * added as NULL with no backfill, and because editing a system-generated PO at 0% GST saved NULL
 * (`gstPct || null`). The rate is worked out from the stored amounts: gstAmount / taxableAmount.
 * A PO with no taxable amount gets 0.
 */
export class BackfillPoGstPercentage1860000000135 implements MigrationInterface {
  name = 'BackfillPoGstPercentage1860000000135';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE purchase_orders
         SET "gstPercentage" = CASE
               WHEN "taxableAmount" > 0 THEN LEAST(ROUND(("gstAmount" / "taxableAmount") * 100, 2), 100)
               ELSE 0
             END
       WHERE "gstPercentage" IS NULL
    `);
  }

  public async down(): Promise<void> {
    // Not reversible: the backfilled rows can't be told apart from rates entered by users.
  }
}
