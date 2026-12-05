import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Soft-deletes configurations that nothing in web, mobile or backend reads, with their settings:
 * - permission / modules_config_dropdown → the module dropdowns read `permission / modules`
 * - FINANCIALS / FINANCIAL_YEARS
 * - FINANCIALS / NOTE_SIDES
 * - FINANCIALS / TDS_PAYMENT_CATEGORIES
 *
 * Soft delete keeps the values so `down` can restore them.
 */
export class RemoveUnusedConfigurations1860000000124 implements MigrationInterface {
  name = 'RemoveUnusedConfigurations1860000000124';

  private readonly configs: { module: string; key: string }[] = [
    { module: 'permission', key: 'modules_config_dropdown' },
    { module: 'FINANCIALS', key: 'FINANCIAL_YEARS' },
    { module: 'FINANCIALS', key: 'NOTE_SIDES' },
    { module: 'FINANCIALS', key: 'TDS_PAYMENT_CATEGORIES' },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { module, key } of this.configs) {
      await queryRunner.query(
        `UPDATE config_settings SET "deletedAt" = now()
          WHERE "deletedAt" IS NULL
            AND "configId" IN (SELECT id FROM configurations WHERE module = $1 AND key = $2)`,
        [module, key],
      );
      await queryRunner.query(
        `UPDATE configurations SET "deletedAt" = now()
          WHERE "deletedAt" IS NULL AND module = $1 AND key = $2`,
        [module, key],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { module, key } of this.configs) {
      await queryRunner.query(
        `UPDATE configurations SET "deletedAt" = NULL WHERE module = $1 AND key = $2`,
        [module, key],
      );
      await queryRunner.query(
        `UPDATE config_settings SET "deletedAt" = NULL
          WHERE "configId" IN (SELECT id FROM configurations WHERE module = $1 AND key = $2)`,
        [module, key],
      );
    }
  }
}
