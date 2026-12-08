import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A job opening now names the designation it hires for and the degree it needs, both picked from
 * the existing employee dropdowns (`designations`, `degrees` configurations), instead of a free
 * text department and qualification.
 *
 *  - `department` is renamed to `designation`.
 *  - Values that are not in those lists (free text from before) are cleared, so the ERP form and
 *    the careers page only ever see list values. HR picks them again on the job.
 */
export class JobOpeningsDesignationAndDegree1870000000004 implements MigrationInterface {
  name = 'JobOpeningsDesignationAndDegree1870000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "job_openings" RENAME COLUMN "department" TO "designation"`,
    );

    await this.clearValuesNotInConfig(queryRunner, 'designation', 'designations');
    await this.clearValuesNotInConfig(queryRunner, 'qualification', 'degrees');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "job_openings" RENAME COLUMN "designation" TO "department"`,
    );
  }

  private async clearValuesNotInConfig(
    queryRunner: QueryRunner,
    column: 'designation' | 'qualification',
    configKey: string,
  ): Promise<void> {
    await queryRunner.query(
      `UPDATE "job_openings"
          SET "${column}" = NULL
        WHERE "${column}" IS NOT NULL
          AND "${column}" NOT IN (
            SELECT option ->> 'value'
              FROM configurations c
              JOIN config_settings s ON s."configId" = c.id AND s."isActive" = true
             CROSS JOIN LATERAL jsonb_array_elements(s.value) AS option
            WHERE c.key = $1
          )`,
      [configKey],
    );
  }
}
