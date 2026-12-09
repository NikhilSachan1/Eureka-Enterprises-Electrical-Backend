import { MigrationInterface, QueryRunner } from 'typeorm';

/** Recruitment: the candidate profile (one row each) and uploaded documents. */
export class CreateCandidateProfiles1870000000007 implements MigrationInterface {
  name = 'CreateCandidateProfiles1870000000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "candidate_profiles" (
        "id"                uuid NOT NULL DEFAULT uuid_generate_v4(),
        "candidateId"       uuid NOT NULL,
        "dateOfBirth"       date,
        "gender"            varchar(10),
        "addressLine"       varchar(255),
        "city"              varchar(100),
        "state"             varchar(100),
        "pincode"           varchar(6),
        "linkedinUrl"       varchar(255),
        "willingToRelocate" boolean,
        "isFresher"         boolean,
        "education"         jsonb NOT NULL DEFAULT '[]',
        "experience"        jsonb NOT NULL DEFAULT '[]',
        "skills"            text[] NOT NULL DEFAULT '{}',
        "currentCtc"        numeric(12,2),
        "expectedCtc"       numeric(12,2),
        "noticePeriodDays"  int,
        "isServingNotice"   boolean NOT NULL DEFAULT false,
        "lastWorkingDay"    date,
        "createdBy"         uuid,
        "updatedBy"         uuid,
        "deletedBy"         uuid,
        "createdAt"         timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"         timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"         timestamp,
        CONSTRAINT "PK_candidate_profiles" PRIMARY KEY ("id"),
        CONSTRAINT "FK_candidate_profiles_candidate" FOREIGN KEY ("candidateId")
          REFERENCES "candidates"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_CANDIDATE_PROFILE_CANDIDATE" ON "candidate_profiles" ("candidateId")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "candidate_documents" (
        "id"          uuid NOT NULL DEFAULT uuid_generate_v4(),
        "candidateId" uuid NOT NULL,
        "type"        varchar(30) NOT NULL,
        "fileKey"     varchar(500) NOT NULL,
        "fileName"    varchar(255) NOT NULL,
        "mimeType"    varchar(150) NOT NULL,
        "sizeBytes"   int NOT NULL,
        "createdBy"   uuid,
        "updatedBy"   uuid,
        "deletedBy"   uuid,
        "createdAt"   timestamp NOT NULL DEFAULT NOW(),
        "updatedAt"   timestamp NOT NULL DEFAULT NOW(),
        "deletedAt"   timestamp,
        CONSTRAINT "PK_candidate_documents" PRIMARY KEY ("id"),
        CONSTRAINT "FK_candidate_documents_candidate" FOREIGN KEY ("candidateId")
          REFERENCES "candidates"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CANDIDATE_DOCUMENT_CANDIDATE" ON "candidate_documents" ("candidateId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "candidate_documents"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "candidate_profiles"`);
  }
}
