import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Repairs applications stuck in Interview with a failed test. A pass moved them to Interview, the
 * rounds were cancelled (or interviews skipped), and the test result was then changed to failed:
 * nothing could be sent or scheduled. They go back to Shortlisted, as a result change now does,
 * with a history row by whoever changed the result.
 */
export class ShortlistFailedTestInterviewApplications1870000000053 implements MigrationInterface {
  name = 'ShortlistFailedTestInterviewApplications1870000000053';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      WITH latest_test AS (
        SELECT DISTINCT ON (t."applicationId")
               t."applicationId", t.status,
               COALESCE((t."resultChanges" -> -1 ->> 'by')::uuid, t."decidedBy") AS "actorId"
          FROM application_tests t
         WHERE t."deletedAt" IS NULL AND t.status <> 'CANCELLED'
         ORDER BY t."applicationId", t."sentAt" DESC
      ),
      stuck AS (
        SELECT a.id, lt."actorId"
          FROM job_applications a
          JOIN latest_test lt ON lt."applicationId" = a.id
         WHERE a."deletedAt" IS NULL
           AND a.status = 'INTERVIEW'
           AND lt.status = 'FAILED'
           AND lt."actorId" IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM application_interviews i
              WHERE i."applicationId" = a.id AND i."deletedAt" IS NULL AND i.status <> 'CANCELLED'
           )
      ),
      moved AS (
        UPDATE job_applications a
           SET status = 'SHORTLISTED', "statusChangedAt" = NOW(), "updatedAt" = NOW()
          FROM stuck s
         WHERE a.id = s.id
        RETURNING a.id, s."actorId"
      )
      INSERT INTO job_application_events
        ("applicationId", "fromStatus", "toStatus", note, "actorType", "actorId", "createdBy")
      SELECT id, 'INTERVIEW', 'SHORTLISTED',
             'The test result was changed to failed, so the application is back to Shortlisted.',
             'SYSTEM', "actorId", "actorId"
        FROM moved
    `);
  }

  public async down(): Promise<void> {
    // Data repair: the old status was a dead end, so it is not restored.
  }
}
