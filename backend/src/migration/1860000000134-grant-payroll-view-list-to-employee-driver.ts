import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Employees and drivers open Payroll > Payslip to see their own payslips (as with attendance):
 * GET /payroll returns only their own for these roles. The page needs payroll.view-list, so both
 * roles are given it. Nothing else of payroll (generate, edit, approve, pay) comes with it.
 */
export class GrantPayrollViewListToEmployeeDriver1860000000134 implements MigrationInterface {
  name = 'GrantPayrollViewListToEmployeeDriver1860000000134';

  private readonly roles = ['EMPLOYEE', 'DRIVER'];
  private readonly permission = 'payroll.view-list';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO role_permissions ("roleId", "permissionId")
       SELECT r.id, p.id
         FROM roles r
        CROSS JOIN permissions p
        WHERE UPPER(r.name) = ANY($1)
          AND p.name = $2
          AND NOT EXISTS (
            SELECT 1 FROM role_permissions rp
             WHERE rp."roleId" = r.id AND rp."permissionId" = p.id AND rp."deletedAt" IS NULL
          )`,
      [this.roles, this.permission],
    );
  }

  public async down(): Promise<void> {
    // Not revoked: these roles may have held it before this migration.
  }
}
