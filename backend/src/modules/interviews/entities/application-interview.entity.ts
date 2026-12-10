import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import {
  InterviewMode,
  InterviewRoundType,
  InterviewStatus,
} from '../constants/interview.constants';
import { InterviewRescheduleEntry, InterviewResultChangeEntry } from '../interview.types';

/**
 * One interview round of an application. The candidate sees the details, the reschedule and
 * cancel reasons and the result; the rating and feedback stay with HR.
 */
@Entity('application_interviews')
@Index('IDX_APPLICATION_INTERVIEW_APPLICATION', ['applicationId'])
@Index('IDX_APPLICATION_INTERVIEW_CANDIDATE', ['candidateId'])
@Index('UQ_APPLICATION_INTERVIEW_OPEN', ['applicationId'], {
  unique: true,
  where: `"deletedAt" IS NULL AND status IN ('SCHEDULED', 'COMPLETED', 'ON_HOLD')`,
})
export class ApplicationInterviewEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  applicationId: string;

  @Column({ type: 'uuid' })
  candidateId: string;

  /** 1 for the first round that was not cancelled, and so on. */
  @Column({ type: 'int' })
  roundNumber: number;

  @Column({ type: 'varchar', length: 20 })
  roundType: InterviewRoundType;

  @Column({ type: 'timestamp' })
  scheduledAt: Date;

  @Column({ type: 'int' })
  durationMinutes: number;

  @Column({ type: 'varchar', length: 20 })
  mode: InterviewMode;

  /** In person: the address. */
  @Column({ type: 'text', nullable: true })
  location: string | null;

  /** Video: the meeting link. */
  @Column({ type: 'text', nullable: true })
  meetingLink: string | null;

  /** Set when an employee was picked; the name is kept either way. */
  @Column({ type: 'uuid', nullable: true })
  interviewerUserId: string | null;

  @Column({ type: 'varchar', length: 150 })
  interviewerName: string;

  /** Shown to the candidate. */
  @Column({ type: 'text', nullable: true })
  candidateNote: string | null;

  @Column({ type: 'varchar', length: 20, default: InterviewStatus.SCHEDULED })
  status: InterviewStatus;

  /** Every reschedule, oldest first. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  reschedules: InterviewRescheduleEntry[];

  @Column({ type: 'timestamp', nullable: true })
  cancelledAt: Date | null;

  /** Null when the application closed and the interview was cancelled with it. */
  @Column({ type: 'uuid', nullable: true })
  cancelledBy: string | null;

  @Column({ type: 'text', nullable: true })
  cancelReason: string | null;

  /** When the first feedback was written: the interview was held. */
  @Column({ type: 'timestamp', nullable: true })
  completedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  completedBy: string | null;

  /** 1 to 5. HR only. */
  @Column({ type: 'int', nullable: true })
  rating: number | null;

  /** HR only. */
  @Column({ type: 'text', nullable: true })
  feedback: string | null;

  /** The latest feedback edit. */
  @Column({ type: 'timestamp', nullable: true })
  feedbackAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  feedbackBy: string | null;

  /** When it was put on hold; kept after a final result so the history shows both. */
  @Column({ type: 'timestamp', nullable: true })
  heldAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  heldBy: string | null;

  @Column({ type: 'text', nullable: true })
  heldNote: string | null;

  /** Pass or fail. */
  @Column({ type: 'timestamp', nullable: true })
  resultAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  resultBy: string | null;

  /** Shown to the candidate. */
  @Column({ type: 'text', nullable: true })
  resultNote: string | null;

  /** Corrections of the result, oldest first; the first pass or fail stays in the result columns. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  resultChanges: InterviewResultChangeEntry[];
}
