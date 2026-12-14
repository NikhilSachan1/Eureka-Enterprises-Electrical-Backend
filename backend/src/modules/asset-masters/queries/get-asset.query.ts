import { AssetQueryDto } from '../dto/asset-query.dto';
import { getUserJsonBuildObject } from 'src/utils/utility/utility.service';
import {
  ASSET_SORT_FIELD_MAPPING,
  AssetEventTypes,
  HANDOVER_EVENT_TYPES,
  AssetType,
  AssetStatus,
  AssetFileTypes,
  CalibrationStatus,
  WarrantyStatus,
  EXPIRING_SOON_DAYS,
  HandoverStatus,
  HANDOVER_STATUS_EVENT_TYPES,
} from '../constants/asset-masters.constants';

const toSqlList = (values: string[]) => values.map((v) => `'${v}'`).join(', ');

/** The event type of the row the list returns as `latestEvent`, for an outer alias `am`. */
const latestHandoverEventTypeSql = `(
  SELECT ae."eventType"
  FROM "assets_events" ae
  WHERE ae."assetMasterId" = am."id"
    AND ae."deletedAt" IS NULL
    AND ae."eventType" IN (${toSqlList(HANDOVER_EVENT_TYPES)})
  ORDER BY ae."createdAt" DESC, ae."id" DESC
  LIMIT 1
)`;

/**
 * The latest request on the item is waiting on one of these users: a handover sent to them, or —
 * with `includeReturns` — a return to office started by someone else. A return has no target
 * user; it waits on office staff, so the caller turns it on for users who may accept or reject it.
 */
const latestRequestOfUserSql = (param: string, includeReturns: boolean) => `EXISTS (
  SELECT 1
  FROM (
    SELECT ae."eventType", ae."fromUser", ae."toUser"
    FROM "assets_events" ae
    WHERE ae."assetMasterId" = am."id"
      AND ae."deletedAt" IS NULL
      AND ae."eventType" IN (${toSqlList(HANDOVER_EVENT_TYPES)})
    ORDER BY ae."createdAt" DESC, ae."id" DESC
    LIMIT 1
  ) le
  WHERE le."toUser" = ANY(${param}::uuid[])${
  includeReturns
    ? `
     OR (
       le."eventType" = '${AssetEventTypes.RETURN_INITIATED}'
       AND NOT (le."fromUser" = ANY(${param}::uuid[]))
     )`
    : ''
}
)`;

export const getLostAssetsQuery = () => `
  SELECT
    am.id                             AS "assetMasterId",
    am."assetId",
    av.id                             AS "assetVersionId",
    av.name,
    av.model,
    av."serialNumber",
    av.category,
    av."purchasePrice",
    latest_event.id                   AS "lostEventId",
    latest_event.metadata             AS "lostMetadata",
    latest_event."createdAt"          AS "markedAt",
    prev_user.id                      AS "previousAssigneeId",
    prev_user."firstName"             AS "previousAssigneeFirstName",
    prev_user."lastName"              AS "previousAssigneeLastName",
    prev_user."employeeId"            AS "previousAssigneeEmployeeId",
    prev_user."email"                 AS "previousAssigneeEmail",
    actor.id                          AS "markedById",
    actor."firstName"                 AS "markedByFirstName",
    actor."lastName"                  AS "markedByLastName",
    recovery_exp.id                   AS "recoveryExpenseId",
    recovery_exp.amount               AS "recoveryAmount"
  FROM asset_masters am
  INNER JOIN asset_versions av
    ON av."assetMasterId" = am.id AND av."isActive" = true
  LEFT JOIN LATERAL (
    SELECT * FROM assets_events
    WHERE "assetMasterId" = am.id
      AND "eventType" = '${AssetEventTypes.LOST}'
      AND "deletedAt" IS NULL
    ORDER BY "createdAt" DESC
    LIMIT 1
  ) latest_event ON TRUE
  LEFT JOIN users prev_user ON prev_user.id = latest_event."fromUser"
  LEFT JOIN users actor     ON actor.id      = latest_event."createdBy"
  LEFT JOIN expenses recovery_exp
    ON recovery_exp."transactionId" = latest_event.id::text
   AND recovery_exp."deletedAt" IS NULL
  WHERE am."deletedAt" IS NULL
    AND av."deletedAt" IS NULL
    AND av.status = '${AssetStatus.LOST}'
  ORDER BY latest_event."createdAt" DESC NULLS LAST
`;

