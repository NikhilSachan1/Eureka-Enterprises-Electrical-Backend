import { AssetEventTypes } from '../../asset-masters/constants/asset-masters.constants';
import { VehicleEventTypes } from '../../vehicle-masters/constants/vehicle-masters.constants';
import { ClearanceItem } from '../constants/final-settlement.constants';

/**
 * The rows still open for an employee ($1), per item, up to the last working day ($2). The counts
 * and the lists read the same rows. Attendance: the exit month and the month before. Attendance and
 * leave of a month whose payslip is paid are left out: that month is locked, nobody can decide them.
 * Payslips: the exit month's own one is followed separately.
 */
const OPEN_ROWS: Readonly<Record<ClearanceItem, string>> = {
  [ClearanceItem.ASSETS]: `FROM asset_versions t
     WHERE t."assignedTo" = $1 AND t."isActive" = true AND t."deletedAt" IS NULL`,
  [ClearanceItem.VEHICLES]: `FROM vehicle_versions t
     WHERE t."assignedTo" = $1 AND t."isActive" = true AND t."deletedAt" IS NULL`,
  [ClearanceItem.SITES]: `FROM site_allocations t
     WHERE t."userId" = $1 AND t."isCurrentlyAllocated" = true AND t."deletedAt" IS NULL`,
  [ClearanceItem.PENDING_LEAVES]: `FROM leave_applications t
     WHERE t."userId" = $1 AND t."approvalStatus" = 'pending' AND t."deletedAt" IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM payroll p
          WHERE p."userId" = t."userId" AND p.status = 'PAID' AND p."deletedAt" IS NULL
            AND make_date(p.year, p.month, 1)
                BETWEEN date_trunc('month', t."fromDate"::date) AND t."toDate"::date
       )`,
  [ClearanceItem.PENDING_EXPENSES]: `FROM expenses t
     WHERE t."userId" = $1 AND t."approvalStatus" = 'pending' AND t."isActive" = true
       AND t."deletedAt" IS NULL`,
  [ClearanceItem.PENDING_FUEL]: `FROM fuel_expenses t
     WHERE t."userId" = $1 AND t."approvalStatus" = 'pending' AND t."isActive" = true
       AND t."deletedAt" IS NULL`,
  [ClearanceItem.PENDING_ATTENDANCE]: `FROM attendances t
     WHERE t."userId" = $1 AND t."approvalStatus" = 'pending' AND t."isActive" = true
       AND t."deletedAt" IS NULL
       AND t."attendanceDate"::date <= $2::date
       AND t."attendanceDate"::date >= date_trunc('month', $2::date) - INTERVAL '1 month'
       AND NOT EXISTS (
         SELECT 1 FROM payroll p
          WHERE p."userId" = t."userId" AND p.status = 'PAID' AND p."deletedAt" IS NULL
            AND make_date(p.year, p.month, 1) = date_trunc('month', t."attendanceDate"::date)
       )`,
  [ClearanceItem.UNPAID_PAYSLIPS]: `FROM payroll t
     WHERE t."userId" = $1 AND t.status NOT IN ('PAID', 'CANCELLED') AND t."deletedAt" IS NULL
       AND make_date(t.year, t.month, 1) <> date_trunc('month', $2::date)`,
};

/** What is still open for an employee, one count per item. */
export const buildClearanceQuery = (userId: string, lastWorkingDate: string) => ({
  query: `SELECT ${Object.values(ClearanceItem)
    .map((item) => `(SELECT COUNT(*) ${OPEN_ROWS[item]})::int AS "${item}"`)
    .join(',\n')}`,
  params: [userId, lastWorkingDate] as unknown[],
});

/** When the item last came to the employee: assigned, or taken over from someone. */
const heldSince = (events: string, masterId: string, types: string[]): string => `
  (SELECT MAX(ev."createdAt")::date::text FROM ${events} ev
    WHERE ev."${masterId}" = t."${masterId}" AND ev."toUser" = $1 AND ev."deletedAt" IS NULL
      AND ev."eventType" IN (${types.map((type) => `'${type}'`).join(', ')}))`;

