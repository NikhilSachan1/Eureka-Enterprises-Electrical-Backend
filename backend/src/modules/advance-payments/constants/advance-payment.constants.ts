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
