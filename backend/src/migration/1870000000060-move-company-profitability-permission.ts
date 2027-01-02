import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Company Profitability is its own menu item and module now, not part of Project, so its permission
 * moves too: project.company-profitability becomes company-profitability.view, in its own module
 * "company-profitability", which is added to the permission modules list (configuration
 * permission / modules).
 *
 * The permission row is renamed, not recreated: every role and user keeps what was granted.
 * Idempotent.
 */
export class MoveCompanyProfitabilityPermission1870000000060 implements MigrationInterface {
  name = 'MoveCompanyProfitabilityPermission1870000000060';

  private readonly module = 'company-profitability';
  private readonly oldName = 'project.company-profitability';
  private readonly newName = 'company-profitability.view';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE permissions
          SET name = $2, module = $3, label = 'View Company Profitability', "updatedAt" = NOW()
        WHERE name = $1`,
      [this.oldName, this.newName, this.module],
    );
    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = cs.value || jsonb_build_array($1::text), "updatedAt" = NOW()
         FROM configurations c
        WHERE c.id = cs."configId"
          AND c.module = 'permission'
          AND c.key = 'modules'
          AND cs."deletedAt" IS NULL
          AND NOT (cs.value @> jsonb_build_array($1::text))`,
      [this.module],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = cs.value - $1::text, "updatedAt" = NOW()
         FROM configurations c
        WHERE c.id = cs."configId"
          AND c.module = 'permission'
          AND c.key = 'modules'
          AND cs."deletedAt" IS NULL`,
      [this.module],
    );
    await queryRunner.query(
      `UPDATE permissions
          SET name = $1, module = 'project', label = 'Company Profitability', "updatedAt" = NOW()
        WHERE name = $2`,
      [this.oldName, this.newName],
    );
  }
}
