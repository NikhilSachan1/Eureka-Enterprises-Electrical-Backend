import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Removes permissions that nothing in web, mobile or backend checks:
 * - vehicle.qr-code           → vehicles have no QR code feature
 * - configuration.view.detail → left over from the old `.view.detail` naming
 * - sites.close               → no screen or endpoint uses it
 * - show_assignement_section  → mobile key (misspelt); the vehicle Assignment section is not permission-gated
 * - 14 mobile UI permissions (dashboard, assets, vehicles, attendance, helpdesk) the app never checks
 * - show_cancel_leave_button → any user can cancel their own pending leave, so the button is not gated
 *
 * Role grants and per-user overrides are removed first, then the permissions.
 */
export class RemoveUnusedPermissions1860000000123 implements MigrationInterface {
  name = 'RemoveUnusedPermissions1860000000123';

  private readonly permissions = [
    { name: 'vehicle.qr-code', module: 'vehicle', label: 'Vehicle QR Code', platform: 'web' },
    {
      name: 'configuration.view.detail',
      module: 'configuration',
      label: 'View Configuration Detail',
      platform: 'web',
    },
    { name: 'sites.close', module: 'sites', label: 'Close Site', platform: 'web' },
    {
      name: 'show_assignement_section',
      module: 'mobile_vehicles',
      label: 'Show Assignment Section',
      platform: 'mobile',
    },
    // mobile UI permissions the app never checks
    ...(
      [
        ['app_dashboard', 'dashboard', 'App Dashboard'],
        ['services_grid', 'dashboard', 'Services Grid'],
        ['show_web_app_banner', 'mobile_dashboard', 'Show Web App Banner'],
        ['show_notification_button', 'mobile_dashboard', 'Show Notification Button'],
        ['show_calibration_vehicles', 'mobile_vehicles', 'Show Calibration'],
        ['show_serial_number_vehicles', 'mobile_vehicles', 'Show Serial Number'],
        ['show_warranty_vehicles', 'mobile_vehicles', 'Show Warranty'],
        ['show_calibration', 'mobile_assets', 'Show Calibration'],
        ['show_cards', 'mobile_assets', 'Show Cards'],
        ['show_model', 'mobile_assets', 'Show Model'],
        ['show_serial_number', 'mobile_assets', 'Show Serial Number'],
        ['show_dropdown_button', 'mobile_attendance', 'Show Dropdown Button'],
        ['show_contacts', 'mobile_helpdesk', 'Show Contacts'],
        ['show_search', 'mobile_helpdesk', 'Show Search'],
        ['show_cancel_leave_button', 'mobile_leaves', 'Show Cancel Leave Button'],
      ] as const
    ).map(([name, module, label]) => ({ name, module, label, platform: 'mobile' })),
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    const names = this.permissions.map((p) => p.name);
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

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const p of this.permissions) {
      await queryRunner.query(
        `INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
         SELECT $1, $2, $3, $3, true, true, $4
         WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = $1)`,
        [p.name, p.module, p.label, p.platform],
      );
    }
  }
}
