import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { CandidateDocumentType } from '../constants/candidate-profile.constants';

/** A file a candidate uploaded: resume, salary slip or bank statement. */
@Entity('candidate_documents')
@Index('IDX_CANDIDATE_DOCUMENT_CANDIDATE', ['candidateId'])
export class CandidateDocumentEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  candidateId: string;

  @Column({ type: 'varchar', length: 30 })
  type: CandidateDocumentType;

  /** S3 key; never sent to the browser, which gets a short-lived signed URL instead. */
  @Column({ type: 'varchar', length: 500 })
  fileKey: string;

  @Column({ type: 'varchar', length: 255 })
  fileName: string;

  @Column({ type: 'varchar', length: 150 })
  mimeType: string;

  @Column({ type: 'int' })
  sizeBytes: number;
}