export const getAssetStatsQuery = () => {
  return `
    SELECT
      -- Total count
      COUNT(DISTINCT am."id") as "total",
      
      -- Status breakdown
      COUNT(DISTINCT CASE WHEN av."status" = '${
        AssetStatus.AVAILABLE
      }' THEN am."id" END) as "available",
      COUNT(DISTINCT CASE WHEN av."status" = '${
        AssetStatus.ASSIGNED
      }' THEN am."id" END) as "assigned",
      COUNT(DISTINCT CASE WHEN av."status" = '${
        AssetStatus.UNDER_MAINTENANCE
      }' THEN am."id" END) as "underMaintenance",
      COUNT(DISTINCT CASE WHEN av."status" = '${
        AssetStatus.DAMAGED
      }' THEN am."id" END) as "damaged",
      COUNT(DISTINCT CASE WHEN av."status" = '${
        AssetStatus.RETIRED
      }' THEN am."id" END) as "retired",
      COUNT(DISTINCT CASE WHEN av."status" = '${AssetStatus.LOST}' THEN am."id" END) as "lost",
      COUNT(DISTINCT CASE WHEN av."status" = '${
        AssetStatus.IN_REPAIR
      }' THEN am."id" END) as "inRepair",
      COUNT(DISTINCT CASE WHEN av."status" = '${
        AssetStatus.AT_OFFICE
      }' THEN am."id" END) as "atOffice",
      COUNT(DISTINCT CASE WHEN av."status" = '${
        AssetStatus.WITH_EXTERNAL_PARTY
      }' THEN am."id" END) as "withExternalParty",

      -- Asset type breakdown
      COUNT(DISTINCT CASE WHEN av."assetType" = '${
        AssetType.CALIBRATED
      }' THEN am."id" END) as "calibrated",
      COUNT(DISTINCT CASE WHEN av."assetType" = '${
        AssetType.NON_CALIBRATED
      }' THEN am."id" END) as "nonCalibrated",
      
      -- Calibration status breakdown (only for calibrated assets)
      COUNT(DISTINCT CASE 
        WHEN av."assetType" = '${AssetType.CALIBRATED}' 
        AND av."calibrationEndDate" < NOW() 
        THEN am."id" 
      END) as "calibrationExpired",
      COUNT(DISTINCT CASE 
        WHEN av."assetType" = '${AssetType.CALIBRATED}' 
        AND av."calibrationEndDate" >= NOW() 
        AND av."calibrationEndDate" <= NOW() + INTERVAL '${EXPIRING_SOON_DAYS} days'
        THEN am."id" 
      END) as "calibrationExpiringSoon",
      COUNT(DISTINCT CASE 
        WHEN av."assetType" = '${AssetType.CALIBRATED}' 
        AND av."calibrationEndDate" > NOW() + INTERVAL '${EXPIRING_SOON_DAYS} days'
        THEN am."id" 
      END) as "calibrationValid",
      
      -- Warranty status breakdown
      COUNT(DISTINCT CASE 
        WHEN av."warrantyEndDate" IS NOT NULL 
        AND av."warrantyEndDate" < NOW() 
        THEN am."id" 
      END) as "warrantyExpired",
      COUNT(DISTINCT CASE 
        WHEN av."warrantyEndDate" IS NOT NULL 
        AND av."warrantyEndDate" >= NOW() 
        AND av."warrantyEndDate" <= NOW() + INTERVAL '${EXPIRING_SOON_DAYS} days'
        THEN am."id" 
      END) as "warrantyExpiringSoon",
      COUNT(DISTINCT CASE 
        WHEN av."warrantyEndDate" IS NOT NULL 
        AND av."warrantyEndDate" > NOW() + INTERVAL '${EXPIRING_SOON_DAYS} days'
        THEN am."id" 
      END) as "warrantyValid",
      COUNT(DISTINCT CASE 
        WHEN av."warrantyEndDate" IS NULL 
        THEN am."id" 
      END) as "warrantyNotApplicable",

      -- Handover status breakdown (based on latestEvent)
      COUNT(DISTINCT CASE
        WHEN lh."eventType" IN (${toSqlList(HANDOVER_STATUS_EVENT_TYPES[HandoverStatus.INITIATED])})
        THEN am."id"
      END) as "handoverInitiated",
      COUNT(DISTINCT CASE
        WHEN lh."eventType" IN (${toSqlList(HANDOVER_STATUS_EVENT_TYPES[HandoverStatus.ACCEPTED])})
        THEN am."id"
      END) as "handoverAccepted"
      
    FROM "asset_masters" am
    INNER JOIN LATERAL (
      SELECT *
      FROM "asset_versions"
      WHERE "assetMasterId" = am."id"
        AND "isActive" = true
        AND "deletedAt" IS NULL
      LIMIT 1
    ) av ON true
    LEFT JOIN LATERAL (SELECT ${latestHandoverEventTypeSql} AS "eventType") lh ON true
    WHERE am."deletedAt" IS NULL
  `;
};

