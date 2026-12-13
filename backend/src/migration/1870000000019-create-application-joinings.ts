import { MigrationInterface, QueryRunner } from 'typeorm';

/** Joining letters: sent by HR, accepted by the candidate, then the joining that makes an employee. */
export class CreateApplicationJoinings1870000000019 implements MigrationInterface {
  name = 'CreateApplicationJoinings1870000000019';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "application_joinings" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "applicationId" uuid NOT NULL,
        "candidateId"   uuid NOT NULL,
        "offerId"       uuid NOT NULL,
        "status"        varchar(20) NOT NULL DEFAULT 'SENT',
        "issueNumber"   int NOT NULL DEFAULT 1,
        "issuedAt"      timestamp NOT NULL,
        "letterKey"     varchar(500),
        "acceptedAt"    timestamp,
        "joinedAt"      timestamp,
        "userId"        uuid,
        "employeeId"    varchar(50),
        "events"        jsonb NOT NULL DEFAULT '[]',
        "createdBy"     uuid,
        "updatedBy"     uuid,
        "deletedBy"     uuid,
        "createdAt"     timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"     timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"     timestamp,
        CONSTRAINT "PK_application_joinings" PRIMARY KEY ("id"),
        CONSTRAINT "FK_application_joinings_application" FOREIGN KEY ("applicationId")
          REFERENCES "job_applications"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_application_joinings_offer" FOREIGN KEY ("offerId")
          REFERENCES "application_offers"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_APPLICATION_JOINING_APPLICATION" ON "application_joinings" ("applicationId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_APPLICATION_JOINING_CANDIDATE" ON "application_joinings" ("candidateId")`,
    );
    // One live letter per application; a cancelled one does not count.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_APPLICATION_JOINING_LIVE" ON "application_joinings" ("applicationId")
      WHERE "deletedAt" IS NULL AND status <> 'CANCELLED'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "application_joinings"`);
  }
}
