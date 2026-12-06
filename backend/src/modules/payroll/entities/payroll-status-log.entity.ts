import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';

/** Field changed by an edit: value before and after. */
export type PayrollLogChanges = Record<
  string,
  { from: number | string | null; to: number | string | null }
>;

/**
 * Activity trail of a payroll — one row per event (generated, edited, approved, paid,
 * cancelled). `createdBy` / `createdAt` are who did it and when.
 */
@Entity('payroll_status_logs')
@Index('IDX_PAYROLL_STATUS_LOG_PAYROLL', ['payrollId'])
export class PayrollStatusLogEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  payrollId: string;

  @Column({ type: 'varchar', length: 20 })
  action: string; // PayrollLogAction

  @Column({ type: 'varchar', length: 20, nullable: true })
  fromStatus: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  toStatus: string | null;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @Column({ type: 'jsonb', nullable: true })
  changes: PayrollLogChanges | null;
}
