import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Activity trail for payroll (one row per generate / edit / approve / pay / cancel), shown as
 * the payslip timeline. Existing payroll is back-filled from what it already stores:
 * generatedAt/createdBy, manualOverrides (one EDITED row per edit), approvedAt/approvedBy,
 * paidAt/paidBy and cancelledAt/cancelledBy/remarks.
 */
export class CreatePayrollStatusLogs1860000000128 implements MigrationInterface {
  name = 'CreatePayrollStatusLogs1860000000128';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payroll_status_logs" (
        "id"          uuid NOT NULL DEFAULT uuid_generate_v4(),
        "payrollId"   uuid NOT NULL,
        "action"      varchar(20) NOT NULL,
        "fromStatus"  varchar(20),
        "toStatus"    varchar(20),
        "remarks"     text,
        "changes"     jsonb,
        "createdBy"   uuid,
        "updatedBy"   uuid,
        "deletedBy"   uuid,
        "createdAt"   TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"   TIMESTAMP NOT NULL DEFAULT now(),
        "deletedAt"   TIMESTAMP,
        CONSTRAINT "PK_payroll_status_logs" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payroll_status_logs_payroll" FOREIGN KEY ("payrollId")
          REFERENCES "payroll"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_payroll_status_logs_created_by" FOREIGN KEY ("createdBy")
          REFERENCES "users"("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_PAYROLL_STATUS_LOG_PAYROLL" ON "payroll_status_logs" ("payrollId")
    `);

    // Back-fill only payroll that has no trail yet, so re-running is harmless.
    const noLogs = `NOT EXISTS (SELECT 1 FROM "payroll_status_logs" l WHERE l."payrollId" = p.id)`;

    await queryRunner.query(`
      INSERT INTO "payroll_status_logs" ("payrollId", action, "fromStatus", "toStatus", remarks, changes, "createdBy", "createdAt", "updatedAt")
      SELECT id, action, "fromStatus", "toStatus", remarks, changes, "createdBy", at, at
        FROM (
          SELECT p.id, 'GENERATED' AS action, NULL AS "fromStatus", 'DRAFT' AS "toStatus",
                 NULL AS remarks, NULL::jsonb AS changes, p."createdBy",
                 COALESCE(p."generatedAt", p."createdAt") AS at
            FROM "payroll" p WHERE ${noLogs}

          UNION ALL
          SELECT p.id, 'EDITED', 'DRAFT', 'DRAFT', NULL,
                 jsonb_object_agg(o.key, jsonb_build_object('from', (o.value->>'original')::numeric, 'to', (o.value->>'value')::numeric)),
                 (o.value->>'editedBy')::uuid,
                 (o.value->>'editedAt')::timestamp
            FROM "payroll" p, jsonb_each(COALESCE(p."manualOverrides", '{}'::jsonb)) o
           WHERE ${noLogs}
           GROUP BY p.id, o.value->>'editedBy', o.value->>'editedAt'

          UNION ALL
          SELECT p.id, 'APPROVED', NULL, 'APPROVED', NULL, NULL, p."approvedBy", p."approvedAt"
            FROM "payroll" p WHERE p."approvedAt" IS NOT NULL AND ${noLogs}

          UNION ALL
          SELECT p.id, 'PAID', 'APPROVED', 'PAID', NULL, NULL, p."paidBy", p."paidAt"
            FROM "payroll" p WHERE p."paidAt" IS NOT NULL AND ${noLogs}

          UNION ALL
          SELECT p.id, 'CANCELLED', NULL, 'CANCELLED', p.remarks, NULL, p."cancelledBy",
                 COALESCE(p."cancelledAt", p."updatedAt", p."createdAt")
            FROM "payroll" p WHERE p.status = 'CANCELLED' AND ${noLogs}
        ) events
       WHERE at IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "payroll_status_logs"`);
  }
}
