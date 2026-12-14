export const ASSET_MASTERS_ERRORS = {
  ASSET_ALREADY_EXISTS: 'Asset with this ID already exists',
  ASSET_NOT_FOUND: 'Asset not found',
  ASSET_ALREADY_DELETED: 'Asset is already deleted',
  ASSET_CANNOT_DELETE_ASSIGNED:
    'Cannot delete asset with status: {status}. Only available assets can be deleted',
  INVALID_ACTION: 'Invalid action, Please use the following actions: {actions}',
  INVALID_ASSET_TYPE: 'Invalid asset type',
  INVALID_CATEGORY: 'Invalid category',
  INVALID_CALIBRATION_FROM: 'Invalid calibration source',
  INVALID_CALIBRATION_FREQUENCY: 'Invalid calibration frequency',
  INVALID_STATUS: 'Invalid asset status',
  CALIBRATION_DATES_REQUIRED: 'Calibration dates are required for calibrated assets',
  CALIBRATION_NOT_ALLOWED_FOR_NON_CALIBRATED:
    'Calibration dates are not allowed for non-calibrated assets',
  CALIBRATION_END_BEFORE_START: 'Calibration end date must be after start date',
  WARRANTY_END_BEFORE_START: 'Warranty end date must be after start date',
  ASSIGNED_USER_NOT_FOUND: 'Assigned user not found',
  ASSET_ALREADY_LOST: 'Asset is already marked as lost',
  ASSET_NOT_LOST: 'Asset is not marked as lost. Cannot mark as recovered',
  ASSET_RETIRED_CANNOT_BE_LOST: 'Retired asset cannot be marked as lost',
  PENDING_HANDOVER_BLOCKS_LOST:
    'Asset has a pending handover or return. Resolve it first before marking as lost',
  RECOVERY_AMOUNT_INVALID: 'Recovery amount must be a non-negative number',
  REASON_REQUIRED_FOR_LOST: 'Reason is required when marking an asset as lost',
  LOST_EVENT_NOT_FOUND: 'Lost event not found for this asset',
  ASSET_FILE_LABELS_TOO_MANY:
    'assetFileLabels has more entries ({labelCount}) than uploaded files ({fileCount})',
};

export const ASSET_MASTERS_SUCCESS_MESSAGES = {
  ASSET_DELETE_PROCESSED:
    'Bulk delete processed: {length} assets requested, {success} deleted successfully, {error} failed',
  ASSET_DELETE_SUCCESS: 'Asset deleted successfully',
  LOST_SUCCESS: 'Asset marked as lost successfully',
  RECOVERED_SUCCESS: 'Asset marked as recovered successfully',
};

export const ASSET_LOSS_RECOVERY_CATEGORY = 'asset_loss_recovery';

export const ASSET_EXPENSE_REFERENCE_TYPES = {
  ASSET_LOSS: 'ASSET_LOSS',
  ASSET_RECOVERY_REFUND: 'ASSET_RECOVERY_REFUND',
} as const;

export const buildLossRecoveryDescription = (params: {
  assetName: string;
  serialNumber?: string | null;
  lastSeenDate?: string;
  eventId: string;
  employeeArchived: boolean;
}): string => {
  const sn = params.serialNumber ? ` (SN: ${params.serialNumber})` : '';
  const lastSeen = params.lastSeenDate ? ` — Last seen: ${params.lastSeenDate}` : '';
  const archived = params.employeeArchived ? ' (employee archived)' : '';
  return `Asset loss recovery: ${params.assetName}${sn}${lastSeen} — Event: ${params.eventId}${archived}`;
};

export const buildRefundDescription = (params: {
  assetName: string;
  serialNumber?: string | null;
  originalExpenseId: string;
  recoveredEventId: string;
}): string => {
  const sn = params.serialNumber ? ` (SN: ${params.serialNumber})` : '';
  return `Refund: Asset recovered — ${params.assetName}${sn} — Originally charged via expense ${params.originalExpenseId} — Event: ${params.recoveredEventId}`;
};

export enum AssetMasterEntityFields {
  ASSET_ID = 'assetId',
  ASSET = 'Asset',
}

export enum AssetFileTypes {
  ASSET_IMAGE = 'ASSET_IMAGE',
  CALIBRATION_CERTIFICATE = 'CALIBRATION_CERTIFICATE',
  WARRANTY_DOCUMENT = 'WARRANTY_DOCUMENT',
  PURCHASE_INVOICE = 'PURCHASE_INVOICE',
  AMC = 'AMC',
  REPAIR_REPORT = 'REPAIR_REPORT',
  OTHER = 'OTHER',
}

export enum AssetType {
  CALIBRATED = 'CALIBRATED',
  NON_CALIBRATED = 'NON_CALIBRATED',
}

