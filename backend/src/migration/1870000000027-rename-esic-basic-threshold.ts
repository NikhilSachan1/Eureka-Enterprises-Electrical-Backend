import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ESIC eligibility and amount are now worked out on basic, not gross, so the limit in the payroll
 * rules is renamed `esic.grossThreshold` → `esic.basicThreshold` (same value):
 *
 * 1. Every `payroll_rules` version in config_settings.
 * 2. The rules copy kept in each payroll's calculation snapshot, so old payslips still read.
 *
 * `down` renames it back.
 */
export class RenameEsicBasicThreshold1870000000027 implements MigrationInterface {
  name = 'RenameEsicBasicThreshold1870000000027';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.rename(queryRunner, 'grossThreshold', 'basicThreshold');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.rename(queryRunner, 'basicThreshold', 'grossThreshold');
  }

  private async rename(queryRunner: QueryRunner, from: string, to: string): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
          SET value = jsonb_set(
                cs.value,
                '{esic}',
                (cs.value->'esic') - $1::text || jsonb_build_object($2::text, cs.value->'esic'->$1)
              ),
              "updatedAt" = NOW()
         FROM configurations c
        WHERE c.id = cs."configId"
          AND c.key = 'payroll_rules'
          AND jsonb_typeof(cs.value->'esic') = 'object'
          AND (cs.value->'esic') ? $1`,
      [from, to],
    );

    await queryRunner.query(
      `UPDATE payroll p
          SET calculation = jsonb_set(
                p.calculation,
                '{rules,esic}',
                (p.calculation->'rules'->'esic') - $1::text
                  || jsonb_build_object($2::text, p.calculation->'rules'->'esic'->$1)
              )
        WHERE jsonb_typeof(p.calculation->'rules'->'esic') = 'object'
          AND (p.calculation->'rules'->'esic') ? $1`,
      [from, to],
    );
  }
}
