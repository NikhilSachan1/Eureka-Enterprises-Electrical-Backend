import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migrations 024 and 025 moved every AVAILABLE asset and vehicle to AT_OFFICE, but wrote no event, so
 * their history did not show the change. This adds one MARKED_AT_OFFICE event, by the system user,
 * to each asset and vehicle that is AT_OFFICE today and did not get there through the app.
 *
 * Skipped: those whose latest handover-type event already puts them at the office
 * (RETURN_ACCEPTED, REPAIR_RETURNED, EXTERNAL_RETURNED) or is MARKED_AT_OFFICE, so a second run
 * adds nothing.
 *
 * MARKED_AT_OFFICE is also added to `asset_event_types` and `vehicle_event_types`, so history and
 * filters show "Marked at Office". The events carry `metadata.source`, so `down` removes only these.
 */
export class BackfillAtOfficeEvents1870000000026 implements MigrationInterface {
  name = 'BackfillAtOfficeEvents1870000000026';

  private static readonly SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000001';

  private static readonly SOURCE = 'BACKFILL_AT_OFFICE';

  private static readonly EVENT_TYPE = 'MARKED_AT_OFFICE';

  private static readonly REMARK =
    'Marked at office: the item was available when the At Office status was introduced';

  // Latest-event types that already explain why the item is at the office.
  private static readonly AT_OFFICE_EVENTS = [
    'RETURN_ACCEPTED',
    'REPAIR_RETURNED',
    'EXTERNAL_RETURNED',
    'MARKED_AT_OFFICE',
  ];

  // The events that change who holds the item, read to find its latest one.
  private static readonly HOLDER_EVENTS = [
    'ASSET_ADDED',
    'VEHICLE_ADDED',
    'AVAILABLE',
    'ASSIGNED',
    'HANDOVER_INITIATED',
    'HANDOVER_ACCEPTED',
    'HANDOVER_AUTO_ACCEPTED',
    'HANDOVER_REJECTED',
    'HANDOVER_CANCELLED',
    'RETURN_INITIATED',
    'RETURN_ACCEPTED',
    'RETURN_REJECTED',
    'RETURN_CANCELLED',
    'DEALLOCATED',
    'LOST',
    'RECOVERED',
    'SENT_FOR_REPAIR',
    'REPAIR_RETURNED',
    'EXTERNAL_HANDOVER',
    'EXTERNAL_RETURNED',
    'MARKED_AT_OFFICE',
  ];

  private static readonly TARGETS = [
    {
      configKey: 'asset_event_types',
      module: 'asset',
      events: 'assets_events',
      masters: 'asset_masters',
      versions: 'asset_versions',
      masterId: 'assetMasterId',
    },
    {
      configKey: 'vehicle_event_types',
      module: 'vehicle',
      events: 'vehicles_events',
      masters: 'vehicle_masters',
      versions: 'vehicle_versions',
      masterId: 'vehicleMasterId',
    },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    const self = BackfillAtOfficeEvents1870000000026;
    const option = { value: self.EVENT_TYPE, label: 'Marked at Office' };

    for (const t of self.TARGETS) {
      await queryRunner.query(
        `UPDATE config_settings cs
            SET value = COALESCE(cs.value, '[]'::jsonb) || jsonb_build_array($1::jsonb),
                "updatedAt" = NOW()
           FROM configurations c
          WHERE c.id = cs."configId"
            AND c.key = $3
            AND c.module = $4
            AND cs."deletedAt" IS NULL
            AND jsonb_typeof(COALESCE(cs.value, '[]'::jsonb)) = 'array'
            AND NOT EXISTS (
              SELECT 1 FROM jsonb_array_elements(COALESCE(cs.value, '[]'::jsonb)) e
               WHERE e->>'value' = $2)`,
        [JSON.stringify(option), option.value, t.configKey, t.module],
      );

      await queryRunner.query(
        `INSERT INTO ${t.events} ("${t.masterId}", "eventType", "fromUser", "toUser", metadata, "createdBy", "createdAt", "updatedAt")
         SELECT m.id,
                $1,
                NULL,
                NULL,
                jsonb_build_object('remark', $2::text, 'source', $3::text),
                $4::uuid,
                NOW(),
                NOW()
           FROM ${t.masters} m
           JOIN ${t.versions} v
             ON v."${t.masterId}" = m.id
            AND v."isActive" = true
            AND v."deletedAt" IS NULL
           LEFT JOIN LATERAL (
             SELECT e."eventType"
               FROM ${t.events} e
              WHERE e."${t.masterId}" = m.id
                AND e."deletedAt" IS NULL
                AND e."eventType" = ANY($5)
              ORDER BY e."createdAt" DESC, e.id DESC
              LIMIT 1
           ) latest ON true
          WHERE m."deletedAt" IS NULL
            AND v.status = 'AT_OFFICE'
            AND (latest."eventType" IS NULL OR NOT (latest."eventType" = ANY($6)))`,
        [
          self.EVENT_TYPE,
          self.REMARK,
          self.SOURCE,
          self.SYSTEM_USER_ID,
          self.HOLDER_EVENTS,
          self.AT_OFFICE_EVENTS,
        ],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const self = BackfillAtOfficeEvents1870000000026;

    for (const t of self.TARGETS) {
      await queryRunner.query(
        `DELETE FROM ${t.events} WHERE "eventType" = $1 AND metadata->>'source' = $2`,
        [self.EVENT_TYPE, self.SOURCE],
      );

      await queryRunner.query(
        `UPDATE config_settings cs
            SET value = COALESCE(
                  (SELECT jsonb_agg(e) FROM jsonb_array_elements(cs.value) e
                    WHERE e->>'value' <> $1),
                  '[]'::jsonb),
                "updatedAt" = NOW()
           FROM configurations c
          WHERE c.id = cs."configId"
            AND c.key = $2
            AND c.module = $3
            AND cs."deletedAt" IS NULL
            AND jsonb_typeof(cs.value) = 'array'`,
        [self.EVENT_TYPE, t.configKey, t.module],
      );
    }
  }
}