const OPEN_COLUMNS: Readonly<Record<ClearanceItem, string>> = {
  [ClearanceItem.ASSETS]: `t.name, t.model, t."serialNumber", t.category, t."assetType", t.status,
    (SELECT m."assetId" FROM asset_masters m WHERE m.id = t."assetMasterId") AS "assetCode",
    ${heldSince('assets_events', 'assetMasterId', [
      AssetEventTypes.ASSIGNED,
      AssetEventTypes.HANDOVER_ACCEPTED,
      AssetEventTypes.HANDOVER_AUTO_ACCEPTED,
    ])} AS since`,
  [ClearanceItem.VEHICLES]: `t."registrationNo", t.brand, t.model, t."fuelType", t.status,
    ${heldSince('vehicles_events', 'vehicleMasterId', [
      VehicleEventTypes.ASSIGNED,
      VehicleEventTypes.HANDOVER_ACCEPTED,
      VehicleEventTypes.HANDOVER_AUTO_ACCEPTED,
    ])} AS since`,
  [ClearanceItem.SITES]: `t.role, t."allocatedAt"::date::text AS since,
    (SELECT s.name FROM sites s WHERE s.id = t."siteId") AS name,
    (SELECT c.name FROM sites s JOIN companies c ON c.id = s."companyId"
      WHERE s.id = t."siteId") AS company`,
  [ClearanceItem.PENDING_LEAVES]: `t."leaveCategory", t.reason,
    t."fromDate"::date::text AS "fromDate", t."toDate"::date::text AS "toDate"`,
  [ClearanceItem.PENDING_EXPENSES]: `t.category, t.description, t.amount, t."transactionType",
    t."expenseDate"::date::text AS date`,
  [ClearanceItem.PENDING_FUEL]: `t."fuelAmount" AS amount, t."fuelLiters" AS liters,
    t."transactionType", t."fillDate"::date::text AS date,
    (SELECT v."registrationNo" FROM vehicle_masters v WHERE v.id = t."vehicleId") AS vehicle`,
  [ClearanceItem.PENDING_ATTENDANCE]: `t.status, t."attendanceDate"::date::text AS date`,
  [ClearanceItem.UNPAID_PAYSLIPS]: `t.month, t.year, t."netPayable", t.status`,
};

const OPEN_ORDER: Readonly<Record<ClearanceItem, string>> = {
  [ClearanceItem.ASSETS]: 'name',
  [ClearanceItem.VEHICLES]: '"registrationNo"',
  [ClearanceItem.SITES]: 'name',
  [ClearanceItem.PENDING_LEAVES]: '"fromDate"',
  [ClearanceItem.PENDING_EXPENSES]: 'date',
  [ClearanceItem.PENDING_FUEL]: 'date',
  [ClearanceItem.PENDING_ATTENDANCE]: 'date',
  [ClearanceItem.UNPAID_PAYSLIPS]: 'year, r.month',
};

/** The open rows themselves, one JSON list per item, so HR sees what to close. */
export const buildOpenItemsQuery = (userId: string, lastWorkingDate: string) => ({
  query: `SELECT ${Object.values(ClearanceItem)
    .map(
      (item) => `(SELECT COALESCE(json_agg(r ORDER BY r.${OPEN_ORDER[item]}), '[]'::json)
        FROM (SELECT t.id, ${OPEN_COLUMNS[item]} ${OPEN_ROWS[item]}) r) AS "${item}"`,
    )
    .join(',\n')}`,
  params: [userId, lastWorkingDate] as unknown[],
});

/** Debits (spent by the employee) minus credits (paid to them). */
const ledgerDue = (table: string, amount: string): string => `
  COALESCE(SUM(CASE ${table}."transactionType"
                 WHEN 'debit' THEN ${table}."${amount}"
                 WHEN 'credit' THEN -${table}."${amount}"
                 ELSE 0 END)`;

/** Not made by the settlement in $2; every row when there is no settlement yet. */
const madeOutside = (table: string): string =>
  `FILTER (WHERE $2::text IS NULL OR ${table}."transactionId" IS DISTINCT FROM $2::text)`;

/**
 * What the company owes the employee on each ledger, from the approved rows; negative: the
 * employee holds company money. "Balance" is the ledger as it stands. "Due" leaves out the rows
 * the settlement itself made, so it stays the same after they are settled.
 * Petro card fills are paid by the company's card, so they are left out, as on the fuel ledger.
 */
