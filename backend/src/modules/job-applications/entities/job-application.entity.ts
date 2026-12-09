import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { JobApplicationStatus } from '../constants/job-application.constants';
import { CandidateProfileView } from '../../candidates/candidate-profile.types';

/**
 * A candidate's application for one job: one row per candidate and job. Withdrawing keeps the
 * row, and applying again while the job is open reuses it.
 */
@Entity('job_applications')
@Index('UQ_JOB_APPLICATION_CANDIDATE_JOB', ['candidateId', 'jobOpeningId'], {
  unique: true,
  where: '"deletedAt" IS NULL',
})
@Index('IDX_JOB_APPLICATION_JOB', ['jobOpeningId'])
export class JobApplicationEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  candidateId: string;

  @Column({ type: 'uuid' })
  jobOpeningId: string;

  @Column({ type: 'varchar', length: 20, default: JobApplicationStatus.APPLIED })
  status: JobApplicationStatus;

  @Column({ type: 'timestamp' })
  appliedAt: Date;

  @Column({ type: 'timestamp' })
  statusChangedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  withdrawnAt: Date | null;

  /** The profile as it was when the candidate applied (documents as metadata only). */
  @Column({ type: 'jsonb' })
  profileSnapshot: Omit<CandidateProfileView, 'completion'>;
}
