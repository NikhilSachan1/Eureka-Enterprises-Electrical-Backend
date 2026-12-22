import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds "resignation" and "final-settlement" to the permission modules list (configuration
 * permission / modules), so the permission screens offer them. Idempotent: appends a module only
 * when the list does not already hold it.
 */
export class AddExitPermissionModules1870000000042 implements MigrationInterface {
  name = 'AddExitPermissionModules1870000000042';

  private readonly modules = ['resignation', 'final-settlement'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const module of this.modules) {
      await queryRunner.query(
        `UPDATE config_settings cs
            SET value = cs.value || jsonb_build_array($1::text), "updatedAt" = NOW()
           FROM configurations c
          WHERE c.id = cs."configId"
            AND c.module = 'permission'
            AND c.key = 'modules'
            AND cs."deletedAt" IS NULL
            AND NOT (cs.value @> jsonb_build_array($1::text))`,
        [module],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = COALESCE(
                (SELECT jsonb_agg(elem)
                   FROM jsonb_array_elements(cs.value) elem
                  WHERE NOT (elem #>> '{}' = ANY($1::text[]))),
                '[]'::jsonb
              ),
              "updatedAt" = NOW()
         FROM configurations c
        WHERE c.id = cs."configId"
          AND c.module = 'permission'
          AND c.key = 'modules'
          AND cs."deletedAt" IS NULL`,
      [this.modules],
    );
  }
}
