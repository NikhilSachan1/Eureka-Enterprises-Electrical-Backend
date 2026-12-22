import { MigrationInterface, QueryRunner } from 'typeorm';

/** Resignations: sent by the employee, decided by HR. */
export class CreateResignations1870000000035 implements MigrationInterface {
  name = 'CreateResignations1870000000035';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "resignations" (
        "id"                uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId"            uuid NOT NULL,
        "status"            varchar(20) NOT NULL DEFAULT 'SUBMITTED',
        "reason"            varchar(30) NOT NULL,
        "note"              text NOT NULL,
        "submittedOn"       date NOT NULL,
        "requestedLastDate" date NOT NULL,
        "noticeDays"        int NOT NULL,
        "lastWorkingDate"   date,
        "shortNoticeAction" varchar(10),
        "acceptedAt"        timestamp,
        "issueNumber"       int NOT NULL DEFAULT 1,
        "issuedAt"          timestamp,
        "letterKey"         varchar(500),
        "events"            jsonb NOT NULL DEFAULT '[]',
        "createdBy"         uuid,
        "updatedBy"         uuid,
        "deletedBy"         uuid,
        "createdAt"         timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"         timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"         timestamp,
        CONSTRAINT "PK_resignations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_resignations_user" FOREIGN KEY ("userId")
          REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_RESIGNATION_USER" ON "resignations" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_RESIGNATION_STATUS" ON "resignations" ("status")`,
    );
    // One live resignation per employee; closed ones stay as history.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_RESIGNATION_LIVE" ON "resignations" ("userId")
      WHERE "deletedAt" IS NULL AND status IN ('SUBMITTED', 'ACCEPTED')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "resignations"`);
  }
}
