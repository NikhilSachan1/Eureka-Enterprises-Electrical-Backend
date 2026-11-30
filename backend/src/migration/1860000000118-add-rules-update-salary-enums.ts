import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * "Apply payroll rules to all" writes a salary structure revision of type RULES_UPDATE and logs it
 * with change type RULES_UPDATE; both columns are Postgres enums that did not allow it.
 */
export class AddRulesUpdateSalaryEnums1860000000118 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "increment_type_enum" ADD VALUE IF NOT EXISTS 'RULES_UPDATE'`,
    );
    await queryRunner.query(
      `ALTER TYPE "salary_change_type_enum" ADD VALUE IF NOT EXISTS 'RULES_UPDATE'`,
    );
  }

  public async down(): Promise<void> {
    // Postgres cannot drop a value from an enum type; rows may already use it.
  }
}
