import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * These modules had separate `view-detail` and `view-list` permissions, but the backend never
 * checked `view-detail` and every role held both. Opening a record now needs `view-list` only.
 *
 * Anyone holding `view-detail` (by role or per-user override) is given `view-list` first, so
 * nobody loses access, then `view-detail` is removed.
 */
export class MergeViewDetailIntoViewList1860000000126 implements MigrationInterface {
  name = 'MergeViewDetailIntoViewList1860000000126';

  private readonly prefixes = [
    'announcement',
    'asset',
    'attendance',
    'contractor',
    'financials.vendors',
    'employee',
    'expense',
    'fuel',
    'leave',
    'payroll',
    'salary-structure',
    'vehicle',
    'vehicle-reading',
    'vehicle-service',
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const prefix of this.prefixes) {
      const detail = `${prefix}.view-detail`;
      const list = `${prefix}.view-list`;

      await queryRunner.query(
        `INSERT INTO role_permissions ("roleId", "permissionId")
         SELECT rp."roleId", l.id
           FROM role_permissions rp
           JOIN permissions d ON d.id = rp."permissionId" AND d.name = $1
           CROSS JOIN permissions l
          WHERE l.name = $2 AND l."deletedAt" IS NULL
            AND rp."isActive" = true AND rp."deletedAt" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM role_permissions x
               WHERE x."roleId" = rp."roleId" AND x."permissionId" = l.id AND x."deletedAt" IS NULL
            )`,
        [detail, list],
      );

      await queryRunner.query(
        `INSERT INTO user_permission_overrides ("userId", "permissionId", "isGranted")
         SELECT o."userId", l.id, true
           FROM user_permission_overrides o
           JOIN permissions d ON d.id = o."permissionId" AND d.name = $1
           CROSS JOIN permissions l
          WHERE l.name = $2 AND l."deletedAt" IS NULL
            AND o."isGranted" = true AND o."deletedAt" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM user_permission_overrides x
               WHERE x."userId" = o."userId" AND x."permissionId" = l.id AND x."deletedAt" IS NULL
            )`,
        [detail, list],
      );

      await queryRunner.query(
        `DELETE FROM role_permissions WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = $1)`,
        [detail],
      );
      await queryRunner.query(
        `DELETE FROM user_permission_overrides WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = $1)`,
        [detail],
      );
      await queryRunner.query(`DELETE FROM permissions WHERE name = $1`, [detail]);
    }
  }

  /** Puts `view-detail` back and grants it to every role that holds `view-list`. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const prefix of this.prefixes) {
      const detail = `${prefix}.view-detail`;
      const list = `${prefix}.view-list`;
      const module = prefix.split('.')[0];

      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, $2, $3, $3, true, true, 'web'
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [detail, module, `View ${prefix} detail`],
      );
      await queryRunner.query(
        `INSERT INTO role_permissions ("roleId", "permissionId")
         SELECT rp."roleId", d.id
           FROM role_permissions rp
           JOIN permissions l ON l.id = rp."permissionId" AND l.name = $2
           CROSS JOIN permissions d
          WHERE d.name = $1
            AND rp."isActive" = true AND rp."deletedAt" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM role_permissions x WHERE x."roleId" = rp."roleId" AND x."permissionId" = d.id
            )`,
        [detail, list],
      );
    }
  }
}
