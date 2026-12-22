import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The earlier times an employee worked here. Written when they rejoin: the period that ended,
 * from its joining date to its last working day, with the exit that ended it. The period they
 * are in now is read from the user, so nothing is backfilled.
 */
export class CreateEmploymentPeriods1870000000048 implements MigrationInterface {
  name = 'CreateEmploymentPeriods1870000000048';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "employment_periods" (
        "id"            uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId"        uuid NOT NULL,
        "joinedOn"      date,
        "leftOn"        date,
        "resignationId" uuid,
        "rejoinedOn"    date NOT NULL,
        "createdBy"     uuid,
        "createdAt"     timestamp NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_employment_periods" PRIMARY KEY ("id"),
        CONSTRAINT "FK_employment_periods_user" FOREIGN KEY ("userId")
          REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_employment_periods_resignation" FOREIGN KEY ("resignationId")
          REFERENCES "resignations"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_EMPLOYMENT_PERIOD_USER" ON "employment_periods" ("userId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "employment_periods"`);
  }
}
