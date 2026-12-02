import { Logger } from '@nestjs/common';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Client request: every Modpro bill carries IGST, not CGST + SGST.
 *
 * The GST split of an invoice is never stored on the invoice — the ledger, PO PDF and invoice
 * screens all read it from its PO's `gstType` (CGST_SGST halves the GST, IGST keeps it whole).
 * The GST amount itself does not change, only how it is split. So switching the POs of the
 * Modpro vendor / contractor to IGST fixes every bill raised against them.
 *
 * Approved POs cannot be edited from the app (only PENDING ones), hence a data migration.
 *
 * Party match: name contains "modpro" (also "Mod Pro" / "Mod-Pro"), case-insensitive, on both
 * the vendor and the contractor side. Deleted POs are left alone. Idempotent.
 *
 * down() is a no-op: the earlier value is CGST_SGST for every row this touches, but a Modpro PO
 * already set to IGST by hand before this ran cannot be told apart, so a blanket revert would
 * be wrong.
 */
export class ModproPosIgst1860000000129 implements MigrationInterface {
  name = 'ModproPosIgst1860000000129';

  private static readonly NAME_PATTERN = 'mod[\\s-]*pro';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const pattern = ModproPosIgst1860000000129.NAME_PATTERN;

    const rows: { id: string; poNumber: string; partyName: string }[] = await queryRunner.query(
      `SELECT po."id", po."poNumber", COALESCE(v."name", c."name") AS "partyName"
         FROM purchase_orders po
         LEFT JOIN vendors v     ON v."id" = po."vendorId"
         LEFT JOIN contractors c ON c."id" = po."contractorId"
        WHERE po."deletedAt" IS NULL
          AND COALESCE(po."gstType", 'CGST_SGST') <> 'IGST'
          AND (v."name" ~* $1 OR c."name" ~* $1)`,
      [pattern],
    );
    if (!rows.length) {
      Logger.log('[ModproPosIgst] no Modpro PO on CGST + SGST; nothing to change');
      return;
    }

    await queryRunner.query(
      `UPDATE purchase_orders SET "gstType" = 'IGST', "updatedAt" = NOW()
        WHERE "id" = ANY($1::uuid[])`,
      [rows.map((r) => r.id)],
    );

    Logger.log(`[ModproPosIgst] ${rows.length} PO(s) switched to IGST`);
    for (const r of rows) Logger.log(`  - ${r.partyName}: ${r.poNumber}`);
  }

  public async down(): Promise<void> {
    // Intentionally irreversible — see the note above.
  }
}
