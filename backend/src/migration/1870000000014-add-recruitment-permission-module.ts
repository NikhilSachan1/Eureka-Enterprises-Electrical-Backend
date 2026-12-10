import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds "recruitment" to the permission modules list (configuration permission / modules).
 *
 * The recruitment permissions (job openings, applications, MCQ) are saved with
 * module = 'recruitment', but the module was never added to this list, so the permission screens
 * did not know it. Idempotent: appends only when the list does not already hold it, so running it
 * on an environment that was fixed by hand is a no-op.
 */
export class AddRecruitmentPermissionModule1870000000014 implements MigrationInterface {
  name = 'AddRecruitmentPermissionModule1870000000014';

  private readonly MODULE = 'recruitment';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
       SET value = cs.value || jsonb_build_array($1::text), "updatedAt" = NOW()
       FROM configurations c
       WHERE c.id = cs."configId"
         AND c.module = 'permission'
         AND c.key = 'modules'
         AND cs."deletedAt" IS NULL
         AND NOT (cs.value @> jsonb_build_array($1::text))`,
      [this.MODULE],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
       SET value = COALESCE(
             (SELECT jsonb_agg(elem)
                FROM jsonb_array_elements(cs.value) elem
               WHERE elem #>> '{}' <> $1),
             '[]'::jsonb
           ),
           "updatedAt" = NOW()
       FROM configurations c
       WHERE c.id = cs."configId"
         AND c.module = 'permission'
         AND c.key = 'modules'
         AND cs."deletedAt" IS NULL`,
      [this.MODULE],
    );
  }
}
