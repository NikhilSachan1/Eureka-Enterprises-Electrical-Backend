import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Company policy sections (rich text, ordered, with version history), HR's permission to manage
 * them, and a basic set of default policies HR can edit. Employees and candidates read the active
 * ones; offer and appointment letters print them as an annexure.
 */
export class CreateCompanyPolicies1870000000021 implements MigrationInterface {
  name = 'CreateCompanyPolicies1870000000021';

  private readonly permissionNames = ['company-policy.manage'];
  private readonly permissionModule = 'company-policy';

  private readonly auditColumns = `
    "createdBy" uuid,
    "updatedBy" uuid,
    "deletedBy" uuid,
    "createdAt" timestamp NOT NULL DEFAULT NOW(),
    "updatedAt" timestamp NOT NULL DEFAULT NOW(),
    "deletedAt" timestamp`;

  /** Basic defaults; HR is expected to adjust the figures to the company's practice. */
  private readonly defaults: { title: string; content: string }[] = [
    {
      title: 'General Terms of Employment',
      content: `
<p>These policies apply to every employee of the company, on probation or confirmed, at the office or at a site. They form part of the offer letter and the appointment letter.</p>
<ul>
<li>Your appointment is subject to the documents you gave being true and complete. A false document or detail can end the appointment at any time.</li>
<li>You will work at the office or at any site the company assigns, and may be transferred to another site, project or location as work needs.</li>
<li>You will not take up any other job, business or paid work while employed with the company without written permission from management.</li>
<li>The company may change these policies. Changes are shown in the ERP under Company Policy and apply from the date shown.</li>
</ul>`,
    },
    {
      title: 'Working Hours and Attendance',
      content: `
<ul>
<li>Office hours are <strong>9:30 am to 6:30 pm, Monday to Saturday</strong>, with a 30-minute lunch break. Site hours follow the site in-charge and the client's schedule.</li>
<li>Mark your attendance in the ERP every working day. A day with no attendance is treated as absent unless it is regularised.</li>
<li>Coming in more than 15 minutes late three times in a month counts as half a day of leave.</li>
<li>Work on a Sunday or a company holiday must be approved by your reporting manager. Approved holiday work is credited as per the leave rules.</li>
<li>If you cannot come to work, tell your reporting manager before the start of the day.</li>
</ul>`,
    },
    {
      title: 'Leave Policy',
      content: `
<p>The leave year runs from <strong>1 April to 31 March</strong>.</p>
<ul>
<li><strong>Paid leave: 12 days a year</strong>, earned month by month (1 day a month) based on attendance. Your balance is shown in the ERP under Leave.</li>
<li>Leave earned during probation can be used after the first month of service.</li>
<li>Apply for planned leave in the ERP at least <strong>3 working days</strong> in advance. Leave is taken only after it is approved.</li>
<li>For sudden illness or an emergency, inform your manager the same day and apply in the ERP within 2 days of returning. Sick leave of more than 2 days needs a medical certificate.</li>
<li>Leave beyond your balance, or absence without approval, is <strong>leave without pay (LWP)</strong>.</li>
<li>Unused paid leave is not carried forward to the next leave year and is not paid out, unless management decides otherwise.</li>
<li>Leave is generally not allowed during the notice period. Leave taken during the notice period may extend the last working day.</li>
</ul>`,
    },
    {
      title: 'Holidays',
      content: `
<ul>
<li>The company publishes its list of paid holidays at the start of each leave year, including national holidays (26 January, 15 August, 2 October) and main festivals.</li>
<li>Holidays are shown in the ERP calendar.</li>
<li>Site staff may be asked to work on a holiday when the client's work needs it. Such work is credited as per the leave rules.</li>
</ul>`,
    },
    {
      title: 'Probation and Confirmation',
      content: `
<ul>
<li>New employees serve a probation period, stated in the offer and appointment letter (usually <strong>6 months</strong>).</li>
<li>Your work, attendance and conduct are reviewed before the probation ends. The company may confirm you, extend the probation, or end the appointment.</li>
<li>Confirmation is given in writing. Until then you remain on probation.</li>
<li>During probation either side can end the employment with the shorter notice period stated in your letter.</li>
</ul>`,
    },
    {
      title: 'Notice Period and Resignation',
      content: `
<ul>
<li>To resign, submit your resignation in the ERP. HR approves it and gives you your last working day.</li>
<li>The notice period is stated in your letter: usually <strong>15 days during probation</strong> and <strong>30 days after confirmation</strong>.</li>
<li>If you leave without serving the full notice, the shortfall may be recovered from your final settlement at your gross daily salary, unless management waives it.</li>
<li>Before you leave, hand over your work, files, tools, assets, ID card, SIM card, vehicle and any company property, and settle advances and expenses.</li>
<li>Your full and final settlement is paid after the clearance is complete, usually within 45 days of the last working day.</li>
<li>The company may end employment with notice, or with salary in place of notice. It may end employment without notice for serious misconduct.</li>
</ul>`,
    },
    {
      title: 'Salary and Payroll',
      content: `
<ul>
<li>Salary is paid monthly into your bank account, usually by the <strong>7th of the next month</strong>, based on the attendance recorded in the ERP.</li>
<li>Statutory deductions (PF, ESIC, professional tax and income tax) are made as per law. Your payslip is available in the ERP.</li>
<li>Salary details are confidential. Do not discuss them with other employees.</li>
<li>Salary revisions are made on review of your performance and are not automatic.</li>
</ul>`,
    },
    {
      title: 'Travel, Site and Expense Policy',
      content: `
<ul>
<li>Travel for work must be approved by your reporting manager beforehand.</li>
<li>Claim work expenses (travel, fuel, food at site, materials) in the ERP with bills, within <strong>7 days</strong> of spending.</li>
<li>Advances taken must be settled with bills. Unsettled advances are recovered from salary or the final settlement.</li>
<li>Company vehicles and fuel cards are for work use only. Keep the vehicle log up to date in the ERP.</li>
</ul>`,
    },
    {
      title: 'Safety at Site',
      content: `
<ul>
<li>Electrical work is dangerous. Follow every safety rule of the company and the client at all times.</li>
<li>Wear the safety gear given to you (helmet, safety shoes, gloves, harness at height) on every site.</li>
<li>Never work on a live line or panel without the permit and isolation required. Lock out and tag out before work.</li>
<li>Report any accident, injury, near miss or unsafe condition to the site in-charge at once.</li>
<li>Coming to a site under the influence of alcohol or drugs is serious misconduct.</li>
</ul>`,
    },
    {
      title: 'Code of Conduct',
      content: `
<ul>
<li>Treat colleagues, clients and vendors with respect. Harassment of any kind, including sexual harassment, is not tolerated and is dealt with as per law.</li>
<li>Be honest in attendance, expenses, measurements and reports.</li>
<li>Do not accept gifts, money or favours from clients, vendors or contractors that could affect your work.</li>
<li>Keep the office and sites clean. Smoking and alcohol are not allowed at the office or on site.</li>
<li>Use company phones, laptops, email and the ERP for work. Do not share your ERP login with anyone.</li>
</ul>`,
    },
    {
      title: 'Confidentiality and Company Property',
      content: `
<ul>
<li>Do not share drawings, prices, tenders, client details, salary details or any other company information outside the company, during or after your employment.</li>
<li>Tools, assets, vehicles, documents and data given to you belong to the company. Take care of them and return them when asked or when you leave.</li>
<li>Loss or damage caused by negligence may be recovered from you.</li>
</ul>`,
    },
    {
      title: 'Disciplinary Action',
      content: `
<p>Breaking these policies can lead to a warning, recovery of loss, suspension or termination, depending on how serious it is. Serious misconduct includes theft, fraud, false documents or bills, violence, harassment, working under the influence, and deliberate breach of safety rules.</p>
<p>Before major action you will be told what is alleged and given a chance to explain.</p>`,
    },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "company_policies" (
        "id"        uuid NOT NULL DEFAULT uuid_generate_v4(),
        "title"     varchar(150) NOT NULL,
        "content"   text NOT NULL,
        "sortOrder" int NOT NULL DEFAULT 0,
        "isActive"  boolean NOT NULL DEFAULT true,
        "version"   int NOT NULL DEFAULT 1,
        ${this.auditColumns},
        CONSTRAINT "PK_company_policies" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_COMPANY_POLICY_ORDER" ON "company_policies" ("sortOrder")`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_COMPANY_POLICY_TITLE" ON "company_policies" (LOWER("title"))
      WHERE "deletedAt" IS NULL
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "company_policy_versions" (
        "id"       uuid NOT NULL DEFAULT uuid_generate_v4(),
        "policyId" uuid NOT NULL,
        "version"  int NOT NULL,
        "title"    varchar(150) NOT NULL,
        "content"  text NOT NULL,
        "note"     text,
        ${this.auditColumns},
        CONSTRAINT "PK_company_policy_versions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_company_policy_versions_policy" FOREIGN KEY ("policyId")
          REFERENCES "company_policies"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_COMPANY_POLICY_VERSION_POLICY" ON "company_policy_versions" ("policyId")`,
    );

    // Defaults only on an empty table, so a re-run never duplicates them.
    const [{ count }] = await queryRunner.query(
      `SELECT COUNT(*)::int AS count FROM company_policies`,
    );
    if (count === 0) {
      for (const [index, policy] of this.defaults.entries()) {
        const content = policy.content.trim();
        const [{ id }] = await queryRunner.query(
          `INSERT INTO company_policies (title, content, "sortOrder", "isActive", version)
           VALUES ($1, $2, $3, true, 1) RETURNING id`,
          [policy.title, content, index + 1],
        );
        await queryRunner.query(
          `INSERT INTO company_policy_versions ("policyId", version, title, content)
           VALUES ($1, 1, $2, $3)`,
          [id, policy.title, content],
        );
      }
    }

    await queryRunner.query(`
      INSERT INTO permissions (name, module, label, description, "isEditable", "isDeletable", platform)
      VALUES
        ('company-policy.manage', 'company-policy', 'Manage Company Policies', 'Add, edit, order, hide and delete company policy sections', false, false, 'web')
      ON CONFLICT DO NOTHING
    `);
    await queryRunner.query(
      `
      INSERT INTO role_permissions ("roleId", "permissionId", "isActive")
      SELECT r.id, p.id, true
      FROM roles r, permissions p
      WHERE r.name = ANY($1) AND p.name = ANY($2) AND r."deletedAt" IS NULL
      ON CONFLICT DO NOTHING
      `,
      [['SUPER_ADMIN', 'ADMIN', 'HR'], this.permissionNames],
    );
    // Make the permission screens know the new module.
    await queryRunner.query(
      `UPDATE config_settings cs
       SET value = cs.value || jsonb_build_array($1::text), "updatedAt" = NOW()
       FROM configurations c
       WHERE c.id = cs."configId"
         AND c.module = 'permission'
         AND c.key = 'modules'
         AND cs."deletedAt" IS NULL
         AND NOT (cs.value @> jsonb_build_array($1::text))`,
      [this.permissionModule],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE config_settings cs
       SET value = COALESCE(
             (SELECT jsonb_agg(elem)
                FROM jsonb_array_elements(cs.value) elem
               WHERE elem #>> '{}' <> $1),
             '[]'::jsonb
           ),
           "updatedAt" = NOW()
       FROM configurations c
       WHERE c.id = cs."configId"
         AND c.module = 'permission'
         AND c.key = 'modules'
         AND cs."deletedAt" IS NULL`,
      [this.permissionModule],
    );
    await queryRunner.query(
      `DELETE FROM role_permissions
       WHERE "permissionId" IN (SELECT id FROM permissions WHERE name = ANY($1))`,
      [this.permissionNames],
    );
    await queryRunner.query(`DELETE FROM permissions WHERE name = ANY($1)`, [this.permissionNames]);
    await queryRunner.query(`DROP TABLE IF EXISTS "company_policy_versions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "company_policies"`);
  }
}
