import { UserStatus } from 'src/modules/users/constants/user.constants';
import { PayrollStatus } from '../constants/payroll.constants';

export const buildPayrollEmployeeQuery = (userId: string) => ({
  query: `
    SELECT u.id,
           u."dateOfJoining"::date::text AS "dateOfJoining",
           u."lastWorkingDate"::date::text AS "lastWorkingDate",
           u.status
      FROM users u
     WHERE u.id = $1 AND u."deletedAt" IS NULL
  `,
  params: [userId],
});

/** Salary structures that cover any day of [from, to], oldest first. */
export const buildSalaryStructuresInPeriodQuery = (userId: string, from: string, to: string) => ({
  query: `
    SELECT ss.id,
           ss."effectiveFrom"::date::text AS "effectiveFrom",
           ss."effectiveTo"::date::text AS "effectiveTo",
           ss.basic::float AS basic,
           ss.hra::float AS hra,
           ss."conveyanceAllowance"::float AS "conveyanceAllowance",
           ss."medicalAllowance"::float AS "medicalAllowance",
           ss."specialAllowance"::float AS "specialAllowance",
           ss."grossSalary"::float AS "grossSalary",
           ss."pfApplicable"
      FROM salary_structures ss
     WHERE ss."userId" = $1
       AND ss."deletedAt" IS NULL
       AND ss."effectiveFrom" <= $3::date
       AND (ss."effectiveTo" IS NULL OR ss."effectiveTo" >= $2::date)
     ORDER BY ss."effectiveFrom" ASC, ss."createdAt" ASC
  `,
  params: [userId, from, to],
});

/** Every active attendance row of the stretch (a day can have more than one). */
export const buildAttendanceDaysQuery = (userId: string, from: string, to: string) => ({
  query: `
    SELECT a."attendanceDate"::date::text AS date, a.status, a."approvalStatus"
      FROM attendances a
     WHERE a."userId" = $1
       AND a."attendanceDate" BETWEEN $2::date AND $3::date
       AND a."isActive" = true
       AND a."deletedAt" IS NULL
  `,
  params: [userId, from, to],
});

export const buildPendingLeaveQuery = (userId: string, from: string, to: string) => ({
  query: `
    SELECT la."fromDate"::date::text AS "fromDate", la."toDate"::date::text AS "toDate"
      FROM leave_applications la
     WHERE la."userId" = $1
       AND la."approvalStatus" = 'pending'
       AND la."deletedAt" IS NULL
       AND la."fromDate"::date <= $3::date
       AND la."toDate"::date >= $2::date
     ORDER BY la."fromDate"
  `,
  params: [userId, from, to],
});

/** Approved leave days inside the stretch, per category and type (for the payslip). */
export const buildLeaveSummaryForPayrollQuery = (userId: string, from: string, to: string) => ({
  query: `
    SELECT la."leaveCategory",
           la."leaveType",
           SUM(LEAST(la."toDate"::date, $3::date) - GREATEST(la."fromDate"::date, $2::date) + 1)::int AS count
      FROM leave_applications la
     WHERE la."userId" = $1
       AND la."approvalStatus" = 'approved'
       AND la."deletedAt" IS NULL
       AND la."fromDate"::date <= $3::date
       AND la."toDate"::date >= $2::date
     GROUP BY la."leaveCategory", la."leaveType"
     ORDER BY la."leaveCategory"
  `,
  params: [userId, from, to],
});

/**
 * Employees payroll runs for in a month: active (or archived with attendance in the month),
 * joined by the month end, with a salary structure covering the month, and not leaving in the
 * month (those are paid through full & final settlement).
 */
export const buildPayrollEligibleUsersQuery = (from: string, to: string) => ({
  query: `
    SELECT u.id AS "userId", u.status AS "userStatus"
      FROM users u
     WHERE u."deletedAt" IS NULL
       AND (u."dateOfJoining" IS NULL OR u."dateOfJoining" <= $2::date)
       AND (u."lastWorkingDate" IS NULL OR u."lastWorkingDate" < $1::date OR u."lastWorkingDate" > $2::date)
       AND EXISTS (
         SELECT 1 FROM user_roles ur
           JOIN roles r ON r.id = ur."roleId" AND r."deletedAt" IS NULL
          WHERE ur."userId" = u.id AND r.name IN ('EMPLOYEE', 'DRIVER')
       )
       AND EXISTS (
         SELECT 1 FROM salary_structures ss
          WHERE ss."userId" = u.id AND ss."deletedAt" IS NULL
            AND ss."effectiveFrom" <= $2::date
            AND (ss."effectiveTo" IS NULL OR ss."effectiveTo" >= $1::date)
       )
       AND (
         u.status = $3
         OR (u.status = $4 AND EXISTS (
           SELECT 1 FROM attendances a
            WHERE a."userId" = u.id AND a."deletedAt" IS NULL
              AND a."attendanceDate" BETWEEN $1::date AND $2::date
         ))
       )
  `,
  params: [from, to, UserStatus.ACTIVE, UserStatus.ARCHIVED],
});

