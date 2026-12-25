import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { MCQ_DEFAULT_LEVEL, McqLevel } from '../constants/mcq.constants';

/**
 * One multiple-choice question in the bank. Tests copy the question when they are sent, so
 * editing or deleting it later does not change a test already sent.
 */
@Entity('mcq_questions')
@Index('IDX_MCQ_QUESTION_ACTIVE', ['isActive'])
@Index('IDX_MCQ_QUESTION_LEVEL', ['level'])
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

  /** Basic, intermediate or advanced; a test draws only from the levels HR picks. */
  @Column({ type: 'varchar', length: 20, default: MCQ_DEFAULT_LEVEL })
  level: McqLevel;

  /** Lower-case, single-spaced question text: finds duplicates on import. */
  @Column({ type: 'text' })
  normalizedQuestion: string;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
