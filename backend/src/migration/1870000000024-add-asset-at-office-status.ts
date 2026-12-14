import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AT_OFFICE becomes a real asset status, kept apart from AVAILABLE:
 *
 *   AVAILABLE  - nobody holds it, but nobody confirmed it is at the office (new, deallocated, recovered)
 *   AT_OFFICE  - nobody holds it and the office has it (return to office accepted, back from repair
 *                or an external party with nobody holding it)
 *
 * 1. `asset_statuses` gets the "At Office" option, so the list, filters and detail show a label.
 *    Appended only when missing; an admin-curated list is kept.
 * 2. One-time move: every asset that is AVAILABLE today is physically at the office, so its active
 *    version moves to AT_OFFICE. Only the active version changes; history is not rewritten.
 *
 * `down` moves AT_OFFICE back to AVAILABLE and removes the option. Note that it also moves assets
 * that reached AT_OFFICE later through an accepted return, since both were AVAILABLE before.
 */
export class AddAssetAtOfficeStatus1870000000024 implements MigrationInterface {
  name = 'AddAssetAtOfficeStatus1870000000024';

  private static readonly AT_OFFICE = { value: 'AT_OFFICE', label: 'At Office' };

  public async up(queryRunner: QueryRunner): Promise<void> {
    const option = AddAssetAtOfficeStatus1870000000024.AT_OFFICE;

    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = COALESCE(cs.value, '[]'::jsonb) || jsonb_build_array($1::jsonb),
              "updatedAt" = NOW()
         FROM configurations c
        WHERE c.id = cs."configId"
          AND c.key = 'asset_statuses'
          AND c.module = 'asset'
          AND cs."deletedAt" IS NULL
          AND jsonb_typeof(COALESCE(cs.value, '[]'::jsonb)) = 'array'
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(COALESCE(cs.value, '[]'::jsonb)) e
             WHERE e->>'value' = $2)`,
      [JSON.stringify(option), option.value],
    );

    await queryRunner.query(
      `UPDATE asset_versions av
          SET status = 'AT_OFFICE', "updatedAt" = NOW()
         FROM asset_masters am
        WHERE am.id = av."assetMasterId"
          AND am."deletedAt" IS NULL
          AND av."isActive" = true
          AND av."deletedAt" IS NULL
          AND av.status = 'AVAILABLE'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE asset_versions
          SET status = 'AVAILABLE', "updatedAt" = NOW()
        WHERE status = 'AT_OFFICE'`,
    );

    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = COALESCE(
                (SELECT jsonb_agg(e) FROM jsonb_array_elements(cs.value) e
                  WHERE e->>'value' <> $1),
                '[]'::jsonb),
              "updatedAt" = NOW()
         FROM configurations c
        WHERE c.id = cs."configId"
          AND c.key = 'asset_statuses'
          AND c.module = 'asset'
          AND cs."deletedAt" IS NULL
          AND jsonb_typeof(cs.value) = 'array'`,
      [AddAssetAtOfficeStatus1870000000024.AT_OFFICE.value],
    );
  }
}