export enum AssetStatus {
  /** Nobody holds it, but nobody has confirmed it is at the office either (new, deallocated, recovered). */
  AVAILABLE = 'AVAILABLE',
  /** Nobody holds it and the office has it: a return to office was accepted, or it came back to the office. */
  AT_OFFICE = 'AT_OFFICE',
  ASSIGNED = 'ASSIGNED',
  UNDER_MAINTENANCE = 'UNDER_MAINTENANCE',
  DAMAGED = 'DAMAGED',
  RETIRED = 'RETIRED',
  LOST = 'LOST',
  /** Sent to an outside repair company. The holder (assignedTo) stays responsible meanwhile. */
  IN_REPAIR = 'IN_REPAIR',
  /** Given to a person who has no portal account. The holder (assignedTo) stays responsible meanwhile. */
  WITH_EXTERNAL_PARTY = 'WITH_EXTERNAL_PARTY',
}

export enum CalibrationStatus {
  NOT_APPLICABLE = 'NOT_APPLICABLE',
  VALID = 'VALID',
  EXPIRING_SOON = 'EXPIRING_SOON',
  EXPIRED = 'EXPIRED',
}

export enum WarrantyStatus {
  NOT_APPLICABLE = 'NOT_APPLICABLE',
  UNDER_WARRANTY = 'UNDER_WARRANTY',
  EXPIRING_SOON = 'EXPIRING_SOON',
  EXPIRED = 'EXPIRED',
}

export enum AssetEventTypes {
  ASSET_ADDED = 'ASSET_ADDED',
  AVAILABLE = 'AVAILABLE',
  ASSIGNED = 'ASSIGNED',
  DEALLOCATED = 'DEALLOCATED',
  UNDER_MAINTENANCE = 'UNDER_MAINTENANCE',
  CALIBRATED = 'CALIBRATED',
  DAMAGED = 'DAMAGED',
  RETIRED = 'RETIRED',
  UPDATED = 'UPDATED',
  HANDOVER_INITIATED = 'HANDOVER_INITIATED',
  HANDOVER_ACCEPTED = 'HANDOVER_ACCEPTED',
  HANDOVER_REJECTED = 'HANDOVER_REJECTED',
  HANDOVER_CANCELLED = 'HANDOVER_CANCELLED',
  /**
   * Written by the auto-penalty cron when a handover sat untouched past the configured window.
   * Kept distinct from HANDOVER_ACCEPTED so history shows nobody actually accepted it.
   * It is never a user-supplied action, so it is deliberately absent from VALID_ACTIONS_BY_STATUS.
   */
  HANDOVER_AUTO_ACCEPTED = 'HANDOVER_AUTO_ACCEPTED',
  /**
   * Return to office: the holder sends the asset back, office staff accept or reject it.
   * Unlike a handover there is no target user — whoever holds `asset.return-accepted` /
   * `asset.return-rejected` may respond. `fromUser` is always the holder on all four events;
   * `createdBy` records who acted.
   */
  RETURN_INITIATED = 'RETURN_INITIATED',
  RETURN_ACCEPTED = 'RETURN_ACCEPTED',
  RETURN_REJECTED = 'RETURN_REJECTED',
  RETURN_CANCELLED = 'RETURN_CANCELLED',
  LOST = 'LOST',
  RECOVERED = 'RECOVERED',
  /**
   * The asset leaves for an outside repair company, or goes to a person with no portal account,
   * and later comes back. Details (company, place, issue, recipient) live in the event `metadata`,
   * validated by the DTOs in `asset-events/dto/asset-offsite-metadata.dto.ts`. `fromUser` is the
   * holder at that time; `toUser` stays empty as the receiver is outside the portal.
   */
  SENT_FOR_REPAIR = 'SENT_FOR_REPAIR',
  REPAIR_RETURNED = 'REPAIR_RETURNED',
  EXTERNAL_HANDOVER = 'EXTERNAL_HANDOVER',
  EXTERNAL_RETURNED = 'EXTERNAL_RETURNED',
  /** Written once by migration 026 for items moved to AT_OFFICE without an event. Never a user action. */
  MARKED_AT_OFFICE = 'MARKED_AT_OFFICE',
}

/** Sending the asset out of the company, and bringing it back, with the status each one sets. */
export const OFFSITE_SEND_EVENT_STATUS: Partial<Record<AssetEventTypes, AssetStatus>> = {
  [AssetEventTypes.SENT_FOR_REPAIR]: AssetStatus.IN_REPAIR,
  [AssetEventTypes.EXTERNAL_HANDOVER]: AssetStatus.WITH_EXTERNAL_PARTY,
};

export const OFFSITE_RETURN_EVENT_TYPES: AssetEventTypes[] = [
  AssetEventTypes.REPAIR_RETURNED,
  AssetEventTypes.EXTERNAL_RETURNED,
];

/**
 * Events shown as `latestEvent` on the asset list — the most recent one of these wins.
 * Other events (calibration, status change, assign) are skipped.
 */
