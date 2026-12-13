import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Seeds the `job_employment_types` dropdown (module `recruitment`) so the ERP reads the
 * Employment Type options of a job opening from configuration, like `po_types` and `VENDOR_TYPES`.
 *
 *   GET /configurations/details?key=job_employment_types
 *
 * DISPLAY ONLY: admins can rename a label or reorder the list, but the accepted values are fixed
 * in code (`JobEmploymentType` enum, validated by the job opening DTOs). A new type is a code
 * change, so `isEditable` stays false to say so on the configuration screen.
 *
 * Idempotent: NOT EXISTS guards on both inserts.
 */
export class SeedJobEmploymentTypesConfig1870000000003 implements MigrationInterface {
  name = 'SeedJobEmploymentTypesConfig1870000000003';

  private static readonly MODULE = 'recruitment';

  private static readonly CONFIG_KEY = 'job_employment_types';

  private static readonly EMPLOYMENT_TYPES = [
    { label: 'Full Time', value: 'FULL_TIME' },
    { label: 'Contract', value: 'CONTRACT' },
    { label: 'Internship', value: 'INTERNSHIP' },
    { label: 'Apprenticeship', value: 'APPRENTICESHIP' },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    const { MODULE, CONFIG_KEY, EMPLOYMENT_TYPES } = SeedJobEmploymentTypesConfig1870000000003;

    await queryRunner.query(
      `INSERT INTO configurations (module, key, label, "valueType", description, "isEditable", "createdAt", "updatedAt")
       SELECT $1, $2, 'Job Employment Types', 'array',
              'Employment Type options of a job opening (display list for FE). Accepted values are fixed in code: FULL_TIME, CONTRACT, INTERNSHIP or APPRENTICESHIP.',
              false, NOW(), NOW()
       WHERE NOT EXISTS (SELECT 1 FROM configurations WHERE key = $2)`,
      [MODULE, CONFIG_KEY],
    );

    const [cfg] = await queryRunner.query(`SELECT id FROM configurations WHERE key = $1`, [
      CONFIG_KEY,
    ]);
    if (!cfg) {
      return;
    }

    await queryRunner.query(
      `INSERT INTO config_settings ("configId", value, "isActive", "createdAt", "updatedAt")
       SELECT $1, $2::jsonb, true, NOW(), NOW()
       WHERE NOT EXISTS (SELECT 1 FROM config_settings WHERE "configId" = $1)`,
      [cfg.id, JSON.stringify(EMPLOYMENT_TYPES)],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const { CONFIG_KEY } = SeedJobEmploymentTypesConfig1870000000003;
    await queryRunner.query(
      `DELETE FROM config_settings
        WHERE "configId" IN (SELECT id FROM configurations WHERE key = $1)`,
      [CONFIG_KEY],
    );
    await queryRunner.query(`DELETE FROM configurations WHERE key = $1`, [CONFIG_KEY]);
  }
}