/** Non-cancelled payroll of the user for any month touched by the dates (the month lock). */
export const buildPayrollLockQuery = (
  userId: string,
  monthKeys: { month: number; year: number }[],
) => {
  const params: (string | number)[] = [userId];
  const pairs = monthKeys.map(({ month, year }) => {
    params.push(month, year);
    return `(month = $${params.length - 1} AND year = $${params.length})`;
  });
  return {
    query: `
      SELECT month, year, status
        FROM payroll
       WHERE "userId" = $1 AND "deletedAt" IS NULL AND status <> 'CANCELLED'
         AND (${pairs.join(' OR ')})
       ORDER BY year, month
       LIMIT 1
    `,
    params,
  };
};

/** Is a payroll_rules version used by a payroll that still stands? */
export const buildRulesVersionInUseQuery = (versionId: string) => ({
  query: `
    SELECT 1 FROM payroll
     WHERE "rulesVersionId" = $1 AND "deletedAt" IS NULL AND status <> 'CANCELLED'
     LIMIT 1
  `,
  params: [versionId],
});

/** Payroll of a month per status: how many, how many edited by hand, and the net payable. */
export const buildPayrollMonthStatusQuery = (month: number, year: number) => ({
  query: `
    SELECT p.status,
           COUNT(*)::int AS count,
           COUNT(*) FILTER (
             WHERE p."manualOverrides" IS NOT NULL AND p."manualOverrides" <> '{}'::jsonb
           )::int AS edited,
           COALESCE(SUM(p."netPayable"), 0)::float AS "netPayable"
      FROM payroll p
     WHERE p.month = $1 AND p.year = $2 AND p."deletedAt" IS NULL
     GROUP BY p.status
  `,
  params: [month, year],
});

/** Employees with a payroll (not cancelled) for the month. */
export const buildPayrollMonthActiveUsersQuery = (month: number, year: number) => ({
  query: `
    SELECT DISTINCT p."userId"
      FROM payroll p
     WHERE p.month = $1 AND p.year = $2 AND p."deletedAt" IS NULL AND p.status <> $3
  `,
  params: [month, year, PayrollStatus.CANCELLED],
});

/** Approved and paid payroll of a month with each employee's bank details, for the bank. */
export const buildPayrollBankReportQuery = (month: number, year: number) => ({
  query: `
    SELECT p.id,
           p.status,
           p."netPayable"::float AS "netPayable",
           u."employeeId",
           TRIM(CONCAT(u."firstName", ' ', u."lastName")) AS name,
           u."bankHolderName",
           u."bankName",
           u."accountNumber",
           u."ifscCode"
      FROM payroll p
      JOIN users u ON u.id = p."userId"
     WHERE p.month = $1 AND p.year = $2 AND p."deletedAt" IS NULL
       AND p.status IN ($3, $4)
     ORDER BY name
  `,
  params: [month, year, PayrollStatus.APPROVED, PayrollStatus.PAID],
});

/** Draft payroll of a month (left out of the bank report). */
export const buildPayrollDraftCountQuery = (month: number, year: number) => ({
  query: `
    SELECT COUNT(*)::int AS count
      FROM payroll p
     WHERE p.month = $1 AND p.year = $2 AND p."deletedAt" IS NULL AND p.status IN ($3, $4)
  `,
  params: [month, year, PayrollStatus.DRAFT, PayrollStatus.GENERATED],
});

/**
 * Company account salaries are paid from: the one asked for, else the default active one.
 */
export const buildSalaryDebitAccountQuery = (accountId?: string) => ({
  query: `
    SELECT a.id, a."accountName", a."accountHolderName", a."bankName", a."accountNumber",
           a."ifscCode", a."branchName"
      FROM company_bank_accounts a
     WHERE a."deletedAt" IS NULL AND a."isActive" = true
       AND ($1::uuid IS NULL OR a.id = $1::uuid)
     ORDER BY a."isDefault" DESC, a."createdAt" ASC
     LIMIT 1
  `,
  params: [accountId ?? null] as unknown[],
});

/** Labels of the bank name codes stored on users and company accounts (e.g. hdfc → HDFC Bank). */
export const buildBankNameLabelsQuery = () => ({
  query: `
    SELECT elem->>'value' AS value, elem->>'label' AS label
      FROM config_settings cs
      JOIN configurations c ON c.id = cs."configId"
     CROSS JOIN LATERAL jsonb_array_elements(cs.value) elem
     WHERE c.key = 'bank_names_dropdown' AND cs."deletedAt" IS NULL
  `,
  params: [] as unknown[],
});