export const getAssetQuery = (query: AssetQueryDto) => {
  const {
    assetId,
    name,
    model,
    serialNumber,
    category,
    assetType,
    status,
    calibrationStatus,
    warrantyStatus,
    handoverStatus,
    handoverToUser,
    includePendingReturns,
    assignedTo,
    search,
    includeLatestEventFiles,
    sortField,
    sortOrder,
    page,
    pageSize,
  } = query;

  const offset = (page - 1) * pageSize;
  const filters: string[] = ['am."deletedAt" IS NULL'];
  const params: any[] = [];
  let paramIndex = 1;

  // Add filters
  if (assetId) {
    filters.push(`am."assetId" ILIKE $${paramIndex}`);
    params.push(`%${assetId}%`);
    paramIndex++;
  }

  if (name) {
    filters.push(`av."name" ILIKE $${paramIndex}`);
    params.push(`%${name}%`);
    paramIndex++;
  }

  if (model) {
    filters.push(`av."model" ILIKE $${paramIndex}`);
    params.push(`%${model}%`);
    paramIndex++;
  }

  if (serialNumber) {
    filters.push(`av."serialNumber" ILIKE $${paramIndex}`);
    params.push(`%${serialNumber}%`);
    paramIndex++;
  }

  if (category && category.length > 0) {
    const placeholders = category.map((_, i) => `$${paramIndex + i}`).join(', ');
    filters.push(`av."category" IN (${placeholders})`);
    params.push(...category);
    paramIndex += category.length;
  }

  if (assetType && assetType.length > 0) {
    const placeholders = assetType.map((_, i) => `$${paramIndex + i}`).join(', ');
    filters.push(`av."assetType" IN (${placeholders})`);
    params.push(...assetType);
    paramIndex += assetType.length;
  }

  if (status && status.length > 0) {
    const placeholders = status.map((_, i) => `$${paramIndex + i}`).join(', ');
    filters.push(`av."status" IN (${placeholders})`);
    params.push(...status);
    paramIndex += status.length;
  }

  if (assignedTo && assignedTo.length > 0) {
    const placeholders = assignedTo.map((_, i) => `$${paramIndex + i}`).join(', ');
    filters.push(`av."assignedTo" IN (${placeholders})`);
    params.push(...assignedTo);
    paramIndex += assignedTo.length;
  }

  // General search across multiple fields
  if (search) {
    filters.push(`(
      am."assetId" ILIKE $${paramIndex}
      OR av."name" ILIKE $${paramIndex}
      OR av."serialNumber" ILIKE $${paramIndex}
    )`);
    params.push(`%${search}%`);
    paramIndex++;
  }

  // Calibration status filter (computed) - supports multiple values
  if (calibrationStatus && calibrationStatus.length > 0) {
    const calibrationConditions: string[] = [];

    if (calibrationStatus.includes(CalibrationStatus.NOT_APPLICABLE)) {
      calibrationConditions.push(
        `(av."assetType" = $${paramIndex} OR av."calibrationEndDate" IS NULL)`,
      );
      params.push(AssetType.NON_CALIBRATED);
      paramIndex++;
    }
    if (calibrationStatus.includes(CalibrationStatus.EXPIRED)) {
      calibrationConditions.push(
        `(av."assetType" = $${paramIndex} AND av."calibrationEndDate" < NOW())`,
      );
      params.push(AssetType.CALIBRATED);
      paramIndex++;
    }
    if (calibrationStatus.includes(CalibrationStatus.EXPIRING_SOON)) {
      calibrationConditions.push(`(
        av."assetType" = $${paramIndex}
        AND av."calibrationEndDate" >= NOW()
        AND av."calibrationEndDate" <= NOW() + INTERVAL '${EXPIRING_SOON_DAYS} days'
      )`);
      params.push(AssetType.CALIBRATED);
      paramIndex++;
    }
    if (calibrationStatus.includes(CalibrationStatus.VALID)) {
      calibrationConditions.push(`(
        av."assetType" = $${paramIndex}
        AND av."calibrationEndDate" > NOW() + INTERVAL '${EXPIRING_SOON_DAYS} days'
      )`);
      params.push(AssetType.CALIBRATED);
      paramIndex++;
    }

    if (calibrationConditions.length > 0) {
      filters.push(`(${calibrationConditions.join(' OR ')})`);
    }
  }

  // Warranty status filter (computed) - supports multiple values
  if (warrantyStatus && warrantyStatus.length > 0) {
    const warrantyConditions: string[] = [];

    if (warrantyStatus.includes(WarrantyStatus.NOT_APPLICABLE)) {
      warrantyConditions.push(`av."warrantyEndDate" IS NULL`);
    }
    if (warrantyStatus.includes(WarrantyStatus.EXPIRED)) {
      warrantyConditions.push(`av."warrantyEndDate" < NOW()`);
    }
    if (warrantyStatus.includes(WarrantyStatus.EXPIRING_SOON)) {
      warrantyConditions.push(`(
        av."warrantyEndDate" >= NOW()
        AND av."warrantyEndDate" <= NOW() + INTERVAL '${EXPIRING_SOON_DAYS} days'
      )`);
    }
    if (warrantyStatus.includes(WarrantyStatus.UNDER_WARRANTY)) {
      warrantyConditions.push(
        `av."warrantyEndDate" > NOW() + INTERVAL '${EXPIRING_SOON_DAYS} days'`,
      );
    }

    if (warrantyConditions.length > 0) {
      filters.push(`(${warrantyConditions.join(' OR ')})`);
    }
  }

  if (handoverStatus && handoverStatus.length > 0) {
    filters.push(`${latestHandoverEventTypeSql} = ANY($${paramIndex})`);
    params.push(handoverStatus.flatMap((s) => HANDOVER_STATUS_EVENT_TYPES[s]));
    paramIndex++;
  }

  if (handoverToUser && handoverToUser.length > 0) {
    filters.push(latestRequestOfUserSql(`$${paramIndex}`, !!includePendingReturns));
    params.push(handoverToUser);
    paramIndex++;
  }

  const whereClause = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
  const orderByColumn = ASSET_SORT_FIELD_MAPPING[sortField] || 'am."createdAt"';

  const latestEventFilesSelect = includeLatestEventFiles
    ? `,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'id', af."id",
                'fileKey', af."fileKey",
                'fileType', af."fileType",
                'label', af."label"
              )
            )
            FROM "assets_files" af
            WHERE af."assetEventsId" = ae."id"
              AND af."deletedAt" IS NULL
          ),
          '[]'::json
        ) AS "assetFiles"`
    : '';

  const latestEventFilesJson = includeLatestEventFiles
    ? `,\n        'assetFiles', ale."assetFiles"`
    : '';

  const dataQuery = `
    SELECT 
      am."id",
      am."assetId",
      am."createdAt",
      am."updatedAt",
      av."name",
      av."model",
      av."serialNumber",
      av."category",
      av."assetType",
      av."calibrationFrom",
      av."calibrationFrequency",
      av."calibrationStartDate",
      av."calibrationEndDate",
      av."purchaseDate",
      av."vendorName",
      av."warrantyStartDate",
      av."warrantyEndDate",
      av."status",
      av."assignedTo",
      av."remarks",
      av."additionalData",
      u."id" as "assignedToUserId",
      u."firstName" as "assignedToFirstName",
      u."lastName" as "assignedToLastName",
      u."email" as "assignedToEmail",
      u."employeeId" as "assignedToEmployeeId",
      COALESCE(
        (
          SELECT json_agg(
            json_build_object(
              'id', af."id",
              'fileKey', af."fileKey",
              'fileType', af."fileType",
              'label', af."label"
            )
          )
          FROM "assets_files" af
          WHERE af."assetVersionId" = av."id"
            AND af."fileType" = '${AssetFileTypes.ASSET_IMAGE}'
            AND af."deletedAt" IS NULL
        ),
        '[]'::json
      ) as "files",
      -- The lateral below only looks at HANDOVER_EVENT_TYPES, so this is the asset's most recent
      -- initiated / accepted handover even when other events happened after it.
      CASE WHEN ale."id" IS NOT NULL
      THEN json_build_object(
        'id', ale."id",
        'eventType', ale."eventType",
        'fromUser', ale."fromUser",
        'toUser', ale."toUser",
        'fromUserUser', ale."fromUserDetails",
        'toUserUser', ale."toUserDetails",
        'metadata', ale."metadata",
        'createdAt', ale."createdAt",
        'createdBy', ale."createdBy",
        'createdByUser', ale."createdByDetails"${latestEventFilesJson}
      ) ELSE NULL END as "latestEvent",
      -- The LOST event behind the current status, in the same shape the event history returns.
      -- Only while the asset IS lost: the lateral below joins nothing for any other status.
      CASE WHEN lost."id" IS NOT NULL
      THEN json_build_object(
        'id', lost."id",
        'eventType', lost."eventType",
        'metadata', lost."metadata",
        'createdAt', lost."createdAt",
        'createdByUser', lost."createdByUser",
        'fromUserDetails', lost."fromUserDetails",
        'assetFiles', lost."assetFiles"
      ) ELSE NULL END as "lostDetails"
    FROM "asset_masters" am
    INNER JOIN LATERAL (
      SELECT *
      FROM "asset_versions"
      WHERE "assetMasterId" = am."id"
        AND "isActive" = true
        AND "deletedAt" IS NULL
      ORDER BY "createdAt" DESC
      LIMIT 1
    ) av ON true
    LEFT JOIN "users" u ON av."assignedTo" = u."id"
    LEFT JOIN LATERAL (
      SELECT
        ae."id",
        ae."eventType",
        ae."fromUser",
        ae."toUser",
        ae."metadata",
        ae."createdAt",
        ae."createdBy",
        CASE WHEN fu."id" IS NOT NULL THEN json_build_object(
          'id', fu."id",
          'firstName', fu."firstName",
          'lastName', fu."lastName",
          'email', fu."email",
          'employeeId', fu."employeeId"
        ) ELSE NULL END AS "fromUserDetails",
        CASE WHEN tu."id" IS NOT NULL THEN json_build_object(
          'id', tu."id",
          'firstName', tu."firstName",
          'lastName', tu."lastName",
          'email', tu."email",
          'employeeId', tu."employeeId"
        ) ELSE NULL END AS "toUserDetails",
        -- Who acted. A return has no target user, so the list names the person who answered it.
        CASE WHEN cbu."id" IS NOT NULL THEN json_build_object(
          'id', cbu."id",
          'firstName', cbu."firstName",
          'lastName', cbu."lastName",
          'email', cbu."email",
          'employeeId', cbu."employeeId"
        ) ELSE NULL END AS "createdByDetails"${latestEventFilesSelect}
      FROM "assets_events" ae
      LEFT JOIN "users" fu ON ae."fromUser" = fu."id" AND fu."deletedAt" IS NULL
      LEFT JOIN "users" tu ON ae."toUser" = tu."id" AND tu."deletedAt" IS NULL
      LEFT JOIN "users" cbu ON ae."createdBy" = cbu."id" AND cbu."deletedAt" IS NULL
      WHERE ae."assetMasterId" = am."id"
        AND ae."deletedAt" IS NULL
        AND ae."eventType" IN (${toSqlList(HANDOVER_EVENT_TYPES)})
      ORDER BY ae."createdAt" DESC, ae."id" DESC
      LIMIT 1
    ) ale ON true
    LEFT JOIN LATERAL (
      SELECT
        ae."id",
        ae."eventType",
        ae."metadata",
        ae."createdAt",
        CASE WHEN cb."id" IS NOT NULL THEN ${getUserJsonBuildObject(
          'cb',
        )} ELSE NULL END AS "createdByUser",
        CASE WHEN fu."id" IS NOT NULL THEN ${getUserJsonBuildObject(
          'fu',
        )} ELSE NULL END AS "fromUserDetails",
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'id', af."id",
                'fileKey', af."fileKey",
                'fileType', af."fileType",
                'label', af."label"
              )
            )
            FROM "assets_files" af
            WHERE af."assetEventsId" = ae."id" AND af."deletedAt" IS NULL
          ),
          '[]'::json
        ) AS "assetFiles"
      FROM "assets_events" ae
      LEFT JOIN "users" cb ON ae."createdBy" = cb."id"
      LEFT JOIN "users" fu ON ae."fromUser" = fu."id"
      WHERE ae."assetMasterId" = am."id"
        AND ae."deletedAt" IS NULL
        AND ae."eventType" = '${AssetEventTypes.LOST}'
      ORDER BY ae."createdAt" DESC, ae."id" DESC
      LIMIT 1
    ) lost ON av."status" = '${AssetStatus.LOST}'
    ${whereClause}
    ORDER BY ${orderByColumn} ${sortOrder}
    LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
  `;

  const countQuery = `
    SELECT COUNT(DISTINCT am."id") as total
    FROM "asset_masters" am
    INNER JOIN LATERAL (
      SELECT *
      FROM "asset_versions"
      WHERE "assetMasterId" = am."id"
        AND "isActive" = true
        AND "deletedAt" IS NULL
      LIMIT 1
    ) av ON true
    ${whereClause}
  `;

  // Keep filter params separate for count query
  const countParams = [...params];

  // Add pagination params for data query
  params.push(pageSize, offset);

  return {
    dataQuery,
    countQuery,
    params,
    countParams,
  };
};
