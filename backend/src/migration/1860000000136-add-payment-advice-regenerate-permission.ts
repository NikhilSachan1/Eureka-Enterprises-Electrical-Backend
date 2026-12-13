import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Permission for the on-demand "Regenerate Payment Advice" action on bank transfers
 * (POST bank-transfers/:id/regenerate-advice). Its own permission rather than reusing bank-transfer
 * edit, so who may rebuild the PDF sent to vendors is decided separately. SUPER_ADMIN and ADMIN get
 * it by default; other roles can be given it from the Roles screen.
 */
export class AddPaymentAdviceRegeneratePermission1860000000136 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
      VALUES
        ('financials.payment-advices.regenerate', 'financials', 'Regenerate Payment Advices',
         'Rebuild a bank transfer''s payment advice PDF with the latest details', false, false, 'web')
      ON CONFLICT DO NOTHING
    `);

    await queryRunner.query(`
      INSERT INTO role_permissions ("roleId", "permissionId", "isActive")
      SELECT r.id, p.id, true
      FROM roles r, permissions p
      WHERE r.name IN ('SUPER_ADMIN', 'ADMIN')
        AND p.name = 'financials.payment-advices.regenerate'
        AND r."deletedAt" IS NULL
      ON CONFLICT DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM role_permissions
      WHERE "permissionId" IN (
        SELECT id FROM permissions WHERE name = 'financials.payment-advices.regenerate'
      )
    `);
    await queryRunner.query(`
      DELETE FROM permissions WHERE name = 'financials.payment-advices.regenerate'
    `);
  }
}
