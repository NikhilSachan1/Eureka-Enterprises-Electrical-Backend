import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Terminations are kept with the resignations, told apart by "type". A termination has no
 * resignation reason. Terminations recorded before this only on their settlement get a record.
 */
export class AddTerminationToResignations1870000000044 implements MigrationInterface {
  name = 'AddTerminationToResignations1870000000044';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "resignations"
         ADD COLUMN IF NOT EXISTS "type" varchar(20) NOT NULL DEFAULT 'RESIGNATION'`,
    );
    await queryRunner.query(`ALTER TABLE "resignations" ALTER COLUMN "reason" DROP NOT NULL`);
    await queryRunner.query(`
      INSERT INTO "resignations"
        ("userId", "type", "status", "note", "submittedOn", "requestedLastDate", "noticeDays",
         "lastWorkingDate", "acceptedAt", "issuedAt", "createdBy", "createdAt", "events")
      SELECT s."userId", 'TERMINATION', 'ACCEPTED', COALESCE(s."exitNote", ''), s."createdAt"::date,
             s."lastWorkingDate", 0, s."lastWorkingDate", s."createdAt", s."createdAt",
             s."createdBy", s."createdAt",
             jsonb_build_array(jsonb_build_object(
               'kind', 'TERMINATED', 'at', s."createdAt", 'by', s."createdBy",
               'note', s."exitNote", 'lastWorkingDate', s."lastWorkingDate"::text))
        FROM "final_settlements" s
       WHERE s."exitType" = 'TERMINATION' AND s."status" <> 'CANCELLED'
         AND s."resignationId" IS NULL AND s."deletedAt" IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM "resignations" r
            WHERE r."userId" = s."userId" AND r."deletedAt" IS NULL
              AND r."status" IN ('SUBMITTED', 'ACCEPTED')
         )
    `);
    await queryRunner.query(`
      UPDATE "final_settlements" s
         SET "resignationId" = r."id"
        FROM "resignations" r
       WHERE r."userId" = s."userId" AND r."type" = 'TERMINATION' AND r."status" = 'ACCEPTED'
         AND r."deletedAt" IS NULL AND s."exitType" = 'TERMINATION'
         AND s."status" <> 'CANCELLED' AND s."resignationId" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "resignations" WHERE "type" = 'TERMINATION'`);
    await queryRunner.query(`ALTER TABLE "resignations" ALTER COLUMN "reason" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "resignations" DROP COLUMN IF EXISTS "type"`);
  }
}
