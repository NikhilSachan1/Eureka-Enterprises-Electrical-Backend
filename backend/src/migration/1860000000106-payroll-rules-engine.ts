import { MigrationInterface, QueryRunner } from 'typeorm';

/** First rules version, written out here so this migration never changes with the code. */
const FIRST_PAYROLL_RULES = {
  pf: {
    enabled: true,
    employeeRate: 12,
    employerEpsRate: 8.33,
    employerEpfRate: 3.67,
    wageCeiling: 15000,
    epsWageCeiling: 15000,
  },
  esic: { enabled: true, employeeRate: 0.75, employerRate: 3.25, grossThreshold: 21000 },
  professionalTax: { enabled: false, slabs: [] },
};

/**
 * Payroll on versioned rules.
 *
 * 1. `payroll_rules` (payroll, json): PF / ESIC / professional-tax rules. First version effective
 *    1 Apr 2026. A rule change is a new version with its own effectiveFrom (Configurations screen);
 *    each payroll records the version it used, so an older month is always re-run with its rules.
 * 2. `food_allowance` (expense, number): the monthly food allowance credited day by day to the
 *    expense wallet (₹9,000). Employees can have their own amount (users.foodAllowanceMonthly).
 *    Food allowance leaves the salary structure and payroll altogether.
 * 3. Salary structures keep earnings and the monthly TDS only. PF / ESIC / PT are worked out by
 *    the rules every month; `pfApplicable` says whether the employee is in PF (kept as today:
 *    true where PF was being deducted). The removed amounts are kept in a backup table.
 * 4. The payroll table (empty) gets the new calculation columns and a full snapshot; unused
 *    columns go. The bonuses table (empty, no screen) goes.
 * 5. Configurations nothing reads any more are removed (bonus types/statuses, the old
 *    salary_components / esic_gross_limit / pf_percentage / professional_tax_slabs,
 *    payroll_generation_day).
 */
export class PayrollRulesEngine1860000000106 implements MigrationInterface {
  name = 'PayrollRulesEngine1860000000106';

  private static readonly FOOD_ALLOWANCE_DEFAULT = 9000;
  private static readonly FIRST_VERSION_FROM = '2026-04-01';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const { FOOD_ALLOWANCE_DEFAULT, FIRST_VERSION_FROM } = PayrollRulesEngine1860000000106;

    await this.seedConfig(
      queryRunner,
      'payroll',
      'payroll_rules',
      'Payroll Rules',
      'json',
      'PF, ESIC and professional tax rules. To change a rule, add a NEW version with the date it applies from; never edit a version already used by a payroll.',
      FIRST_PAYROLL_RULES,
    );
    await this.seedConfig(
      queryRunner,
      'expense',
      'food_allowance',
      'Food Allowance (monthly)',
      'number',
      'Monthly food allowance credited day by day to the expense wallet. An employee can have a different amount (employee profile).',
      FOOD_ALLOWANCE_DEFAULT,
    );
    await queryRunner.query(
      `UPDATE config_settings cs SET "effectiveFrom" = $2::date
         FROM configurations c
        WHERE cs."configId" = c.id AND c.key = ANY($1) AND cs."effectiveFrom" IS NULL`,
      [['payroll_rules', 'food_allowance'], FIRST_VERSION_FROM],
    );

    // Food allowance: per-employee amount where it differs from the default.
    await queryRunner.query(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS "foodAllowanceMonthly" numeric(10,2) NULL`,
    );
    await queryRunner.query(
      `UPDATE users u SET "foodAllowanceMonthly" = s."foodAllowance"
         FROM salary_structures s
        WHERE s."userId" = u.id AND s."isActive" = true AND s."deletedAt" IS NULL
          AND s."foodAllowance" <> $1`,
      [FOOD_ALLOWANCE_DEFAULT],
    );

    // Salary structures: statutory amounts become rules; keep a backup of what was typed in.
    await queryRunner.query(
      `ALTER TABLE salary_structures ADD COLUMN IF NOT EXISTS "pfApplicable" boolean NOT NULL DEFAULT true`,
    );
    await queryRunner.query(`UPDATE salary_structures SET "pfApplicable" = ("employeePf" > 0)`);
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS salary_structures_statutory_backup AS
         SELECT id, "foodAllowance", "employeePf", "employerPf", esic, "professionalTax",
                "grossSalary", "totalDeductions", "netSalary", ctc
           FROM salary_structures`,
    );
    for (const column of ['foodAllowance', 'employeePf', 'employerPf', 'esic', 'professionalTax']) {
      await queryRunner.query(`ALTER TABLE salary_structures DROP COLUMN IF EXISTS "${column}"`);
    }

    // Full-month figures under the first rules version (PF 12% on basic up to ₹15,000; ESIC
    // 0.75% / 3.25% when gross ≤ ₹21,000; no PT), as the salary screen will show them.
    await queryRunner.query(`
      WITH f AS (
        SELECT id, tds,
               basic + hra + "conveyanceAllowance" + "medicalAllowance" + "specialAllowance" AS gross,
               CASE WHEN "pfApplicable" THEN LEAST(basic, 15000) ELSE 0 END AS pf_wage
          FROM salary_structures
      ), c AS (
        SELECT id, tds, gross,
               ROUND(pf_wage * 0.12) AS pf,
               CASE WHEN gross > 0 AND gross <= 21000 THEN CEIL(gross * 0.0075) ELSE 0 END AS esic,
               CASE WHEN gross > 0 AND gross <= 21000 THEN CEIL(gross * 0.0325) ELSE 0 END AS er_esic
          FROM f
      )
      UPDATE salary_structures s
         SET "grossSalary" = c.gross,
             "totalDeductions" = c.pf + c.esic + ROUND(c.tds),
             "netSalary" = c.gross - (c.pf + c.esic + ROUND(c.tds)),
             ctc = c.gross + c.pf + c.er_esic
        FROM c WHERE c.id = s.id
    `);

