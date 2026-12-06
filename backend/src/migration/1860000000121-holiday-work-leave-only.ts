import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Holiday work is compensated in leave only (no holiday bonus in salary). The `type` choice
 * (MONEY / LEAVE) is removed from the holiday_work_compensation setting; the leave category and
 * leave per holiday stay.
 */
export class HolidayWorkLeaveOnly1860000000121 implements MigrationInterface {
  name = 'HolidayWorkLeaveOnly1860000000121';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = cs.value - 'type', "updatedAt" = now()
         FROM configurations c
        WHERE c.id = cs."configId" AND c.key = 'holiday_work_compensation'`,
    );
    await queryRunner.query(
      `UPDATE configurations
          SET description = 'Leave credited for working on a holiday: leave category and leave per holiday.',
              "updatedAt" = now()
        WHERE key = 'holiday_work_compensation'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = cs.value || '{"type": "LEAVE"}'::jsonb, "updatedAt" = now()
         FROM configurations c
        WHERE c.id = cs."configId" AND c.key = 'holiday_work_compensation'`,
    );
    await queryRunner.query(
      `UPDATE configurations
          SET description = 'Configures how employees are compensated for working on holidays. Options: MONEY (holiday bonus) or LEAVE (earned leave credit)',
              "updatedAt" = now()
        WHERE key = 'holiday_work_compensation'`,
    );
  }
}
