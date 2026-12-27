export const INVOICE_ERRORS = {
  // ── Advance settlement (manual) ───────────────────────────────────────────
  SETTLE_INVOICE_NOT_PURCHASE:
    'Advances can only be settled against vendor or contractor invoices.',
  SETTLE_INVOICE_NOT_APPROVED:
    'The invoice must be approved before an advance can be settled against it.',
  SETTLE_ADVANCE_NOT_FOUND: 'Advance payment not found.',
  SETTLE_ADVANCE_NOT_APPROVED: 'The advance payment must be approved before it can be settled.',
  SETTLE_DIFFERENT_PO:
    'This advance belongs to a different PO. An advance can only be settled against invoices of its own PO.',
  SETTLE_ADVANCE_FULLY_SETTLED: 'Advance {advanceNumber} is already fully settled.',
  SETTLE_EXCEEDS_ADVANCE_BALANCE:
    'Advance {advanceNumber} has only {balance} left to settle. You entered {requested}.',
  SETTLE_NO_DUE:
    'This invoice has nothing left to settle — its net payable of {netPayable} is already covered by advances and booked payments.',
  SETTLE_NO_DUE_SALE:
    'This invoice has nothing left to settle — its net receivable of {netPayable} is already covered by advances and receipts.',
  SETTLE_EXCEEDS_DUE: 'Only {due} is due on this invoice. You entered {requested}.',
  SETTLE_ADVANCE_NOT_PAID:
    'Advance {advanceNumber} has not been paid to the vendor yet — its bank transfer is pending. It can be settled only after the money is transferred.',
  SETTLE_EXCEEDS_PAID:
    'Only {paid} of advance {advanceNumber} has been transferred to the vendor, so at most {settleable} can be settled now. You entered {requested}.',
  SETTLE_ADVANCE_NOT_RECEIVED:
    'Advance {advanceNumber} has not been received from the contractor yet. Record the receipt first, then settle.',
  SETTLE_EXCEEDS_RECEIVED:
    'Only {paid} of advance {advanceNumber} has been received from the contractor, so at most {settleable} can be settled now. You entered {requested}.',
  SETTLEMENT_NOT_FOUND: 'No settlement found to reverse for this invoice.',
  /** Book-payment dropdown reason; same rule as BOOK_PAYMENT_ERRORS.PO_HAS_UNSETTLED_ADVANCE. */
  BOOK_BLOCKED_UNSETTLED_ADVANCE:
    'Settle advance first — {balance} of advance on this PO is not settled yet ({advances}). Pay it (bank transfer) if pending, settle it, then book',
  /** Contractor receipt dropdown reason; same rule as BANK_TRANSFER_ERRORS.PO_HAS_UNSETTLED_ADVANCE. */
  RECEIPT_BLOCKED_UNSETTLED_ADVANCE:
    'Settle advance first — {balance} received as advance on this PO is not settled yet ({advances}). Settle it against this invoice, then record the receipt',
  CANNOT_UNLOCK_HAS_SETTLEMENTS:
    'This invoice has {count} advance settlement(s) totalling {amount}. Remove them first — unlocking would let the amount change while the settlement still points at the old figure.',

  NOT_FOUND: 'Invoice not found',
  ONLY_APPROVED_LOCKED_CAN_REQUEST_UNLOCK: 'Only APPROVED locked invoices can request unlock.',
  JMC_NOT_FOUND: 'Parent JMC not found',
  JMC_NOT_APPROVED: 'Parent JMC must be approved before creating an Invoice',
  JMC_NOT_APPROVED_FOR_APPROVAL: 'Cannot approve Invoice — parent JMC must be approved first.',
  REPORT_REQUIRED_FOR_PURCHASE:
    'A Report must exist for this JMC before a PURCHASE-side Invoice can be created (BRD §4.4)',
  INVOICE_ALREADY_EXISTS_FOR_JMC: 'An Invoice already exists for this JMC (1 JMC = 1 Invoice)',
  INVOICE_NUMBER_EXISTS: 'Invoice number already exists',
  SALE_INVOICE_NUMBER_EXISTS:
    'Invoice number {invoiceNumber} is already used by another sale invoice. Each sale invoice needs its own number.',
  PURCHASE_INVOICE_NUMBER_EXISTS:
    'Invoice number {invoiceNumber} is already entered for this vendor. Check whether this bill was added before.',
  AMOUNT_VALIDATION_FAILED: 'Total amount must equal taxable + GST amount',
  CANNOT_DELETE_HAS_CHILDREN: 'Cannot delete invoice — payments / book payments exist against it.',
  PO_CEILING_EXCEEDED_ON_SAVE:
    'PO total is {poTotal} and other pending/approved invoices on this PO come to {existing}, so this invoice can be at most {remaining}. You entered {requested}. Reduce the amount or amend the PO.',
  INVOICE_INCOMPLETE:
    'Invoice is incomplete — invoiceNumber, invoiceDate, amounts, and attachment must all be filled before approving.',
};

export const INVOICE_RESPONSES = {
  CREATED: 'Invoice created successfully',
  UPDATED: 'Invoice updated successfully',
  DELETED: 'Invoice deleted successfully',
  APPROVED: 'Invoice approved',
  REJECTED: 'Invoice rejected',
  UNLOCK_REQUESTED: 'Unlock request submitted',
  UNLOCK_GRANTED: 'Invoice unlocked',
  UNLOCK_REJECTED: 'Unlock request rejected — invoice remains locked',
  ADVANCE_SETTLED: 'Advance settled against the invoice successfully',
  ADVANCE_UNSETTLED: 'Advance settlement reversed successfully',
};
