import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Advance payments and payment requests checked `.approve` on both their approve and reject
 * endpoints. Each now has its own `.reject` permission.
 *
 * So that nobody loses access, every role holding `.approve` today gets `.reject` too, and every
 * per-user override on `.approve` (grant or deny) is copied onto `.reject`. After this the two can
 * be granted separately from the Roles screen.
 */
export class SplitRejectPermissions1860000000125 implements MigrationInterface {
  name = 'SplitRejectPermissions1860000000125';

  private readonly pairs: {
    approve: string;
    reject: string;
    label: string;
    description: string;
  }[] = [
    {
      approve: 'financials.advance-payments.approve',
      reject: 'financials.advance-payments.reject',
      label: 'Reject Advance Payment',
      description: 'Reject an advance payment with a reason',
    },
    {
      approve: 'financials.payment-requests.approve',
      reject: 'financials.payment-requests.reject',
      label: 'Reject Payment Request',
      description: 'Reject a payment request',
    },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { approve, reject, label, description } of this.pairs) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, 'financials', $2, $3, true, true, 'web'
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [reject, label, description],
      );

      await queryRunner.query(
        `INSERT INTO role_permissions ("roleId", "permissionId")
         SELECT rp."roleId", rej.id
           FROM role_permissions rp
           JOIN permissions app ON app.id = rp."permissionId" AND app.name = $1
           CROSS JOIN permissions rej
          WHERE rej.name = $2
            AND rp."isActive" = true AND rp."deletedAt" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM role_permissions x
               WHERE x."roleId" = rp."roleId" AND x."permissionId" = rej.id AND x."deletedAt" IS NULL
            )`,
        [approve, reject],
      );

      await queryRunner.query(
        `INSERT INTO user_permission_overrides ("userId", "permissionId", "isGranted")
         SELECT o."userId", rej.id, o."isGranted"
           FROM user_permission_overrides o
           JOIN permissions app ON app.id = o."permissionId" AND app.name = $1
           CROSS JOIN permissions rej
          WHERE rej.name = $2
            AND o."deletedAt" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM user_permission_overrides x
               WHERE x."userId" = o."userId" AND x."permissionId" = rej.id AND x."deletedAt" IS NULL
            )`,
        [approve, reject],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const names = this.pairs.map((p) => p.reject);
    await queryRunner.query(
      `DELETE FROM role_permissions WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [names],
    );
    await queryRunner.query(
      `DELETE FROM user_permission_overrides WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [names],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [names]);
  }
}
