import { MigrationInterface, QueryRunner } from 'typeorm';

/** Recruitment interviews: the rounds HR schedules for an application. */
export class CreateApplicationInterviews1870000000015 implements MigrationInterface {
  name = 'CreateApplicationInterviews1870000000015';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "application_interviews" (
        "id"                uuid NOT NULL DEFAULT uuid_generate_v4(),
        "applicationId"     uuid NOT NULL,
        "candidateId"       uuid NOT NULL,
        "roundNumber"       int NOT NULL,
        "roundType"         varchar(20) NOT NULL,
        "scheduledAt"       timestamp NOT NULL,
        "durationMinutes"   int NOT NULL,
        "mode"              varchar(20) NOT NULL,
        "location"          text,
        "meetingLink"       text,
        "interviewerUserId" uuid,
        "interviewerName"   varchar(150) NOT NULL,
        "candidateNote"     text,
        "status"            varchar(20) NOT NULL DEFAULT 'SCHEDULED',
        "reschedules"       jsonb NOT NULL DEFAULT '[]',
        "cancelledAt"       timestamp,
        "cancelledBy"       uuid,
        "cancelReason"      text,
        "completedAt"       timestamp,
        "completedBy"       uuid,
        "rating"            int,
        "feedback"          text,
        "feedbackAt"        timestamp,
        "feedbackBy"        uuid,
        "heldAt"            timestamp,
        "heldBy"            uuid,
        "heldNote"          text,
        "resultAt"          timestamp,
        "resultBy"          uuid,
        "resultNote"        text,
        "createdBy"         uuid,
        "updatedBy"         uuid,
        "deletedBy"         uuid,
        "createdAt"         timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"         timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"         timestamp,
        CONSTRAINT "PK_application_interviews" PRIMARY KEY ("id"),
        CONSTRAINT "FK_application_interviews_application" FOREIGN KEY ("applicationId")
          REFERENCES "job_applications"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_APPLICATION_INTERVIEW_APPLICATION" ON "application_interviews" ("applicationId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_APPLICATION_INTERVIEW_CANDIDATE" ON "application_interviews" ("candidateId")`,
    );
    // One unsettled round per application at a time.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_APPLICATION_INTERVIEW_OPEN" ON "application_interviews" ("applicationId")
      WHERE "deletedAt" IS NULL AND status IN ('SCHEDULED', 'COMPLETED', 'ON_HOLD')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "application_interviews"`);
  }
}
