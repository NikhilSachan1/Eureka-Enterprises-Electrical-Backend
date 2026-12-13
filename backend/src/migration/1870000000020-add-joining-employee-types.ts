import { MigrationInterface, QueryRunner } from 'typeorm';

interface EmployeeTypeOption {
  label: string;
  value: string;
}

/**
 * Adds the employee types a joiner can get that the `employee_types` list (module `employee`)
 * lacks: Probation (a full-time offer with probation) and Apprentice (an apprenticeship job).
 * Contract, Intern and Full-Time are matched as they are.
 *
 * The list was edited by admins and differs per database (lower case `full_time` on one,
 * upper case `PERMANENT` on another), so a type is added only when no value matches it in any
 * case, and in the case the list already uses. Labels, order and other values stay as they are.
 */
export class AddJoiningEmployeeTypes1870000000020 implements MigrationInterface {
  name = 'AddJoiningEmployeeTypes1870000000020';

  private static readonly CONFIG_KEY = 'employee_types';

  private static readonly TYPES: { aliases: string[]; value: string; label: string }[] = [
    { aliases: ['probation'], value: 'probation', label: 'Probation' },
    { aliases: ['apprentice', 'apprenticeship'], value: 'apprentice', label: 'Apprentice' },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    const setting = await this.activeSetting(queryRunner);
    if (!setting) return;
    const options = setting.value;
    const isUpperCase =
      options.length > 0 && options.every((option) => option.value === option.value.toUpperCase());
    const added = AddJoiningEmployeeTypes1870000000020.TYPES.filter(
      (type) => !options.some((option) => type.aliases.includes(option.value.toLowerCase())),
    ).map((type) => ({
      label: type.label,
      value: isUpperCase ? type.value.toUpperCase() : type.value,
    }));
    if (!added.length) return;
    await this.save(queryRunner, setting.id, [...options, ...added]);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const setting = await this.activeSetting(queryRunner);
    if (!setting) return;
    const added = AddJoiningEmployeeTypes1870000000020.TYPES.map((type) => type.value);
    await this.save(
      queryRunner,
      setting.id,
      setting.value.filter((option) => !added.includes(option.value.toLowerCase())),
    );
  }

  private async activeSetting(
    queryRunner: QueryRunner,
  ): Promise<{ id: string; value: EmployeeTypeOption[] } | null> {
    const [setting] = await queryRunner.query(
      `SELECT s.id, s.value
         FROM config_settings s
         JOIN configurations c ON c.id = s."configId"
        WHERE c.key = $1 AND s."isActive" = true
        LIMIT 1`,
      [AddJoiningEmployeeTypes1870000000020.CONFIG_KEY],
    );
    return setting && Array.isArray(setting.value) ? setting : null;
  }

  private async save(queryRunner: QueryRunner, id: string, value: EmployeeTypeOption[]) {
    await queryRunner.query(
      `UPDATE config_settings SET value = $2::jsonb, "updatedAt" = NOW() WHERE id = $1`,
      [id, JSON.stringify(value)],
    );
  }
}
