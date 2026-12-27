export const BANK_TRANSFER_ERRORS = {
  CANNOT_CHANGE_FINANCIAL_YEAR:
    'The new transfer date is in a different financial year. Pick a date in the same financial year.',
  NOT_FOUND: 'Bank transfer not found.',
  ADVANCE_SETTLED_ON_TRANSFER:
    'Advance {advanceNumber} has {settled} settled against invoices using this transfer. Reverse the advance settlement first, then delete the transfer.',
  INVOICE_NOT_FOUND: 'Invoice not found.',
  INVOICE_NOT_APPROVED: 'Invoice must be approved before creating a bank transfer.',
  INVOICE_NOT_SALE_SIDE: 'Invoice must belong to a SALE side for this operation.',
  BOOK_PAYMENT_NOT_FOUND: 'Book payment not found.',
  BOOK_PAYMENT_NOT_APPROVED: 'Book payment must be approved before creating a bank transfer.',
  BOOK_PAYMENT_HAS_TRANSFER: 'This book payment already has a bank transfer (1:1).',
  AMOUNT_MISMATCH_PURCHASE:
    'Bank transfer amount must equal the book payment amount exactly for PURCHASE side.',
  INVOICE_CEILING_EXCEEDED:
    'Invoice net payable is {netPayable}. {paid} is already transferred, so you can transfer at most {remaining}. You entered {requested}.',
  INVOICE_CEILING_EXCEEDED_SALE:
    'Invoice net receivable is {netPayable}. {paid} is already received and {advance} settled from advances, so you can receive at most {remaining}. You entered {requested}.',
  PO_HAS_UNSETTLED_ADVANCE:
    'Settle advance first — {balance} received as advance on this PO is not settled yet ({advances}). Settle it against this invoice, then record the receipt.',
  ADVANCE_NOT_CONTRACTOR:
    'A receipt can only be recorded against a contractor advance. Vendor advances are paid through book payments.',
  ADVANCE_NOT_APPROVED_FOR_RECEIPT:
    'Only an approved advance can take a receipt. This advance is {status}.',
  ADVANCE_RECEIPT_EXCEEDS:
    'Advance {advanceNumber} is {amount}. {received} is already received, so you can record at most {remaining}. You entered {requested}.',
  ADVANCE_RECEIPT_SETTLED:
    'Advance {advanceNumber} has {settled} adjusted in invoices, refunded or retained, and only {remainingAfter} would be left received. Reverse the settlement / refund / retained entry first, then delete this receipt.',
  ADVANCE_RECEIPT_CANNOT_CHANGE_AMOUNT:
    'Cannot change the amount of an advance receipt. Delete it and record it again.',
  INVALID_PARTY_SALE: 'For SALE side, invoiceId is required and bookPaymentId must be null.',
  INVALID_PARTY_PURCHASE:
    'For PURCHASE side, bookPaymentId is required and invoiceId must be null.',
  CANNOT_DELETE_HAS_ADVICE:
    'Cannot delete bank transfer — a payment advice exists. Delete the payment advice first.',
  CANNOT_CHANGE_AMOUNT_ADVICE_EXISTS: 'Cannot change transfer amount — a payment advice exists.',
  CANNOT_CHANGE_AMOUNT_PURCHASE:
    'Cannot change transfer amount on PURCHASE side — it must match book payment.',
  CANNOT_UPDATE_TDS_PAID:
    'Cannot update — TDS payment has already been released against this bank transfer.',
  CANNOT_DELETE_TDS_PAID:
    'Cannot delete — TDS payment has already been released against this bank transfer.',
  LOCKED: 'Bank transfer is locked. Admin must unlock it before editing or deleting.',
  ALREADY_LOCKED: 'Bank transfer is already locked.',
  ALREADY_UNLOCKED: 'Bank transfer is already unlocked.',
  ADVICE_ONLY_PURCHASE: 'A payment advice exists only for vendor (purchase) bank transfers.',
  REFUND_CANNOT_CHANGE_AMOUNT:
    'Cannot change the amount of a refund. Delete it and record it again.',
  CANNOT_CHANGE_AMOUNT_GST:
    'Cannot change the amount of a GST payment — it is the full held GST of the invoice.',
};

/**
 * What a bank transfer pays. REGULAR = the invoice / advance payment itself. GST = held GST
 * released to a vendor (via a GST_RELEASE book payment) or received from a client. GST transfers
 * never touch invoice / PO paidTotal; the GST register records their settlement.
 */
export enum BankTransferPaymentType {
  REGULAR = 'REGULAR',
  GST = 'GST',
}

export const BANK_TRANSFER_RESPONSES = {
  CREATED: 'Bank transfer created successfully.',
  UPDATED: 'Bank transfer updated successfully.',
  DELETED: 'Bank transfer deleted successfully.',
  REFUND_CREATED: 'Refund recorded. The advance balance is closed by this amount.',
  ADVANCE_RECEIPT_CREATED: 'Advance receipt recorded.',
  LOCKED: 'Bank transfer locked successfully.',
  UNLOCKED: 'Bank transfer unlocked successfully.',
  ADVICE_REGENERATED: 'Payment advice {referenceNumber} regenerated with the latest details.',
  PDF_GENERATING:
    'Payment advice PDF is being generated and will be ready within 2 minutes. You can download it from the payment advice details once ready.',
  TDS_AT_INVOICE:
    'TDS deduction (if applicable) is captured at invoice level and has been recorded in the TDS register.',
};
