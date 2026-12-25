import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';

/**
 * One multiple-choice question in the bank. Tests copy the question when they are sent, so
 * editing or deleting it later does not change a test already sent.
 */
@Entity('mcq_questions')
@Index('IDX_MCQ_QUESTION_ACTIVE', ['isActive'])
export class McqQuestionEntity extends BaseEntity {
  @Column({ type: 'text' })
  question: string;

  /** 2 to 4 options, in the order they are shown. */
  @Column({ type: 'jsonb' })
  options: string[];

  /** Indexes into options, sorted; one or more. */
  @Column({ type: 'jsonb' })
  correctIndexes: number[];

  /** Optional: why the correct option is correct. Shown with the answers once a test is submitted. */
  @Column({ type: 'text', nullable: true })
  explanation: string | null;

  /** Lower-case, single-spaced question text: finds duplicates on import. */
  @Column({ type: 'text' })
  normalizedQuestion: string;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
