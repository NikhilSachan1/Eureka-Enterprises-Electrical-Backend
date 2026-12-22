import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { UserEntity } from 'src/modules/users/entities/user.entity';
import {
  ExitType,
  ResignationReason,
  ResignationStatus,
  ShortNoticeAction,
} from '../constants/resignation.constants';
import { ResignationEventEntry } from '../resignation.types';

/** An employee's exit: a resignation decided by HR, or a termination by HR. */
@Entity('resignations')
@Index('IDX_RESIGNATION_USER', ['userId'])
@Index('IDX_RESIGNATION_STATUS', ['status'])
@Index('UQ_RESIGNATION_LIVE', ['userId'], {
  unique: true,
  where: `"deletedAt" IS NULL AND status IN ('SUBMITTED', 'ACCEPTED')`,
})
export class ResignationEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: UserEntity;

  @Column({ type: 'varchar', length: 20, default: ExitType.RESIGNATION })
  type: ExitType;

  @Column({ type: 'varchar', length: 20, default: ResignationStatus.SUBMITTED })
  status: ResignationStatus;

  /** Why the employee leaves; null for a termination, whose reason is the note. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  reason: ResignationReason | null;

  @Column({ type: 'text' })
  note: string;

  /** The notice period counts from this day (IST). */
  @Column({ type: 'date' })
  submittedOn: string;

  @Column({ type: 'date' })
  requestedLastDate: string;

  /** Owed notice; HR can correct it while accepting. */
  @Column({ type: 'int' })
  noticeDays: number;

  /** Set on acceptance, and copied to the employee record. */
  @Column({ type: 'date', nullable: true })
  lastWorkingDate: string | null;

  /** Null when the whole notice is served. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  shortNoticeAction: ShortNoticeAction | null;

  @Column({ type: 'timestamp', nullable: true })
  acceptedAt: Date | null;

  /** 1 for the first letter; one more each time HR changes the terms. */
  @Column({ type: 'int', default: 1 })
  issueNumber: number;

  /** When this issue was made: the date on the letter. */
  @Column({ type: 'timestamp', nullable: true })
  issuedAt: Date | null;

  /** The PDF of this issue; null until it is first opened. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  letterKey: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  events: ResignationEventEntry[];
}