    // Payroll: new calculation columns, unused ones out (the table is empty).
    for (const column of [
      'foodAllowanceProrated',
      'lopDeduction',
      'totalBonus',
      'bonusDetails',
      'weekoffs',
      'holidayLeavesCredited',
      'workingDays',
    ]) {
      await queryRunner.query(`ALTER TABLE payroll DROP COLUMN IF EXISTS "${column}"`);
    }
    await queryRunner.query(`
      ALTER TABLE payroll
        ADD COLUMN IF NOT EXISTS "payDays" numeric(5,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "lopDays" numeric(5,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "lopAmount" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "pfWage" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "esicWage" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "employerEsic" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "rulesVersionId" uuid NULL,
        ADD COLUMN IF NOT EXISTS "calculation" jsonb NULL
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS bonuses`);

    // Configurations nothing reads any more (bonus module gone; PF / ESIC / PT now in
    // payroll_rules; payroll is generated on demand).
    await queryRunner.query(
      `DELETE FROM config_settings WHERE "configId" IN (SELECT id FROM configurations WHERE key = ANY($1))`,
      [PayrollRulesEngine1860000000106.RETIRED_CONFIG_KEYS],
    );
    await queryRunner.query(`DELETE FROM configurations WHERE key = ANY($1)`, [
      PayrollRulesEngine1860000000106.RETIRED_CONFIG_KEYS,
    ]);
  }

  private static readonly RETIRED_CONFIG_KEYS = [
    'bonus_types',
    'bonus_statuses',
    'salary_components',
    'esic_gross_limit',
    'pf_percentage',
    'professional_tax_slabs',
    'payroll_generation_day',
  ];

  private async seedConfig(
    queryRunner: QueryRunner,
    module: string,
    key: string,
    label: string,
    valueType: string,
    description: string,
    value: unknown,
  ): Promise<void> {
    await queryRunner.query(
      `INSERT INTO configurations (module, key, label, "valueType", "isEditable", description)
       SELECT $1, $2, $3, $4, true, $5
       WHERE NOT EXISTS (SELECT 1 FROM configurations WHERE key = $2)`,
      [module, key, label, valueType, description],
    );
    await queryRunner.query(
      `INSERT INTO config_settings ("configId", "contextKey", value, "isActive")
       SELECT c.id, NULL, $2::jsonb, true
         FROM configurations c
        WHERE c.key = $1
          AND NOT EXISTS (
            SELECT 1 FROM config_settings cs WHERE cs."configId" = c.id AND cs."deletedAt" IS NULL
          )`,
      [key, JSON.stringify(value)],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE payroll
        DROP COLUMN IF EXISTS "payDays", DROP COLUMN IF EXISTS "lopDays",
        DROP COLUMN IF EXISTS "lopAmount", DROP COLUMN IF EXISTS "pfWage",
        DROP COLUMN IF EXISTS "esicWage", DROP COLUMN IF EXISTS "employerEsic",
        DROP COLUMN IF EXISTS "rulesVersionId", DROP COLUMN IF EXISTS "calculation",
        ADD COLUMN IF NOT EXISTS "foodAllowanceProrated" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "lopDeduction" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "totalBonus" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "bonusDetails" jsonb NULL,
        ADD COLUMN IF NOT EXISTS "weekoffs" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "holidayLeavesCredited" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "workingDays" integer NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      ALTER TABLE salary_structures
        ADD COLUMN IF NOT EXISTS "foodAllowance" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "employeePf" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "employerPf" numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS esic numeric(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "professionalTax" numeric(12,2) NOT NULL DEFAULT 0
    `);
    const [{ backup }] = await queryRunner.query(
      `SELECT to_regclass('public.salary_structures_statutory_backup') IS NOT NULL AS backup`,
    );
    if (backup) {
      await queryRunner.query(`
        UPDATE salary_structures s
           SET "foodAllowance" = b."foodAllowance", "employeePf" = b."employeePf",
               "employerPf" = b."employerPf", esic = b.esic, "professionalTax" = b."professionalTax",
               "grossSalary" = b."grossSalary", "totalDeductions" = b."totalDeductions",
               "netSalary" = b."netSalary", ctc = b.ctc
          FROM salary_structures_statutory_backup b WHERE b.id = s.id`);
      await queryRunner.query(`DROP TABLE salary_structures_statutory_backup`);
    }
    await queryRunner.query(`ALTER TABLE salary_structures DROP COLUMN IF EXISTS "pfApplicable"`);
    await queryRunner.query(`ALTER TABLE users DROP COLUMN IF EXISTS "foodAllowanceMonthly"`);

    await queryRunner.query(
      `DELETE FROM config_settings WHERE "configId" IN
         (SELECT id FROM configurations WHERE key IN ('payroll_rules', 'food_allowance'))`,
    );
    await queryRunner.query(
      `DELETE FROM configurations WHERE key IN ('payroll_rules', 'food_allowance')`,
    );
    // Not recreated: the bonuses table (empty, no screen) and the retired configurations.
  }
}
