import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { UserEntity } from 'src/modules/users/entities/user.entity';
import { ResignationEntity } from 'src/modules/resignations/entities/resignation.entity';
import {
  ClearanceCheck,
  FinalSettlementEventEntry,
  SettlementCalculation,
} from '../final-settlement.types';
import { ExitType, FinalSettlementStatus } from '../constants/final-settlement.constants';

/**
 * An employee's full and final settlement: the exit month's salary, the leave left, the expense
 * and fuel balances and the notice recovery. Each is settled where it belongs, then it is closed.
 */
@Entity('final_settlements')
@Index('IDX_FINAL_SETTLEMENT_USER', ['userId'])
@Index('IDX_FINAL_SETTLEMENT_STATUS', ['status'])
@Index('UQ_FINAL_SETTLEMENT_LIVE', ['userId'], {
  unique: true,
  where: `"deletedAt" IS NULL AND status <> 'CANCELLED'`,
})
export class FinalSettlementEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: UserEntity;

  @Column({ type: 'varchar', length: 20, default: FinalSettlementStatus.DRAFT })
  status: FinalSettlementStatus;

  @Column({ type: 'varchar', length: 20 })
  exitType: ExitType;

  /** The accepted resignation, for a resignation. */
  @Column({ type: 'uuid', nullable: true })
  resignationId: string | null;

  @ManyToOne(() => ResignationEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'resignationId' })
  resignation: ResignationEntity | null;

  /** The termination reason, for a termination. */
  @Column({ type: 'text', nullable: true })
  exitNote: string | null;

  /** As on the employee record when last worked out. */
  @Column({ type: 'date' })
  lastWorkingDate: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  netAmount: number;

  /** Fixed at closing; while a draft it is worked out live and this is the last saved one. */
  @Column({ type: 'jsonb' })
  calculation: SettlementCalculation;

  /** Fixed at closing; while a draft it is read live. */
  @Column({ type: 'jsonb', nullable: true })
  clearance: ClearanceCheck[] | null;

  @Column({ type: 'timestamp', nullable: true })
  closedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  closedBy: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  relievingLetterKey: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  events: FinalSettlementEventEntry[];
}
