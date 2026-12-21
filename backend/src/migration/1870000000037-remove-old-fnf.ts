import { MigrationInterface, QueryRunner } from 'typeorm';
import { CreateFnfSettlementsTable1793000000001 } from './1793000000001-create-fnf-settlements-table';
import { SeedFnfConfigurations1793000000002 } from './1793000000002-seed-fnf-configurations';
import { AddFnfSalaryBreakdown1793000000003 } from './1793000000003-add-fnf-salary-breakdown';
import { AddFnfPayslipKey1793000000004 } from './1793000000004-add-fnf-payslip-key';
import { AddFnfExpenseSettlement1793000000005 } from './1793000000005-add-fnf-expense-settlement';
import { AddFnfExpenseCategories1793000000006 } from './1793000000006-add-fnf-expense-categories';

/**
 * Removes the old full & final settlement for good; a new exit flow replaces it.
 * - the fnf_settlements table
 * - every configuration of the `fnf` module, with its settings
 * - the FNF_SETTLEMENT and FNF_GRATUITY expense categories, each only if no expense was ever booked
 *   under it. LEAVE_ENCASHMENT stays: expenses use it. No expense is touched
 * - the encashment keys of the leave configuration, which nothing reads. Its other keys are in use
 * - any `fnf` permission, with its role grants and user overrides. The old endpoints used
 *   `employee.change-status`, which archiving an employee still needs, so that one stays
 * - the exit fields on users that only the old settlement used. `lastWorkingDate` stays
 *
 * This is a hard delete: `down` brings the structure and default settings back, not the data.
 */
export class RemoveOldFnf1870000000037 implements MigrationInterface {
  name = 'RemoveOldFnf1870000000037';

  private readonly expenseCategories = ['FNF_SETTLEMENT', 'FNF_GRATUITY'];
  /** The second one is misspelt in the stored configuration. */
  private readonly leaveEncashmentKeys = ['encashable', 'enacashableType'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "fnf_settlements"`);

    await queryRunner.query(
      `DELETE FROM config_settings
        WHERE "configId" IN (SELECT id FROM configurations WHERE module = 'fnf')`,
    );
    await queryRunner.query(`DELETE FROM configurations WHERE module = 'fnf'`);
    await this.removeExpenseCategories(queryRunner);
    await this.removeLeaveEncashmentKeys(queryRunner);

    const fnfPermissions = `SELECT id FROM permissions WHERE module = 'fnf' OR name LIKE 'fnf.%'`;
    await queryRunner.query(
      `DELETE FROM role_permissions WHERE "permissionId" IN (${fnfPermissions})`,
    );
    await queryRunner.query(
      `DELETE FROM user_permission_overrides WHERE "permissionId" IN (${fnfPermissions})`,
    );
    await queryRunner.query(`DELETE FROM permissions WHERE id IN (${fnfPermissions})`);

    // Site allocation summaries read exitDate until now; they read lastWorkingDate from here on.
    await queryRunner.query(
      `UPDATE users SET "lastWorkingDate" = "exitDate"
        WHERE "lastWorkingDate" IS NULL AND "exitDate" IS NOT NULL`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_USER_EXIT_DATE"`);
    await queryRunner.query(
      `ALTER TABLE users
         DROP COLUMN IF EXISTS "exitDate",
         DROP COLUMN IF EXISTS "exitReason",
         DROP COLUMN IF EXISTS "exitRemarks",
         DROP COLUMN IF EXISTS "noticePeriodWaived"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE users
         ADD COLUMN "exitDate" date,
         ADD COLUMN "exitReason" varchar(50),
         ADD COLUMN "exitRemarks" text,
         ADD COLUMN "noticePeriodWaived" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(`UPDATE users SET "exitDate" = "lastWorkingDate"`);
    await queryRunner.query(
      `CREATE INDEX "IDX_USER_EXIT_DATE" ON "users" ("exitDate") WHERE "exitDate" IS NOT NULL`,
    );
    await new CreateFnfSettlementsTable1793000000001().up(queryRunner);
    await new SeedFnfConfigurations1793000000002().up(queryRunner);
    await new AddFnfSalaryBreakdown1793000000003().up(queryRunner);
    await new AddFnfPayslipKey1793000000004().up(queryRunner);
    await new AddFnfExpenseSettlement1793000000005().up(queryRunner);
    await new AddFnfExpenseCategories1793000000006().up(queryRunner);
  }

  /** A setting holds either a JSON array or the same array as a JSON string. */
  private async removeExpenseCategories(queryRunner: QueryRunner): Promise<void> {
    // Deleted expenses count too: they can still be listed and need their label.
    const used: { category: string }[] = await queryRunner.query(
      `SELECT DISTINCT UPPER(category) AS category FROM expenses WHERE UPPER(category) = ANY($1)`,
      [this.expenseCategories],
    );
    const unused = this.expenseCategories.filter(
      (name) => !used.some((row) => row.category === name),
    );
    if (!unused.length) return;

    const settings: { id: string; value: unknown }[] = await queryRunner.query(
      `SELECT cs.id, cs.value
         FROM config_settings cs
         JOIN configurations c ON c.id = cs."configId"
        WHERE c.module = 'expense' AND c.key = 'expense_categories'`,
    );
    for (const { id, value } of settings) {
      const categories: unknown = typeof value === 'string' ? JSON.parse(value) : value;
      if (!Array.isArray(categories)) continue;
      const kept = categories.filter(
        (category: { name?: string }) => !unused.includes(category.name),
      );
      if (kept.length === categories.length) continue;
      await queryRunner.query(
        `UPDATE config_settings SET value = $1::jsonb, "updatedAt" = NOW() WHERE id = $2`,
        [JSON.stringify(kept), id],
      );
    }
  }

  /** Shape: { earned: { actual: { …rules }, default: { …rules } } }, one setting per year. */
  private async removeLeaveEncashmentKeys(queryRunner: QueryRunner): Promise<void> {
    const settings: { id: string; value: unknown }[] = await queryRunner.query(
      `SELECT cs.id, cs.value
         FROM config_settings cs
         JOIN configurations c ON c.id = cs."configId"
        WHERE c.module = 'leave' AND c.key = 'leave_categories_config'`,
    );
    for (const { id, value } of settings) {
      const before = typeof value === 'string' ? value : JSON.stringify(value);
      const after = JSON.stringify(JSON.parse(before), (key, item) =>
        this.leaveEncashmentKeys.includes(key) ? undefined : item,
      );
      if (after === JSON.stringify(JSON.parse(before))) continue;
      await queryRunner.query(
        `UPDATE config_settings SET value = $1::jsonb, "updatedAt" = NOW() WHERE id = $2`,
        [after, id],
      );
    }
  }
}
