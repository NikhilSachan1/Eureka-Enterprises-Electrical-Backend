import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Removes the half day, which was never used: no attendance, leave application or payroll has one.
 * - the payroll."halfDays" column
 * - the half-day option of the leave types and of the attendance statuses
 * - the half-day keys of the leave and attendance configurations, and `allowFractional`, which let
 *   leave be earned in halves. The other keys stay. `midMonthJoinPolicy` also says "half", but that
 *   is half a month's leave for a late joiner, not a half day
 *
 * Stops without changing anything if a half day was recorded after all. `down` brings back the
 * column only; the configuration is not restored.
 */
export class RemoveHalfDay1870000000038 implements MigrationInterface {
  name = 'RemoveHalfDay1870000000038';

  private readonly options: readonly { module: string; key: string; value: string }[] = [
    { module: 'leave', key: 'leave_types', value: 'HALF_DAY' },
    { module: 'attendance', key: 'status', value: 'halfDay' },
  ];
  private readonly keys = [
    'allowHalfDay',
    'allowFractional',
    'workingSecondsToBeMarkedAsHalfDay',
    'workingSecondsLessThanHalfDayToBeMarkedAsAbsent',
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ used }] = await queryRunner.query(
      `SELECT EXISTS (SELECT 1 FROM attendances WHERE status = 'halfDay')
           OR EXISTS (SELECT 1 FROM leave_applications WHERE "leaveType" = 'HALF_DAY')
           OR EXISTS (SELECT 1 FROM payroll WHERE "halfDays" > 0) AS used`,
    );
    if (used)
      throw new Error('Half days are recorded; decide what they become before removing them.');

    await queryRunner.query(`ALTER TABLE payroll DROP COLUMN IF EXISTS "halfDays"`);

    const settings: { id: string; module: string; key: string; value: unknown }[] =
      await queryRunner.query(
        `SELECT cs.id, c.module, c.key, cs.value
           FROM config_settings cs
           JOIN configurations c ON c.id = cs."configId"
          WHERE (c.module = 'leave' AND c.key IN ('leave_types', 'leave_categories_config', 'calendar_settings'))
             OR (c.module = 'attendance' AND c.key IN ('status', 'approvals'))`,
      );
    for (const { id, module, key, value } of settings) {
      const current: unknown = typeof value === 'string' ? JSON.parse(value) : value;
      const option = this.options.find((item) => item.module === module && item.key === key)?.value;
      const after = JSON.stringify(
        option && Array.isArray(current)
          ? current.filter((item) => item.name !== option && item.value !== option)
          : current,
        (name, item) => (this.keys.includes(name) ? undefined : item),
      );
      if (after === JSON.stringify(current)) continue;
      await queryRunner.query(
        `UPDATE config_settings SET value = $1::jsonb, "updatedAt" = NOW() WHERE id = $2`,
        [after, id],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE payroll ADD COLUMN "halfDays" decimal(4, 1) NOT NULL DEFAULT 0`,
    );
  }
}
