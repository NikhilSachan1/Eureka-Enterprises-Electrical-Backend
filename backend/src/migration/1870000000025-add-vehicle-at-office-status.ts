import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AT_OFFICE becomes a real vehicle status, kept apart from AVAILABLE (same as assets, 1870000000024):
 *
 *   AVAILABLE  - nobody holds it, but nobody confirmed it is at the office (new, deallocated)
 *   AT_OFFICE  - nobody holds it and the office has it (return to office accepted)
 *
 * 1. `vehicle_statuses` gets the "At Office" option. Appended only when missing.
 * 2. One-time move: every vehicle that is AVAILABLE today is at the office, so its active version
 *    moves to AT_OFFICE. History is not rewritten.
 *
 * `down` moves AT_OFFICE back to AVAILABLE and removes the option.
 */
export class AddVehicleAtOfficeStatus1870000000025 implements MigrationInterface {
  name = 'AddVehicleAtOfficeStatus1870000000025';

  private static readonly AT_OFFICE = { value: 'AT_OFFICE', label: 'At Office' };

  public async up(queryRunner: QueryRunner): Promise<void> {
    const option = AddVehicleAtOfficeStatus1870000000025.AT_OFFICE;

    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = COALESCE(cs.value, '[]'::jsonb) || jsonb_build_array($1::jsonb),
              "updatedAt" = NOW()
         FROM configurations c
        WHERE c.id = cs."configId"
          AND c.key = 'vehicle_statuses'
          AND cs."deletedAt" IS NULL
          AND jsonb_typeof(COALESCE(cs.value, '[]'::jsonb)) = 'array'
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(COALESCE(cs.value, '[]'::jsonb)) e
             WHERE e->>'value' = $2)`,
      [JSON.stringify(option), option.value],
    );

    await queryRunner.query(
      `UPDATE vehicle_versions vv
          SET status = 'AT_OFFICE', "updatedAt" = NOW()
         FROM vehicle_masters vm
        WHERE vm.id = vv."vehicleMasterId"
          AND vm."deletedAt" IS NULL
          AND vv."isActive" = true
          AND vv."deletedAt" IS NULL
          AND vv.status = 'AVAILABLE'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE vehicle_versions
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
          AND c.key = 'vehicle_statuses'
          AND cs."deletedAt" IS NULL
          AND jsonb_typeof(cs.value) = 'array'`,
      [AddVehicleAtOfficeStatus1870000000025.AT_OFFICE.value],
    );
  }
}
