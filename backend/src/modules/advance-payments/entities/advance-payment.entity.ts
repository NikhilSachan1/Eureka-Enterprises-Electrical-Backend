import { Entity, Column, Index, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { PurchaseOrderEntity } from 'src/modules/purchase-orders/entities/purchase-order.entity';
import { SiteEntity } from 'src/modules/sites/entities/site.entity';
import { VendorEntity } from 'src/modules/vendors/entities/vendor.entity';
import { ContractorEntity } from 'src/modules/contractors/entities/contractor.entity';
import { UserEntity } from 'src/modules/users/entities/user.entity';
import { FinancialApprovalStatus } from 'src/modules/common/financials/financial.constants';

/**
 * Advance Payment — both sides, told apart by `partyType`.
 *
 * PURCHASE: money paid to a vendor against a PO **before** they raise a JMC/invoice. Approval
 * books it (Book Payment → Payment Sheet → Bank Transfer).
 * SALE: money a contractor pays us against a SALE PO before we invoice. There is no book payment:
 * the money is recorded as SALE bank transfers RECEIVED linked to the advance.
 *
 * Either way it is settled by hand against invoices of its own PO (see AdvanceSettlementEntity),
 * or its balance is closed by a refund or an approved loss (vendor) / retained amount (contractor).
 *
 * Carries no tax split at all — a single final `amount`, no GST/TDS, and nothing from it reaches
 * the GST register.
 */
@Entity('advance_payments')
@Index('IDX_ADVANCE_PAYMENTS_poId', ['poId'])
@Index('IDX_ADVANCE_PAYMENTS_siteId', ['siteId'])
@Index('IDX_ADVANCE_PAYMENTS_vendorId', ['vendorId'])
@Index('IDX_ADVANCE_PAYMENTS_contractorId', ['contractorId'])
@Index('IDX_ADVANCE_PAYMENTS_partyType', ['partyType'])
@Index('IDX_ADVANCE_PAYMENTS_approvalStatus', ['approvalStatus'])
export class AdvancePaymentEntity extends BaseEntity {
  /** PartyType: PURCHASE (vendor advance, paid out) | SALE (contractor advance, received). */
  @Column({ type: 'varchar', length: 20, default: 'PURCHASE' })
  partyType: string;

  /**
   * Supplied by the caller, not generated — it is whatever number the paying document carries.
   * Globally unique among live rows via `UQ_ADVANCE_PAYMENTS_NUMBER`; no format is imposed.
   */
  @Column({ type: 'varchar', length: 30 })
  advanceNumber: string;

  /**
   * The vendor's own reference for the advance. Optional by design — many vendors do not issue
   * one, and the user was explicit that this must not block recording the payment.
   */
  @Column({ type: 'varchar', length: 100, nullable: true })
  vendorAdvanceNumber: string | null;

  @Column({ type: 'uuid' })
  poId: string;

  @ManyToOne(() => PurchaseOrderEntity)
  @JoinColumn({ name: 'poId' })
  po: PurchaseOrderEntity;

  @Column({ type: 'uuid' })
  siteId: string;

  @ManyToOne(() => SiteEntity)
  @JoinColumn({ name: 'siteId' })
  site: SiteEntity;

  /** PURCHASE only. */
  @Column({ type: 'uuid', nullable: true })
  vendorId: string | null;

  @ManyToOne(() => VendorEntity, { nullable: true })
  @JoinColumn({ name: 'vendorId' })
  vendor: VendorEntity | null;

  /** SALE only. */
  @Column({ type: 'uuid', nullable: true })
  contractorId: string | null;

  @ManyToOne(() => ContractorEntity, { nullable: true })
  @JoinColumn({ name: 'contractorId' })
  contractor: ContractorEntity | null;

  @Column({ type: 'date' })
  advanceDate: Date;

  /** Single final amount. No taxable/GST/TDS breakdown exists for an advance. */
  @Column({ type: 'numeric', precision: 15, scale: 2 })
  amount: number;

  /**
   * How much of this advance is closed: consumed by invoices (advance_settlements) plus closed
   * without an invoice (refund bank transfers received + approved advance_losses). Cached sums; those rows
   * stay the source of truth, mirroring how purchase_orders caches its own totals.
   * `amount - settledAmount` is the balance still open. The invoice part alone is
   * `settledAmount - recoveredAmount`.
   */
  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  settledAmount: number;

  /**
   * The part of `settledAmount` closed by a refund or an approved loss rather than by
   * invoices. Cached sum of refund transfers and approved advance_losses.
   */
  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  recoveredAmount: number;

  /** The vendor's temporary / "kind of" invoice that justified paying in advance. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  fileKey: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  fileName: string | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  /** Mirrors PO / JMC / Invoice. Only an APPROVED advance can be booked or settled. */
  @Column({ type: 'varchar', length: 20, default: FinancialApprovalStatus.PENDING })
  approvalStatus: string;

  @Column({ type: 'uuid', nullable: true })
  approvalBy: string | null;

  @ManyToOne(() => UserEntity, { nullable: true })
  @JoinColumn({ name: 'approvalBy' })
  approvalByUser: UserEntity | null;

  @Column({ type: 'timestamp', nullable: true })
  approvalAt: Date | null;

  @Column({ type: 'text', nullable: true })
  rejectionReason: string | null;

  /**
   * Set when a book payment is raised against this advance. Together with `settledAmount > 0` it
   * is what locks the advance against edit and delete — once money has moved or been reconciled,
   * changing the record would desynchronise the rollups.
   */
  @Column({ type: 'boolean', default: false })
  hasBookPayment: boolean;
}
