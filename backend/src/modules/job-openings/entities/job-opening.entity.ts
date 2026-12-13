import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { JobOpeningStatus } from '../constants/job-opening.constants';

/**
 * A vacancy HR lists on the careers page. Only OPEN jobs whose deadline has not passed are
 * served by the public API; DRAFT is for preparing a listing, CLOSED stops new applications.
 */
@Entity('job_openings')
@Index('IDX_JOB_OPENING_STATUS', ['status'])
export class JobOpeningEntity extends BaseEntity {
  @Column({ type: 'varchar', length: 150 })
  title: string;

  /** Value from the `designations` configuration (same list as an employee's designation). */
  @Column({ type: 'varchar', length: 100, nullable: true })
  designation: string | null;

  @Column({ type: 'varchar', length: 150 })
  location: string;

  @Column({ type: 'varchar', length: 30 })
  employmentType: string;

  @Column({ type: 'decimal', precision: 4, scale: 1, default: 0 })
  experienceMinYears: number;

  @Column({ type: 'decimal', precision: 4, scale: 1, nullable: true })
  experienceMaxYears: number | null;

  /** Monthly gross range. Shown publicly only when showSalary is true. */
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  salaryMin: number | null;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  salaryMax: number | null;

  @Column({ type: 'boolean', default: false })
  showSalary: boolean;

  @Column({ type: 'int', default: 1 })
  openings: number;

  /** Accepted degrees: values from the `degrees` configuration. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  qualifications: string[];

  @Column({ type: 'jsonb', default: () => "'[]'" })
  skills: string[];

  @Column({ type: 'text' })
  description: string;

  @Column({ type: 'text', nullable: true })
  responsibilities: string | null;

  @Column({ type: 'text', nullable: true })
  requirements: string | null;

  @Column({ type: 'date', nullable: true })
  applicationDeadline: string | null;

  @Column({ type: 'varchar', length: 20, default: JobOpeningStatus.DRAFT })
  status: string;

  @Column({ type: 'timestamp', nullable: true })
  publishedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  closedAt: Date | null;
}
