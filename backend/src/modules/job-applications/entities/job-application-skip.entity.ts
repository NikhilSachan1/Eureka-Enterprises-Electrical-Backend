import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { ApplicationSkipStage } from '../constants/job-application.constants';

/** HR skipped the MCQ test or the interviews on an application, and why. Never edited. */
@Entity('job_application_skips')
@Index('IDX_JOB_APPLICATION_SKIP_APPLICATION', ['applicationId'])
export class JobApplicationSkipEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  applicationId: string;

  @Column({ type: 'varchar', length: 20 })
  stage: ApplicationSkipStage;

  @Column({ type: 'text' })
  reason: string;
}
