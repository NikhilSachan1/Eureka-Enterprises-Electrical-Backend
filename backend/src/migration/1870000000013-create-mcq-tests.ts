import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Recruitment MCQ test: the question bank, the test sent to each shortlisted application, and
 * HR's permissions for the bank.
 */
export class CreateMcqTests1870000000013 implements MigrationInterface {
  name = 'CreateMcqTests1870000000013';

  private readonly permissionNames = ['recruitment.mcq.view-list', 'recruitment.mcq.manage'];

  private readonly auditColumns = `
    "createdBy" uuid,
    "updatedBy" uuid,
    "deletedBy" uuid,
    "createdAt" timestamp NOT NULL DEFAULT NOW(),
    "updatedAt" timestamp NOT NULL DEFAULT NOW(),
    "deletedAt" timestamp`;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcq_questions" (
        "id"                 uuid NOT NULL DEFAULT uuid_generate_v4(),
        "question"           text NOT NULL,
        "options"            jsonb NOT NULL,
        "correctIndexes"     jsonb NOT NULL,
        "normalizedQuestion" text NOT NULL,
        "isActive"           boolean NOT NULL DEFAULT true,
        ${this.auditColumns},
        CONSTRAINT "PK_mcq_questions" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_MCQ_QUESTION_ACTIVE" ON "mcq_questions" ("isActive")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_MCQ_QUESTION_NORMALIZED" ON "mcq_questions" ("normalizedQuestion")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "application_tests" (
        "id"               uuid NOT NULL DEFAULT uuid_generate_v4(),
        "applicationId"    uuid NOT NULL,
        "candidateId"      uuid NOT NULL,
        "questionCount"    int NOT NULL,
        "marksPerQuestion" int NOT NULL,
        "totalMarks"       int NOT NULL,
        "passMarks"        int NOT NULL,
        "durationMinutes"  int NOT NULL,
        "questions"        jsonb NOT NULL,
        "answers"          jsonb NOT NULL DEFAULT '{}',
        "status"           varchar(20) NOT NULL DEFAULT 'SENT',
        "sentAt"           timestamp NOT NULL,
        "startedAt"        timestamp,
        "deadlineAt"       timestamp,
        "submittedAt"      timestamp,
        "isAutoSubmitted"  boolean NOT NULL DEFAULT false,
        "autoSubmitReason" varchar(20),
        "tabSwitchCount"   int NOT NULL DEFAULT 0,
        "correctCount"     int,
        "score"            int,
        "decidedAt"        timestamp,
        "decidedBy"        uuid,
        "note"             text,
        "cancelledAt"      timestamp,
        ${this.auditColumns},
        CONSTRAINT "PK_application_tests" PRIMARY KEY ("id"),
        CONSTRAINT "FK_application_tests_application" FOREIGN KEY ("applicationId")
          REFERENCES "job_applications"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_APPLICATION_TEST_APPLICATION" ON "application_tests" ("applicationId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_APPLICATION_TEST_CANDIDATE" ON "application_tests" ("candidateId")`,
    );
    // One unfinished test per application at a time.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_APPLICATION_TEST_OPEN" ON "application_tests" ("applicationId")
      WHERE "deletedAt" IS NULL AND status IN ('SENT', 'IN_PROGRESS', 'SUBMITTED')
    `);

    await queryRunner.query(`
      INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
      VALUES
        ('recruitment.mcq.view-list', 'recruitment', 'View MCQ Bank',   'See the MCQ question bank',                                    false, false, 'web'),
        ('recruitment.mcq.manage',    'recruitment', 'Manage MCQ Bank', 'Add, import, edit and delete MCQ questions',                   false, false, 'web')
      ON CONFLICT DO NOTHING
    `);
    await queryRunner.query(
      `
      INSERT INTO role_permissions ("roleId", "permissionId", "isActive")
      SELECT r.id, p.id, true
      FROM roles r, permissions p
      WHERE r.name = ANY($1) AND p.name = ANY($2) AND r."deletedAt" IS NULL
      ON CONFLICT DO NOTHING
      `,
      [['SUPER_ADMIN', 'ADMIN', 'HR'], this.permissionNames],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM role_permissions
       WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [this.permissionNames],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [this.permissionNames]);
    await queryRunner.query(`DROP TABLE IF EXISTS "application_tests"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "mcq_questions"`);
  }
}
