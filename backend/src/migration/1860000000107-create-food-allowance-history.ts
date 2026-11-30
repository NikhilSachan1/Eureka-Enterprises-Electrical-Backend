import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateFoodAllowanceHistory1860000000107 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_food_allowance_history" (
        "id"             UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
        "userId"         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        "amount"         DECIMAL(10,2),
        "effectiveFrom"  DATE        NOT NULL,
        "effectiveTo"    DATE,
        "changedBy"      UUID        NOT NULL REFERENCES users(id),
        "changedAt"      TIMESTAMPTZ NOT NULL DEFAULT now(),
        "remarks"        TEXT
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_FOOD_ALLOWANCE_HISTORY_USER_ID"
        ON "user_food_allowance_history" ("userId")
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_FOOD_ALLOWANCE_HISTORY_EFFECTIVE"
        ON "user_food_allowance_history" ("userId", "effectiveFrom", "effectiveTo")
    `);

    // Back-fill from salary_change_logs: every row that carried a foodAllowance value
    // becomes one history entry.  effectiveFrom = salary_structure.effectiveFrom for that
    // change; effectiveTo = the next change's effectiveFrom - 1 day (NULL for the last row).
    // This reconstructs the full timeline from existing production data.
    await queryRunner.query(`
      WITH ranked AS (
        SELECT
          ss."userId",
          (scl."newValues"->>'foodAllowance')::numeric          AS amount,
          ss."effectiveFrom"                                    AS effective_from,
          scl."changedBy",
          scl."changedAt",
          scl.reason,
          ROW_NUMBER() OVER (
            PARTITION BY ss."userId"
            ORDER BY ss."effectiveFrom" ASC, scl."changedAt" ASC
          ) AS rn,
          COUNT(*) OVER (PARTITION BY ss."userId")              AS total
        FROM salary_change_logs scl
        JOIN salary_structures ss ON ss.id = scl."salaryStructureId"
        WHERE (scl."newValues"->>'foodAllowance') IS NOT NULL
          AND (scl."newValues"->>'foodAllowance') <> ''
      ),
      with_next AS (
        SELECT
          r."userId",
          r.amount,
          r.effective_from,
          r."changedBy",
          r."changedAt",
          r.reason,
          LEAD(r.effective_from) OVER (
            PARTITION BY r."userId" ORDER BY r.effective_from ASC, r."changedAt" ASC
          ) AS next_effective_from
        FROM ranked r
      )
      INSERT INTO "user_food_allowance_history"
        ("userId", "amount", "effectiveFrom", "effectiveTo", "changedBy", "changedAt", "remarks")
      SELECT
        wn."userId",
        wn.amount,
        wn.effective_from,
        CASE
          WHEN wn.next_effective_from IS NOT NULL
          THEN (wn.next_effective_from - interval '1 day')::date
          ELSE NULL
        END,
        wn."changedBy",
        wn."changedAt",
        wn.reason
      FROM with_next wn
      ON CONFLICT DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "user_food_allowance_history"`);
  }
}
