import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { CandidateOtpPurpose, CandidateStatus } from '../constants/candidate.constants';

/**
 * A job seeker with a careers-portal login. Kept apart from `users` so candidates never show up
 * in employee lists, payroll or crons; a hired candidate is turned into a user later.
 */
@Entity('candidates')
@Index('UQ_CANDIDATE_EMAIL_ACTIVE', ['email'], { unique: true, where: '"deletedAt" IS NULL' })
export class CandidateEntity extends BaseEntity {
  @Column({ type: 'varchar', length: 100 })
  firstName: string;

  @Column({ type: 'varchar', length: 100 })
  lastName: string;

  /** Always stored in lower case. */
  @Column({ type: 'varchar', length: 150 })
  email: string;

  @Column({ type: 'varchar', length: 15 })
  phone: string;

  @Column({ type: 'varchar', length: 255 })
  password: string;

  @Column({ type: 'boolean', default: false })
  isEmailVerified: boolean;

  @Column({ type: 'timestamp', nullable: true })
  emailVerifiedAt: Date | null;

  @Column({ type: 'varchar', length: 20, default: CandidateStatus.ACTIVE })
  status: CandidateStatus;

  /** The current one-time code, hashed. Only one code is live at a time. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  otpHash: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  otpPurpose: CandidateOtpPurpose | null;

  @Column({ type: 'timestamp', nullable: true })
  otpExpiresAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  otpSentAt: Date | null;

  @Column({ type: 'int', default: 0 })
  otpAttempts: number;

  /** Part of every refresh token; bumping it signs the candidate out everywhere. */
  @Column({ type: 'int', default: 0 })
  tokenVersion: number;

  @Column({ type: 'timestamp', nullable: true })
  lastLoginAt: Date | null;
}
