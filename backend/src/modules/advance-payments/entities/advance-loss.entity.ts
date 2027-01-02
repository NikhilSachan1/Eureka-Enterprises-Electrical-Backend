import { Entity, Column, Index, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { AdvancePaymentEntity } from './advance-payment.entity';
import { PurchaseOrderEntity } from 'src/modules/purchase-orders/entities/purchase-order.entity';
import { SiteEntity } from 'src/modules/sites/entities/site.entity';
import { VendorEntity } from 'src/modules/vendors/entities/vendor.entity';
import { ContractorEntity } from 'src/modules/contractors/entities/contractor.entity';
import { UserEntity } from 'src/modules/users/entities/user.entity';
import { FinancialApprovalStatus } from 'src/modules/common/financials/financial.constants';

/**
 * Advance loss — an advance balance closed with no invoice and no money moving:
 *  - PURCHASE: vendor advance money that will not come back (loss, a project cost);
 *  - SALE: contractor advance money we keep ("retained", counted as money in).
 * (Money that does move back is a bank transfer linked to the advance, not a row here.)
 *
 * Waits for approval. Approval adds the amount to the advance's `settledAmount` and
 * `recoveredAmount`; rejecting an approved one takes it back out.
 *
 * `poId`, `siteId`, `partyType` and the party are copied from the advance for cheap filtering.
 */
@Entity('advance_losses')
@Index('IDX_ADVANCE_LOSSES_advancePaymentId', ['advancePaymentId'])
@Index('IDX_ADVANCE_LOSSES_siteId', ['siteId'])
@Index('IDX_ADVANCE_LOSSES_vendorId', ['vendorId'])
@Index('IDX_ADVANCE_LOSSES_contractorId', ['contractorId'])
@Index('IDX_ADVANCE_LOSSES_partyType', ['partyType'])
@Index('IDX_ADVANCE_LOSSES_approvalStatus', ['approvalStatus'])
export class AdvanceLossEntity extends BaseEntity {
  /** PartyType of its advance: PURCHASE (loss) | SALE (retained). */
  @Column({ type: 'varchar', length: 20, default: 'PURCHASE' })
  partyType: string;

  @Column({ type: 'uuid' })
  advancePaymentId: string;

  @ManyToOne(() => AdvancePaymentEntity)
  @JoinColumn({ name: 'advancePaymentId' })
  advancePayment: AdvancePaymentEntity;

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

  @Column({ type: 'uuid', nullable: true })
  vendorId: string | null;

  @ManyToOne(() => VendorEntity, { nullable: true })
  @JoinColumn({ name: 'vendorId' })
  vendor: VendorEntity | null;

  @Column({ type: 'uuid', nullable: true })
  contractorId: string | null;

  @ManyToOne(() => ContractorEntity, { nullable: true })
  @JoinColumn({ name: 'contractorId' })
  contractor: ContractorEntity | null;

  /** The date the balance was closed as a loss. */
  @Column({ type: 'date' })
  lossDate: Date;

  @Column({ type: 'numeric', precision: 15, scale: 2 })
  amount: number;

  /** Proof / approval note. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  fileKey: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  fileName: string | null;

  /** Why the money is not coming back. */
  @Column({ type: 'text' })
  remarks: string;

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
}
