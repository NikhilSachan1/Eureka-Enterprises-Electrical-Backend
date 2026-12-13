import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { JoiningStatus } from '../constants/joining.constants';
import { JoiningEventEntry } from '../joining.types';

/**
 * The joining letter of an accepted offer: sent by HR, accepted by the candidate, then the joining
 * that turns the candidate into an employee. A change to the offer terms re-issues the letter.
 */
@Entity('application_joinings')
@Index('IDX_APPLICATION_JOINING_APPLICATION', ['applicationId'])
@Index('IDX_APPLICATION_JOINING_CANDIDATE', ['candidateId'])
@Index('UQ_APPLICATION_JOINING_LIVE', ['applicationId'], {
  unique: true,
  where: `"deletedAt" IS NULL AND status <> 'CANCELLED'`,
})
export class ApplicationJoiningEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  applicationId: string;

  @Column({ type: 'uuid' })
  candidateId: string;

  /** The accepted offer the letter is written from. */
  @Column({ type: 'uuid' })
  offerId: string;

  @Column({ type: 'varchar', length: 20, default: JoiningStatus.SENT })
  status: JoiningStatus;

  /** 1 for the first letter; one more each time a change of terms re-issues it. */
  @Column({ type: 'int', default: 1 })
  issueNumber: number;

  /** When this issue went out: the date on the letter. */
  @Column({ type: 'timestamp' })
  issuedAt: Date;

  /** The PDF of this issue; null until it is first opened. The accepted copy is kept as it was. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  letterKey: string | null;

  @Column({ type: 'timestamp', nullable: true })
  acceptedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  joinedAt: Date | null;

  /** The employee made on joining. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  employeeId: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  events: JoiningEventEntry[];
}
