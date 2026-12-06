import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The company pays its whole PF share into the employee's PF account: nothing goes to pension
 * (EPS). Every payroll_rules version gets its EPS rate added to the employer PF (EPF) rate, and
 * the EPS rate and pension salary limit set to 0 (8.33% + 3.67% becomes 12% + 0%).
 *
 * No amount changes: payroll works out the employer PF on EPF + EPS together and only split it
 * between the two. Payslips already generated keep their own snapshot of the rules.
 */
export class EmployerPfWithoutEps1860000000133 implements MigrationInterface {
  name = 'EmployerPfWithoutEps1860000000133';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE config_settings cs
         SET value = jsonb_set(
               cs.value::jsonb,
               '{pf}',
               (cs.value::jsonb -> 'pf') || jsonb_build_object(
                 'employerEpfRate',
                 ROUND(
                   COALESCE((cs.value::jsonb #>> '{pf,employerEpfRate}')::numeric, 0)
                   + COALESCE((cs.value::jsonb #>> '{pf,employerEpsRate}')::numeric, 0),
                   2
                 ),
                 'employerEpsRate', 0,
                 'epsWageCeiling', 0
               )
             )
        FROM configurations c
       WHERE c.id = cs."configId"
         AND c.key = 'payroll_rules'
         AND cs.value::jsonb ? 'pf'
         AND (
           COALESCE((cs.value::jsonb #>> '{pf,employerEpsRate}')::numeric, 0) <> 0
           OR COALESCE((cs.value::jsonb #>> '{pf,epsWageCeiling}')::numeric, 0) <> 0
         )
    `);
  }

  public async down(): Promise<void> {
    // Not split back: the EPS part each version had is not kept, and the amounts are the same.
  }
}
