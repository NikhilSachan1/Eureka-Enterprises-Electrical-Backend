import { MigrationInterface, QueryRunner } from 'typeorm';
import { buildConfigVersionOnDateQuery } from '../modules/config-settings/queries/config-version.queries';
import { estimateMonthlySalary } from '../modules/payroll/engine/salary-estimate';
import { validatePayrollRules } from '../modules/payroll/engine/payroll-rules.validator';
import { PayrollRules } from '../modules/payroll/types/payroll-engine.types';

const PAYROLL_RULES_KEY = 'payroll_rules';

/**
 * Stores employee / employer PF and ESIC on each salary structure, and backfills them with the
 * rules version in force on the structure's effective date (the same estimate used when saving).
 * Totals already stored are left untouched.
 */
export class AddSalaryStructurePfEsicColumns1860000000111 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "salary_structures"
        ADD COLUMN IF NOT EXISTS "employeePf" DECIMAL(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "employeeEsic" DECIMAL(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "employerPf" DECIMAL(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "employerEsic" DECIMAL(12,2) NOT NULL DEFAULT 0
    `);

    const structures: {
      id: string;
      effectiveFrom: string;
      basic: string;
      hra: string;
      conveyanceAllowance: string;
      medicalAllowance: string;
      specialAllowance: string;
      tds: string;
      pfApplicable: boolean;
    }[] = await queryRunner.query(`
      SELECT id, "effectiveFrom"::text AS "effectiveFrom", basic, hra, "conveyanceAllowance",
             "medicalAllowance", "specialAllowance", tds, "pfApplicable"
        FROM salary_structures
       WHERE "deletedAt" IS NULL
    `);

    const rulesByDate = new Map<string, PayrollRules | null>();
    for (const s of structures) {
      if (!rulesByDate.has(s.effectiveFrom)) {
        const { query, params } = buildConfigVersionOnDateQuery(PAYROLL_RULES_KEY, s.effectiveFrom);
        const [version] = await queryRunner.query(query, params);
        rulesByDate.set(
          s.effectiveFrom,
          version && validatePayrollRules(version.value).length === 0
            ? (version.value as PayrollRules)
            : null,
        );
      }

      const estimate = estimateMonthlySalary(
        {
          basic: Number(s.basic || 0),
          hra: Number(s.hra || 0),
          conveyanceAllowance: Number(s.conveyanceAllowance || 0),
          medicalAllowance: Number(s.medicalAllowance || 0),
          specialAllowance: Number(s.specialAllowance || 0),
        },
        s.pfApplicable ?? true,
        Number(s.tds || 0),
        rulesByDate.get(s.effectiveFrom) ?? null,
      );

      await queryRunner.query(
        `UPDATE salary_structures
            SET "employeePf" = $2, "employeeEsic" = $3, "employerPf" = $4, "employerEsic" = $5
          WHERE id = $1`,
        [
          s.id,
          estimate.employeePf,
          estimate.employeeEsic,
          estimate.employerPf,
          estimate.employerEsic,
        ],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "salary_structures"
        DROP COLUMN IF EXISTS "employeePf",
        DROP COLUMN IF EXISTS "employeeEsic",
        DROP COLUMN IF EXISTS "employerPf",
        DROP COLUMN IF EXISTS "employerEsic"
    `);
  }
}