export const HANDOVER_EVENT_TYPES: AssetEventTypes[] = [
  AssetEventTypes.HANDOVER_INITIATED,
  AssetEventTypes.HANDOVER_ACCEPTED,
  AssetEventTypes.HANDOVER_AUTO_ACCEPTED,
  AssetEventTypes.HANDOVER_REJECTED,
  AssetEventTypes.HANDOVER_CANCELLED,
  AssetEventTypes.RETURN_INITIATED,
  AssetEventTypes.RETURN_ACCEPTED,
  AssetEventTypes.RETURN_REJECTED,
  AssetEventTypes.RETURN_CANCELLED,
  AssetEventTypes.DEALLOCATED,
  AssetEventTypes.LOST,
  AssetEventTypes.SENT_FOR_REPAIR,
  AssetEventTypes.REPAIR_RETURNED,
  AssetEventTypes.EXTERNAL_HANDOVER,
  AssetEventTypes.EXTERNAL_RETURNED,
];

/** A request waiting for an answer. Only one may be open per asset, whichever kind it is. */
export const PENDING_REQUEST_EVENT_TYPES: AssetEventTypes[] = [
  AssetEventTypes.HANDOVER_INITIATED,
  AssetEventTypes.RETURN_INITIATED,
];

/** Status of `latestEvent`, used by the `handoverStatus` list filter and the handover stats. */
export enum HandoverStatus {
  INITIATED = 'INITIATED',
  ACCEPTED = 'ACCEPTED',
}

export const HANDOVER_STATUS_EVENT_TYPES: Record<HandoverStatus, AssetEventTypes[]> = {
  [HandoverStatus.INITIATED]: [
    AssetEventTypes.HANDOVER_INITIATED,
    AssetEventTypes.RETURN_INITIATED,
  ],
  [HandoverStatus.ACCEPTED]: [
    AssetEventTypes.HANDOVER_ACCEPTED,
    AssetEventTypes.HANDOVER_AUTO_ACCEPTED,
  ],
};

export enum AssetMasterSortFields {
  CREATED_AT = 'createdAt',
  UPDATED_AT = 'updatedAt',
  NAME = 'name',
  MODEL = 'model',
  CATEGORY = 'category',
  ASSET_TYPE = 'assetType',
  STATUS = 'status',
  CALIBRATION_END_DATE = 'calibrationEndDate',
  WARRANTY_END_DATE = 'warrantyEndDate',
  PURCHASE_DATE = 'purchaseDate',
}

export const ASSET_SORT_FIELD_MAPPING: Record<string, string> = {
  createdAt: 'am."createdAt"',
  updatedAt: 'am."updatedAt"',
  name: 'av."name"',
  model: 'av."model"',
  category: 'av."category"',
  assetType: 'av."assetType"',
  status: 'av."status"',
  calibrationEndDate: 'av."calibrationEndDate"',
  warrantyEndDate: 'av."warrantyEndDate"',
  purchaseDate: 'av."purchaseDate"',
};

export const EXPIRING_SOON_DAYS = 30;

/**
 * The permission each action on `POST /assets/action` needs. The route lets in anyone holding one
 * of these; the controller then checks the one asked for. Status changes fall back to `asset.edit`.
 */
export const ASSET_ACTION_PERMISSIONS: Partial<Record<AssetEventTypes, string>> = {
  [AssetEventTypes.HANDOVER_INITIATED]: 'asset.handover-initiate',
  [AssetEventTypes.HANDOVER_ACCEPTED]: 'asset.handover-accepted',
  [AssetEventTypes.HANDOVER_REJECTED]: 'asset.handover-rejected',
  [AssetEventTypes.HANDOVER_CANCELLED]: 'asset.handover-cancelled',
  [AssetEventTypes.RETURN_INITIATED]: 'asset.return-initiate',
  [AssetEventTypes.RETURN_CANCELLED]: 'asset.return-cancelled',
  [AssetEventTypes.RETURN_ACCEPTED]: 'asset.return-accepted',
  [AssetEventTypes.RETURN_REJECTED]: 'asset.return-rejected',
  [AssetEventTypes.DEALLOCATED]: 'asset.deallocate',
  [AssetEventTypes.RETIRED]: 'asset.retire',
  [AssetEventTypes.LOST]: 'asset.mark-lost',
  [AssetEventTypes.RECOVERED]: 'asset.mark-recovered',
  [AssetEventTypes.SENT_FOR_REPAIR]: 'asset.send-for-repair',
  [AssetEventTypes.REPAIR_RETURNED]: 'asset.repair-returned',
  [AssetEventTypes.EXTERNAL_HANDOVER]: 'asset.external-handover',
  [AssetEventTypes.EXTERNAL_RETURNED]: 'asset.external-returned',
};

export const ASSET_ACTION_DEFAULT_PERMISSION = 'asset.edit';
