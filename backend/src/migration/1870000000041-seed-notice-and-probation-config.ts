import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Seeds `notice_and_probation` (module `employee`): the company's notice period and probation, in
 * one place. New offers start with these values, and an employee with no offer on record owes
 * this notice when resigning. An offer keeps the terms it was sent with.
 *
 *   { "noticeDays": 30, "probationMonths": 6, "probationNoticeDays": 15 }
 *
 * Idempotent: a value an admin already set is never overwritten.
 */
export class SeedNoticeAndProbationConfig1870000000041 implements MigrationInterface {
  name = 'SeedNoticeAndProbationConfig1870000000041';

  private readonly module = 'employee';
  private readonly key = 'notice_and_probation';
  private readonly value = { noticeDays: 30, probationMonths: 6, probationNoticeDays: 15 };

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO configurations (module, key, label, "valueType", description, "isEditable", "createdAt", "updatedAt")
       SELECT $1, $2, 'Notice Period and Probation', 'json',
              'noticeDays: notice of a confirmed employee. probationMonths: length of probation in a new offer. probationNoticeDays: notice while on probation. Used by new offers and by resignations of employees with no offer on record.',
              true, NOW(), NOW()
       WHERE NOT EXISTS (SELECT 1 FROM configurations WHERE key = $2)`,
      [this.module, this.key],
    );
    await queryRunner.query(
      `INSERT INTO config_settings ("configId", value, "isActive", "createdAt", "updatedAt")
       SELECT c.id, $2::jsonb, true, NOW(), NOW()
         FROM configurations c
        WHERE c.key = $1
          AND NOT EXISTS (SELECT 1 FROM config_settings s WHERE s."configId" = c.id)`,
      [this.key, JSON.stringify(this.value)],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM config_settings
        WHERE "configId" IN (SELECT id FROM configurations WHERE key = $1)`,
      [this.key],
    );
    await queryRunner.query(`DELETE FROM configurations WHERE key = $1`, [this.key]);
  }
}
