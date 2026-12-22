import { MigrationInterface, QueryRunner } from 'typeorm';

interface ExpenseCategory {
  name: string;
  label?: string;
  [key: string]: unknown;
}

/**
 * The expense categories a full and final settlement books under, so the expense list shows
 * their names and can filter on them:
 * - `notice_recovery` and `salary_adjustment` are added
 * - `LEAVE_ENCASHMENT` becomes `leave_encashment`, the name the settlement writes. Expenses booked
 *   under the upper-case name move to it, so one category holds them all
 *
 * `down` removes the two categories and gives leave encashment back its upper-case name. Expenses
 * keep the name they have.
 */
export class AddExitExpenseCategories1870000000046 implements MigrationInterface {
  name = 'AddExitExpenseCategories1870000000046';

  private readonly leaveEncashment = { from: 'LEAVE_ENCASHMENT', to: 'leave_encashment' };
  private readonly added: ExpenseCategory[] = [
    {
      name: 'notice_recovery',
      label: 'Notice Recovery',
      description: 'Pay for the notice days an employee did not serve, recovered at exit',
      icon: 'calendar-x',
      isSystemGenerated: true,
      allowedRoles: ['SUPER_ADMIN', 'ADMIN', 'HR'],
    },
    {
      name: 'salary_adjustment',
      label: 'Salary Adjustment',
      description: 'Correction of a salary that was already paid, settled at exit',
      icon: 'wallet',
      isSystemGenerated: true,
      allowedRoles: ['SUPER_ADMIN', 'ADMIN', 'HR'],
    },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    const { from, to } = this.leaveEncashment;
    await this.updateCategories(queryRunner, (categories) => {
      const renamed = categories.some((item) => item.name === to)
        ? categories.filter((item) => item.name !== from)
        : categories.map((item) => (item.name === from ? { ...item, name: to } : item));
      const missing = this.added.filter(
        (category) => !renamed.some((item) => item.name === category.name),
      );
      return [...renamed, ...missing];
    });
    await queryRunner.query(`UPDATE expenses SET category = $2 WHERE category = $1`, [from, to]);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const { from, to } = this.leaveEncashment;
    const names = this.added.map((category) => category.name);
    await this.updateCategories(queryRunner, (categories) =>
      categories
        .filter((item) => !names.includes(item.name))
        .map((item) => (item.name === to ? { ...item, name: from } : item)),
    );
  }

  /** A setting holds either a JSON array or the same array as a JSON string. */
  private async updateCategories(
    queryRunner: QueryRunner,
    change: (categories: ExpenseCategory[]) => ExpenseCategory[],
  ): Promise<void> {
    const settings: { id: string; value: unknown }[] = await queryRunner.query(
      `SELECT cs.id, cs.value
         FROM config_settings cs
         JOIN configurations c ON c.id = cs."configId"
        WHERE c.module = 'expense' AND c.key = 'expense_categories'`,
    );
    for (const { id, value } of settings) {
      const categories: unknown = typeof value === 'string' ? JSON.parse(value) : value;
      if (!Array.isArray(categories)) continue;
      const after = change(categories as ExpenseCategory[]);
      if (JSON.stringify(after) === JSON.stringify(categories)) continue;
      await queryRunner.query(
        `UPDATE config_settings SET value = $1::jsonb, "updatedAt" = NOW() WHERE id = $2`,
        [JSON.stringify(after), id],
      );
    }
  }
}
