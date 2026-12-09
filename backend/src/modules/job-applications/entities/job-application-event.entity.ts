import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { ApplicationActorType, JobApplicationStatus } from '../constants/job-application.constants';

/** One step in an application's history: who moved it, from what to what, and why. */
@Entity('job_application_events')
@Index('IDX_JOB_APPLICATION_EVENT_APPLICATION', ['applicationId'])
export class JobApplicationEventEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  applicationId: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  fromStatus: JobApplicationStatus | null;

  @Column({ type: 'varchar', length: 20 })
  toStatus: JobApplicationStatus;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 20 })
  actorType: ApplicationActorType;

  /** A candidate id or a user id, by actorType. */
  @Column({ type: 'uuid' })
  actorId: string;
}
