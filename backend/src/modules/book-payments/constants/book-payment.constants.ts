export const BOOK_PAYMENT_ERRORS = {
  NOT_FOUND: 'Book payment not found.',
  CANNOT_UPDATE_HAS_TRANSFER: 'Cannot update book payment — a bank transfer exists.',
  ADVANCE_BACKED_AMOUNT_NOT_EDITABLE:
    'The amount of an advance-backed book payment cannot be edited here. Adjust the advance payment instead.',
  INVOICE_NOT_FOUND: 'Invoice not found.',
  ADVANCE_NOT_FOUND: 'Advance payment not found.',
  ADVANCE_NOT_APPROVED: 'Advance payment must be approved before a payment can be booked for it.',
  ADVANCE_FULLY_BOOKED:
    'Advance {advanceNumber} of {amount} is already fully booked ({booked}). No further payment can be booked against it.',
  ADVANCE_CEILING_EXCEEDED:
    'Advance {advanceNumber} is {amount}. {booked} is already booked, so you can book at most {remaining}. You entered {requested}.',
  INVOICE_NOT_APPROVED: 'Invoice must be approved before booking payment.',
  INVOICE_NOT_PURCHASE: 'Book payments can only be created for PURCHASE side invoices.',
  INVOICE_CEILING_EXCEEDED:
    'Invoice ceiling exceeded — sum of booked payments cannot exceed invoice net payable amount.',
  // Same rule as INVOICE_CEILING_EXCEEDED, but stating the figures so the user knows what
  // to enter instead of having to work the remainder out themselves.
  INVOICE_CEILING_EXCEEDED_DETAIL:
    'Invoice net payable is {netPayable}. {advance} was already paid as an advance and {booked} is already booked, so you can book at most {remaining}. You entered {requested}.',
  // An approved advance on the PO with any balance left must be settled against the invoice
  // first; booking around it pays the vendor in full while the advance stays outstanding.
  PO_HAS_UNSETTLED_ADVANCE:
    'This PO still has {balance} of advance not settled ({advances}). Complete the advance bank transfer if it is still pending, settle the advance against this invoice (Invoices → Settle advance), then book the payment.',
  INVOICE_FULLY_BOOKED:
    'Invoice net payable of {netPayable} is already fully covered ({advance} by advance, {booked} booked). No further payment can be booked against it.',
  CANNOT_DELETE_HAS_TRANSFER:
    'Cannot delete book payment — a bank transfer exists. Delete the bank transfer first.',
  CANNOT_UPDATE_TDS_PAID:
    'Cannot update — TDS payment has already been released against this book payment.',
  CANNOT_DELETE_TDS_PAID:
    'Cannot delete — TDS payment has already been released against this book payment.',
  AMOUNT_VALIDATION_FAILED: 'Payment total amount must be greater than zero.',
  PAYMENT_HOLD_REASON_REQUIRED:
    'paymentHoldReason is required when paymentHoldAmount is greater than 0.',
  PAYMENT_HOLD_EXCEEDS_TOTAL:
    'paymentHoldAmount must be less than paymentTotalAmount — at least ₹1 must be transferred.',
  CANNOT_EDIT_APPROVED: 'Cannot edit an approved book payment — it is locked.',
  CANNOT_DELETE_APPROVED: 'Cannot delete an approved book payment — it is locked.',
  ALREADY_APPROVED: 'Book payment is already approved.',
  CANNOT_REJECT_APPROVED: 'Cannot reject an already approved book payment.',
  BOOK_PAYMENT_NOT_APPROVED: 'Book payment must be approved before creating a bank transfer.',
  ONLY_APPROVED_LOCKED_CAN_REQUEST_UNLOCK: 'Only APPROVED locked book payments can request unlock.',
  CANNOT_UNLOCK_HAS_TRANSFER:
    'Cannot unlock — a bank transfer exists against this book payment. Reverse the bank transfer first.',
  GST_RELEASE_ONLY_FROM_GST_SUMMARY:
    'A GST release is booked from the GST summary, after the entry is verified in GSTR-2B.',
  GST_RELEASE_AMOUNT_NOT_EDITABLE:
    'The amount of a GST release is the full held GST of the invoice and cannot be edited.',
  DROPDOWN_FILTER_REQUIRED: 'Pass invoiceId, or siteId with paymentType.',
};

/** Book Payment dropdown (bank transfer creation): label prefix per source and ineligibility reasons. */
export const BOOK_PAYMENT_DROPDOWN = {
  SOURCE_LABEL: {
    INVOICE: 'Invoice',
    ADVANCE: 'Advance',
    GST_RELEASE: 'GST Release',
  } as Record<string, string>,
  REASON_HAS_TRANSFER: 'Bank transfer already created for this book payment (1:1 rule)',
  REASON_NOT_APPROVED: 'Book payment is not approved yet',
} as const;

export const GST_HOLD_REMARK =
  'GST component withheld pending vendor compliance verification. The GST amount will be disbursed upon receipt of a compliance certificate or upon verification of return filing status on the GST portal.';

export const BOOK_PAYMENT_RESPONSES = {
  CREATED: 'Book payment created successfully.',
  UPDATED: 'Book payment updated successfully.',
  DELETED: 'Book payment deleted successfully.',
  APPROVED: 'Book payment approved successfully.',
  REJECTED: 'Book payment rejected successfully.',
  UNLOCK_REQUESTED: 'Unlock request submitted',
  UNLOCK_GRANTED: 'Book payment unlocked',
  UNLOCK_REJECTED: 'Unlock request rejected — book payment remains locked',
};

/**
 * What a book payment is raised against. Exactly one of `invoiceId` / `advancePaymentId` is set
 * to match, enforced in the database by CHK_BOOK_PAYMENT_SOURCE.
 *
 * INVOICE is the default so every row that predates advance payments reads correctly — all of them
 * were invoice-backed, since nothing else was possible.
 */
/**
 * List filter "payment type", the same for bookings and bank transfers: an invoice payment, an
 * advance, or held GST (released to a vendor / received from a client).
 */
export enum PaymentTypeFilter {
  INVOICE = 'INVOICE',
  ADVANCE = 'ADVANCE',
  GST = 'GST',
}

export enum BookPaymentSourceType {
  INVOICE = 'INVOICE',
  ADVANCE = 'ADVANCE',
  /**
   * Held GST released to the vendor. Invoice-backed, but outside the invoice's payment ceiling
   * (taxable − TDS on a held invoice) and its bookedTotal / paidTotal rollups — the GST register
   * tracks it. Created only from the GST summary, after the entry is verified in GSTR-2B.
   */
  GST_RELEASE = 'GST_RELEASE',
}
