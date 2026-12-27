import { Entity, Column, Index, ManyToOne, JoinColumn, OneToOne } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { SiteInvoiceEntity } from 'src/modules/site-invoices/entities/site-invoice.entity';
import { BookPaymentEntity } from 'src/modules/book-payments/entities/book-payment.entity';
import { SiteEntity } from 'src/modules/sites/entities/site.entity';
import { ContractorEntity } from 'src/modules/contractors/entities/contractor.entity';
import { VendorEntity } from 'src/modules/vendors/entities/vendor.entity';
import { UserEntity } from 'src/modules/users/entities/user.entity';
import { FinancialApprovalStatus } from 'src/modules/common/financials/financial.constants';
import { PaymentAdviceEntity } from 'src/modules/payment-advices/entities/payment-advice.entity';
import { CompanyBankAccountEntity } from 'src/modules/company-bank-accounts/entities/company-bank-account.entity';
import { AdvancePaymentEntity } from 'src/modules/advance-payments/entities/advance-payment.entity';

/**
 * Bank Transfer — both SALE and PURCHASE sides (§5.1.8)
 *
 * SALE: links directly to invoice (invoiceId set, bookPaymentId null)
 *       Σ transferAmount per invoice ≤ invoice.totalAmount
 *
 * PURCHASE: links to book payment (bookPaymentId set, invoiceId null)
 *           1:1 with book payment, transferAmount = bookPayment.paymentTotalAmount
 *           Auto-generates a payment advice on creation
 *
 * PURCHASE, direction RECEIVED: a refund — the vendor sent advance money back. Links to the advance
 * (advancePaymentId set, bookPaymentId / invoiceId null); no payment advice. Closes that much of
 * the advance's balance.
 *
 * SALE linked to a contractor advance (advancePaymentId set, invoiceId / bookPaymentId null):
 * RECEIVED = money the contractor paid ahead of any invoice; PAID = money we gave back (refund).
 *
 * `direction` is the money's way relative to us: PAID (out) or RECEIVED (in).
 */
@Entity('bank_transfers')
@Index('IDX_BANK_TRANSFER_PARTY_TYPE', ['partyType'])
@Index('IDX_BANK_TRANSFER_INVOICE', ['invoiceId'])
@Index('IDX_BANK_TRANSFER_BOOK_PAYMENT', ['bookPaymentId'])
@Index('IDX_BANK_TRANSFER_SITE', ['siteId'])
@Index('IDX_BANK_TRANSFER_UTR', ['utrNumber'])
@Index('IDX_BANK_TRANSFER_FINANCIAL_YEAR', ['financialYear'])
export class BankTransferEntity extends BaseEntity {
  @Column({ type: 'varchar', length: 20 })
  partyType: string; // SALE | PURCHASE

  /**
   * REGULAR = invoice / advance payment. GST = held GST released to a vendor or received from a
   * client — kept out of invoice / PO paidTotal; settled through the GST register.
   */
  @Column({ type: 'varchar', length: 20, default: 'REGULAR' })
  paymentType: string;

  /** BankTransferDirection: PAID (money out) | RECEIVED (money in). */
  @Column({ type: 'varchar', length: 10, default: 'PAID' })
  direction: string;

  /**
   * The advance this transfer moves money for, when there is no booking / invoice in between: a
   * vendor refund, a contractor advance receipt, or money given back to a contractor.
   */
  @Column({ type: 'uuid', nullable: true })
  advancePaymentId: string | null;

  @ManyToOne(() => AdvancePaymentEntity, { nullable: true })
  @JoinColumn({ name: 'advancePaymentId' })
  advancePayment: AdvancePaymentEntity | null;

  // For SALE side: direct link to invoice (nullable)
  @Column({ type: 'uuid', nullable: true })
  invoiceId: string | null;

  @ManyToOne(() => SiteInvoiceEntity, { nullable: true })
  @JoinColumn({ name: 'invoiceId' })
  invoice: SiteInvoiceEntity | null;

  // For PURCHASE side: link to book payment (nullable, unique — 1:1)
  @Column({ type: 'uuid', nullable: true })
  bookPaymentId: string | null;

  @OneToOne(() => BookPaymentEntity, { nullable: true })
  @JoinColumn({ name: 'bookPaymentId' })
  bookPayment: BookPaymentEntity | null;

  // Denormalized fields for fast queries
  @Column({ type: 'uuid' })
  siteId: string;

  @ManyToOne(() => SiteEntity)
  @JoinColumn({ name: 'siteId' })
  site: SiteEntity;

  @Column({ type: 'uuid', nullable: true })
  contractorId: string | null;

  @ManyToOne(() => ContractorEntity, { nullable: true })
  @JoinColumn({ name: 'contractorId' })
  contractor: ContractorEntity | null;

  @Column({ type: 'uuid', nullable: true })
  vendorId: string | null;

  @ManyToOne(() => VendorEntity, { nullable: true })
  @JoinColumn({ name: 'vendorId' })
  vendor: VendorEntity | null;

  // Denormalized pointer to PO for rollup maintenance
  @Column({ type: 'uuid' })
  poId: string;

  @Column({ type: 'varchar', length: 100 })
  utrNumber: string;

  @Column({ type: 'date' })
  transferDate: Date;

  @Column({ type: 'decimal', precision: 15, scale: 2 })
  transferAmount: number;

  // Financial year for partitioning (e.g., "2526" for FY 2025-26)
  @Column({ type: 'varchar', length: 10 })
  financialYear: string;

  // Proof attachment (optional)
  @Column({ type: 'varchar', length: 500, nullable: true })
  proofFileKey: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  proofFileName: string | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  // Auto-approved and auto-locked on creation — admin must unlock to edit/delete
  @Column({ type: 'varchar', length: 20, default: FinancialApprovalStatus.APPROVED })
  approvalStatus: string;

  @Column({ type: 'boolean', default: false })
  isLocked: boolean;

  @Column({ type: 'uuid', nullable: true })
  approvalBy: string | null;

  @ManyToOne(() => UserEntity, { nullable: true })
  @JoinColumn({ name: 'approvalBy' })
  approvalByUser: UserEntity | null;

  @Column({ type: 'timestamp', nullable: true })
  approvalAt: Date | null;

  // Inverse side of PaymentAdvice.bankTransfer (PURCHASE only)
  @OneToOne(() => PaymentAdviceEntity, (pa) => pa.bankTransfer, { nullable: true, eager: false })
  paymentAdvice: PaymentAdviceEntity | null;

  // Which of the org's own bank accounts this was paid from.
  @Column({ type: 'uuid', nullable: true })
  paidFromAccountId: string | null;

  @ManyToOne(() => CompanyBankAccountEntity, { nullable: true })
  @JoinColumn({ name: 'paidFromAccountId' })
  paidFromAccount: CompanyBankAccountEntity | null;
}
