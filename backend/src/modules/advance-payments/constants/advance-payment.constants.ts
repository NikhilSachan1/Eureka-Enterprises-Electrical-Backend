/**
 * Config key holding the advance-number format: { prefix, padLength, startFrom }.
 *
 * No longer read: advance numbers are entered by the caller, not generated. The seeded config row
 * is left in place so the value is not lost if numbering is ever brought back in-house.
 */
export const ADVANCE_NUMBER_CONFIG_KEY = 'advance_number_config';

export const ADVANCE_PAYMENT_ERRORS = {
  NOT_FOUND: 'Advance payment not found',
  DROPDOWN_PO_REQUIRED: 'Pass poId, or an invoiceId to take the PO from.',
  DROPDOWN_INVOICE_NOT_FOUND: 'Invoice not found.',
  DROPDOWN_PO_INVOICE_MISMATCH:
    'That invoice belongs to a different purchase order. An advance can only be settled against invoices of its own PO.',
  DUPLICATE_NUMBER:
    'Advance number {advanceNumber} is already used by another advance payment. Enter a different number.',
  PO_NOT_FOUND: 'Purchase order not found',
  PO_NOT_PURCHASE: 'Advance payments can only be created against a PURCHASE purchase order.',
  PO_NOT_APPROVED:
    'Advance payments can only be created against an approved purchase order. This PO is {status}.',
  AMOUNT_MUST_BE_POSITIVE: 'Advance amount must be greater than zero.',
  // PO headroom: the uninvoiced part of the PO plus what approved invoices still owe (the advance
  // is settled against that), less other advances not yet settled.
  EXCEEDS_PO_LIMIT:
    'You can give at most {available} as advance on this PO. You entered {requested}. ({available} = PO total {poTotal} − already invoiced {invoiced} + still due on approved invoices {openDue} − other advances not yet settled {advanced}.)',
  ALREADY_APPROVED: 'This advance payment is already approved.',
  ALREADY_REJECTED: 'This advance payment is already rejected.',
  NOT_APPROVED_FOR_BOOKING: 'Only an approved advance payment can be booked.',
  // Edit / delete lock
  LOCKED_HAS_BOOK_PAYMENT:
    'This advance payment cannot be changed — a book payment already exists against it.',
  LOCKED_SETTLED:
    'This advance payment cannot be changed — {settled} has already been settled against invoices.',
  REJECT_REASON_REQUIRED: 'Rejection reason is required.',
  SETTLEMENT_EXCEEDS_BALANCE:
    'Cannot settle {requested} against advance {advanceNumber} — only {available} is available.',
};

export const ADVANCE_PAYMENT_RESPONSES = {
  CREATED: 'Advance payment recorded successfully',
  UPDATED: 'Advance payment updated successfully',
  DELETED: 'Advance payment deleted successfully',
  APPROVED: 'Advance payment approved successfully',
  /** Goes on the book payment raised by approval, so its origin is obvious in any listing. */
  AUTO_BOOKED_REMARK: 'Auto-booked on approval of advance {advanceNumber}',
  REJECTED: 'Advance payment rejected successfully',
};

export enum AdvancePaymentSortableFields {
  ADVANCE_NUMBER = 'advanceNumber',
  ADVANCE_DATE = 'advanceDate',
  AMOUNT = 'amount',
  CREATED_AT = 'createdAt',
}

// ─────────────────────────── advance refund / loss ───────────────────────────

/**
 * How the open balance of an advance was closed when no invoice will consume it. A refund is a
 * bank transfer received from the vendor; a loss is an `advance_losses` row.
 */
export enum AdvanceClosureType {
  /** The vendor paid the money back into our bank account. */
  REFUND = 'REFUND',
  /** The money will not come back; closed as a loss (project cost). */
  LOSS = 'LOSS',
}

/** Shared by refunds (bank transfers) and losses: how much of an advance can still be closed. */
export const ADVANCE_CLOSURE_ERRORS = {
  ADVANCE_NOT_FOUND: 'Advance payment not found',
  ADVANCE_NOT_APPROVED:
    'Only an approved advance can be refunded or booked as loss. This advance is {status}.',
  NOTHING_TO_CLOSE:
    'Advance {advanceNumber} has nothing left to close. Paid to vendor {paid}, adjusted in invoices {settled}, already refunded / loss {recovered}, loss waiting for approval {pending}.',
  EXCEEDS_CLOSABLE:
    'You can close at most {available} on advance {advanceNumber}. You entered {requested}. ({available} = paid to vendor {paid} − adjusted in invoices {settled} − already refunded / loss {recovered} − loss waiting for approval {pending}.)',
  AMOUNT_MUST_BE_POSITIVE: 'Amount must be greater than zero.',
  // Taking a refund / loss back out must not leave the advance with more closed than settled.
  CANNOT_REVERSE:
    'This cannot be reversed — the advance would be left with more refund / loss than its settled amount.',
};

export const ADVANCE_LOSS_ERRORS = {
  NOT_FOUND: 'Advance loss entry not found',
  // One loss waits for approval at a time per advance.
  PENDING_EXISTS:
    'Advance {advanceNumber} already has a loss of {amount} waiting for approval. Approve or reject it first.',
  REMARKS_REQUIRED: 'Reason is required for a loss entry.',
  ALREADY_APPROVED: 'This loss entry is already approved.',
  ALREADY_REJECTED: 'This loss entry is already rejected.',
  DELETE_ONLY_PENDING: 'Only a pending or rejected loss entry can be deleted. Reject it first.',
  REJECT_REASON_REQUIRED: 'Rejection reason is required.',
};

export const ADVANCE_LOSS_RESPONSES = {
  CREATED: 'Loss recorded. It is waiting for approval.',
  DELETED: 'Loss entry deleted successfully',
  APPROVED: 'Loss approved. The advance balance is closed by this amount.',
  REJECTED: 'Loss entry rejected',
};

export enum AdvanceLossSortableFields {
  LOSS_DATE = 'lossDate',
  AMOUNT = 'amount',
  CREATED_AT = 'createdAt',
}
