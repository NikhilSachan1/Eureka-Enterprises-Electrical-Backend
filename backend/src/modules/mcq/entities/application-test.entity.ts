import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { ApplicationTestStatus, McqAutoSubmitReason, McqLevel } from '../constants/mcq.constants';
import { TestAnswers, TestQuestionSnapshot, TestResultChangeEntry } from '../mcq.types';

/**
 * The MCQ test sent to one application. Holds the settings HR chose and its own copy of the
 * questions picked for this candidate, so later bank edits do not change it.
 */
@Entity('application_tests')
@Index('IDX_APPLICATION_TEST_APPLICATION', ['applicationId'])
@Index('IDX_APPLICATION_TEST_CANDIDATE', ['candidateId'])
@Index('UQ_APPLICATION_TEST_OPEN', ['applicationId'], {
  unique: true,
  where: `"deletedAt" IS NULL AND status IN ('SENT', 'IN_PROGRESS', 'SUBMITTED')`,
})
export class ApplicationTestEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  applicationId: string;

  @Column({ type: 'uuid' })
  candidateId: string;

  @Column({ type: 'int' })
  questionCount: number;

  @Column({ type: 'int' })
  marksPerQuestion: number;

  @Column({ type: 'int' })
  totalMarks: number;

  @Column({ type: 'int' })
  passMarks: number;

  @Column({ type: 'int' })
  durationMinutes: number;

  /** The question levels HR picked; null on tests sent before levels existed. */
  @Column({ type: 'jsonb', nullable: true })
  levels: McqLevel[] | null;

  /** With the correct answers: never sent to the candidate. */
  @Column({ type: 'jsonb' })
  questions: TestQuestionSnapshot[];

  /** Question id → chosen option indexes. Saved as the candidate answers. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  answers: TestAnswers;

  @Column({ type: 'varchar', length: 20, default: ApplicationTestStatus.SENT })
  status: ApplicationTestStatus;

  @Column({ type: 'timestamp' })
  sentAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  startedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  deadlineAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  submittedAt: Date | null;

  /** True when the time ran out and the saved answers were submitted for the candidate. */
  @Column({ type: 'boolean', default: false })
  isAutoSubmitted: boolean;

  /** Set with isAutoSubmitted: the time ran out, or the candidate left the tab too often. */
  @Column({ type: 'varchar', length: 20, nullable: true })
  autoSubmitReason: McqAutoSubmitReason | null;

  /** Times the candidate left the test tab or window while it ran. Shown to HR. */
  @Column({ type: 'int', default: 0 })
  tabSwitchCount: number;

  @Column({ type: 'int', nullable: true })
  correctCount: number | null;

  @Column({ type: 'int', nullable: true })
  score: number | null;

  @Column({ type: 'timestamp', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  decidedBy: string | null;

  /** HR's note on the decision or cancellation. Not shown to the candidate. */
  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'timestamp', nullable: true })
  cancelledAt: Date | null;

  /** Corrections of the pass or fail, oldest first. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  resultChanges: TestResultChangeEntry[];
}
