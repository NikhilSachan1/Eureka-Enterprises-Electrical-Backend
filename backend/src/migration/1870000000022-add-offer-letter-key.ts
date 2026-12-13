import { MigrationInterface, QueryRunner } from 'typeorm';

/** The offer letter PDF of each offer version: built when first opened, stamped on acceptance. */
export class AddOfferLetterKey1870000000022 implements MigrationInterface {
  name = 'AddOfferLetterKey1870000000022';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "application_offers" ADD COLUMN IF NOT EXISTS "letterKey" varchar(500)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "application_offers" DROP COLUMN IF EXISTS "letterKey"`);
  }
}