export const buildLedgerBalancesQuery = (userId: string, settlementId: string | null) => ({
  query: `
    SELECT e.*, f.*
      FROM (
        SELECT ${ledgerDue('x', 'amount')}, 0)::numeric AS "expenseBalance",
               ${ledgerDue('x', 'amount')} ${madeOutside('x')}, 0)::numeric AS "expenseDue"
          FROM expenses x
         WHERE x."userId" = $1 AND x."isActive" = true AND x."deletedAt" IS NULL
           AND x."approvalStatus" = 'approved'
      ) e
     CROSS JOIN (
        SELECT ${ledgerDue('x', 'fuelAmount')}, 0)::numeric AS "fuelBalance",
               ${ledgerDue('x', 'fuelAmount')} ${madeOutside('x')}, 0)::numeric AS "fuelDue"
          FROM fuel_expenses x
         WHERE x."userId" = $1 AND x."isActive" = true AND x."deletedAt" IS NULL
           AND x."approvalStatus" = 'approved' AND x."paymentMode" <> 'petro_card'
      ) f
  `,
  params: [userId, settlementId] as unknown[],
});

/** What a settlement already put on the expense and fuel ledgers; amounts signed like the ledger. */
export const buildSettlementRowsQuery = (userId: string, settlementId: string) => ({
  query: `
    SELECT x.category, x.description,
           (CASE x."transactionType" WHEN 'debit' THEN x.amount ELSE -x.amount END)::numeric AS amount
      FROM expenses x
     WHERE x."userId" = $1 AND x."transactionId" = $2 AND x."isActive" = true
       AND x."deletedAt" IS NULL AND x."approvalStatus" = 'approved'
     UNION ALL
    SELECT NULL, x.description,
           (CASE x."transactionType" WHEN 'debit' THEN x."fuelAmount" ELSE -x."fuelAmount" END)::numeric
      FROM fuel_expenses x
     WHERE x."userId" = $1 AND x."transactionId" = $2 AND x."isActive" = true
       AND x."deletedAt" IS NULL AND x."approvalStatus" = 'approved'
  `,
  params: [userId, settlementId] as unknown[],
});

/** Leave still paid out with one expense entry, which is known by the id of its first version. */
export const buildPaidOutLeaveQuery = (settlementId: string, expenseId: string) => ({
  query: `
    SELECT l."leaveCategory", l."financialYear", -SUM(l.days) AS days
      FROM leave_ledger_entries l
     WHERE l."entryType" = 'exit_encashment'
       AND l.metadata->>'finalSettlementId' = $1 AND l.metadata->>'expenseId' = $2
     GROUP BY l."leaveCategory", l."financialYear"
    HAVING SUM(l.days) < 0
  `,
  params: [settlementId, expenseId] as unknown[],
});

/** Active employees with a last working day and no settlement that is not cancelled. */
export const buildSettlementCandidatesQuery = () => ({
  query: `
    SELECT u.id, TRIM(CONCAT(u."firstName", ' ', COALESCE(u."lastName", ''))) AS name,
           u."employeeId" AS "employeeCode",
           u."lastWorkingDate"::date::text AS "lastWorkingDate",
           COALESCE(r.type, 'TERMINATION') AS "exitType"
      FROM users u
      LEFT JOIN resignations r
        ON r."userId" = u.id AND r.status = 'ACCEPTED' AND r."deletedAt" IS NULL
     WHERE u."deletedAt" IS NULL AND u.status = 'ACTIVE' AND u."isSystemUser" = false
       AND u."lastWorkingDate" IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM final_settlements s
          WHERE s."userId" = u.id AND s."deletedAt" IS NULL
            AND (s.status = 'DRAFT'
                 OR (s.status = 'CLOSED' AND s."resignationId" IS NOT DISTINCT FROM r.id))
       )
     ORDER BY u."lastWorkingDate" ASC, name ASC
  `,
  params: [] as unknown[],
});

/** The active company bank account, for the payment. */
export const buildBankAccountQuery = (accountId: string) => ({
  query: `
    SELECT a.id, a."accountName", a."accountNumber"
      FROM company_bank_accounts a
     WHERE a.id = $1 AND a."deletedAt" IS NULL AND a."isActive" = true
  `,
  params: [accountId] as unknown[],
});
