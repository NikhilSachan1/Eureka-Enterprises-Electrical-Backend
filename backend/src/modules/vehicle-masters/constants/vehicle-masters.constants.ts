export const VEHICLE_MASTERS_ERRORS = {
  VEHICLE_ALREADY_EXISTS: 'Vehicle with this registration number already exists',
  VEHICLE_NOT_FOUND: 'Vehicle not found',
  VEHICLE_ALREADY_DELETED: 'Vehicle is already deleted',
  VEHICLE_CANNOT_DELETE_ASSIGNED:
    'Cannot delete vehicle with status {status}. Only AVAILABLE vehicles can be deleted by non-admin users.',
  VEHICLE_CANNOT_DELETE_CARD_LINKED:
    'Cannot delete vehicle with a petro card linked. Please unlink the card before deleting.',
  INVALID_ACTION: 'Invalid action',
  INVALID_DATE_RANGE: 'End date must be after start date',
  ASSIGNED_USER_NOT_FOUND: 'Assigned user not found',
  EMPLOYEE_CANNOT_SPECIFY_USER_ID: 'Employees cannot specify user ID',
  NO_VEHICLE_ASSIGNED: 'No vehicle assigned to this user',
};

export const VEHICLE_MASTERS_SUCCESS_MESSAGES = {
  VEHICLE_DELETE_SUCCESS: 'Vehicle deleted successfully',
  VEHICLE_DELETE_PROCESSED: 'Processed {length} vehicles: {success} deleted, {error} failed',
};

export const VEHICLE_DTO_ERRORS = {
  INVALID_FUEL_TYPE: 'Invalid fuel type(s). Please choose from the following: {fuelTypes}',
  INVALID_STATUS: 'Invalid status(es). Please choose from the following: {statuses}',
  INVALID_INSURANCE_STATUS:
    'Invalid insurance status(es). Please choose from the following: {documentStatuses}',
  INVALID_PUC_STATUS:
    'Invalid PUC status(es). Please choose from the following: {documentStatuses}',
  INVALID_FITNESS_STATUS:
    'Invalid fitness status(es). Please choose from the following: {documentStatuses}',
  INVALID_SERVICE_DUE_STATUS:
    'Invalid service due status(es). Please choose from the following: {serviceDueStatuses}',
  INVALID_HANDOVER_STATUS:
    'Invalid handover status(es). Please choose from the following: {handoverStatuses}',
  INVALID_SORT_FIELD: 'Invalid sort field. Please choose from the following: {sortFields}',
};

export enum VehicleMasterEntityFields {
  REGISTRATION_NO = 'registrationNo',
  VEHICLE = 'Vehicle',
}

export enum VehicleStatus {
  /** Nobody holds it, but nobody confirmed it is at the office either (new, deallocated). */
  AVAILABLE = 'AVAILABLE',
  /** Nobody holds it and the office has it: a return to office was accepted. */
  AT_OFFICE = 'AT_OFFICE',
  ASSIGNED = 'ASSIGNED',
  UNDER_MAINTENANCE = 'UNDER_MAINTENANCE',
  DAMAGED = 'DAMAGED',
  RETIRED = 'RETIRED',
}

export enum VehicleFuelType {
  PETROL = 'PETROL',
  DIESEL = 'DIESEL',
  CNG = 'CNG',
  ELECTRIC = 'ELECTRIC',
  HYBRID = 'HYBRID',
}

export enum VehicleFileTypes {
  RC = 'RC',
  INSURANCE = 'INSURANCE',
  PUC = 'PUC',
  FITNESS = 'FITNESS',
  PERMIT = 'PERMIT',
  INVOICE = 'INVOICE',
  SERVICE_BILL = 'SERVICE_BILL',
  VEHICLE_IMAGE = 'VEHICLE_IMAGE',
  OTHER = 'OTHER',
}

export enum VehicleEventTypes {
  VEHICLE_ADDED = 'VEHICLE_ADDED',
  AVAILABLE = 'AVAILABLE',
  ASSIGNED = 'ASSIGNED',
  DEALLOCATED = 'DEALLOCATED',
  UNDER_MAINTENANCE = 'UNDER_MAINTENANCE',
  DAMAGED = 'DAMAGED',
  RETIRED = 'RETIRED',
  UPDATED = 'UPDATED',
  HANDOVER_INITIATED = 'HANDOVER_INITIATED',
  HANDOVER_ACCEPTED = 'HANDOVER_ACCEPTED',
  HANDOVER_REJECTED = 'HANDOVER_REJECTED',
  HANDOVER_CANCELLED = 'HANDOVER_CANCELLED',
  /** Auto-penalty cron's counterpart to HANDOVER_ACCEPTED — see the asset enum for the reasoning. */
  HANDOVER_AUTO_ACCEPTED = 'HANDOVER_AUTO_ACCEPTED',
  /**
   * Return to office: the holder sends the vehicle back, office staff accept or reject it.
   * There is no target user — whoever holds `vehicle.return-accepted` / `vehicle.return-rejected`
   * may respond. `fromUser` is always the holder on all four events; `createdBy` records who acted.
   */
  RETURN_INITIATED = 'RETURN_INITIATED',
  RETURN_ACCEPTED = 'RETURN_ACCEPTED',
  RETURN_REJECTED = 'RETURN_REJECTED',
  RETURN_CANCELLED = 'RETURN_CANCELLED',
  /** Written once by migration 026 for vehicles moved to AT_OFFICE without an event. Never a user action. */
  MARKED_AT_OFFICE = 'MARKED_AT_OFFICE',
}

/**
 * Events shown as `latestEvent` on the vehicle list — the most recent one of these wins.
 * Other events (service, status change, assign) are skipped.
 */
export const HANDOVER_EVENT_TYPES: VehicleEventTypes[] = [
  VehicleEventTypes.HANDOVER_INITIATED,
  VehicleEventTypes.HANDOVER_ACCEPTED,
  VehicleEventTypes.HANDOVER_AUTO_ACCEPTED,
  VehicleEventTypes.HANDOVER_REJECTED,
  VehicleEventTypes.HANDOVER_CANCELLED,
  VehicleEventTypes.RETURN_INITIATED,
  VehicleEventTypes.RETURN_ACCEPTED,
  VehicleEventTypes.RETURN_REJECTED,
  VehicleEventTypes.RETURN_CANCELLED,
  VehicleEventTypes.DEALLOCATED,
];

/** A request waiting for an answer. Only one may be open per vehicle, whichever kind it is. */
export const PENDING_REQUEST_EVENT_TYPES: VehicleEventTypes[] = [
  VehicleEventTypes.HANDOVER_INITIATED,
  VehicleEventTypes.RETURN_INITIATED,
];

/**
 * Events that say nothing about a pending handover. Editing a vehicle writes UPDATED; without this
 * an edit made after HANDOVER_INITIATED hid the handover, so accept/reject failed with "No handover
 * is pending" and the auto-accept cron skipped it.
 */
export const HANDOVER_NEUTRAL_EVENT_TYPES: VehicleEventTypes[] = [VehicleEventTypes.UPDATED];

/** Status of `latestEvent`, used by the `handoverStatuses` list filter and the handover stats. */
export enum HandoverStatus {
  INITIATED = 'INITIATED',
  ACCEPTED = 'ACCEPTED',
}

export const HANDOVER_STATUS_EVENT_TYPES: Record<HandoverStatus, VehicleEventTypes[]> = {
  [HandoverStatus.INITIATED]: [
    VehicleEventTypes.HANDOVER_INITIATED,
    VehicleEventTypes.RETURN_INITIATED,
  ],
  [HandoverStatus.ACCEPTED]: [
    VehicleEventTypes.HANDOVER_ACCEPTED,
    VehicleEventTypes.HANDOVER_AUTO_ACCEPTED,
  ],
};

export enum DocumentStatus {
  ACTIVE = 'ACTIVE',
  EXPIRING_SOON = 'EXPIRING_SOON',
  EXPIRED = 'EXPIRED',
  NOT_APPLICABLE = 'NOT_APPLICABLE',
}

export enum ServiceDueStatus {
  OK = 'OK',
  DUE_SOON = 'DUE_SOON',
  OVERDUE = 'OVERDUE',
}

export enum VehicleMasterSortFields {
  CREATED_AT = 'createdAt',
  UPDATED_AT = 'updatedAt',
  DELETED_AT = 'deletedAt',
  NUMBER = 'number',
  BRAND = 'brand',
  MODEL = 'model',
  MILEAGE = 'mileage',
  FUEL_TYPE = 'fuelType',
  STATUS = 'status',
  PURCHASE_DATE = 'purchaseDate',
  INSURANCE_END_DATE = 'insuranceEndDate',
  PUC_END_DATE = 'pucEndDate',
  FITNESS_END_DATE = 'fitnessEndDate',
}

export const DEFAULT_EXPIRING_SOON_DAYS = 30;

/**
 * The permission each action on `POST /vehicles/action` needs. The route lets in anyone holding one
 * of these; the controller then checks the one asked for. Status changes fall back to `vehicle.edit`.
 */
export const VEHICLE_ACTION_PERMISSIONS: Partial<Record<VehicleEventTypes, string>> = {
  [VehicleEventTypes.HANDOVER_INITIATED]: 'vehicle.handover-initiate',
  [VehicleEventTypes.HANDOVER_ACCEPTED]: 'vehicle.handover-accepted',
  [VehicleEventTypes.HANDOVER_REJECTED]: 'vehicle.handover-rejected',
  [VehicleEventTypes.HANDOVER_CANCELLED]: 'vehicle.handover-cancelled',
  [VehicleEventTypes.RETURN_INITIATED]: 'vehicle.return-initiate',
  [VehicleEventTypes.RETURN_CANCELLED]: 'vehicle.return-cancelled',
  [VehicleEventTypes.RETURN_ACCEPTED]: 'vehicle.return-accepted',
  [VehicleEventTypes.RETURN_REJECTED]: 'vehicle.return-rejected',
  [VehicleEventTypes.DEALLOCATED]: 'vehicle.deallocate',
};

export const VEHICLE_ACTION_DEFAULT_PERMISSION = 'vehicle.edit';
