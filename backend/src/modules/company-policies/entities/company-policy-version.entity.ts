import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';

/** The text of a policy at one version; createdBy / createdAt say who wrote it and when. */
@Entity('company_policy_versions')
@Index('IDX_COMPANY_POLICY_VERSION_POLICY', ['policyId'])
export class CompanyPolicyVersionEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  policyId: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'varchar', length: 150 })
  title: string;

  @Column({ type: 'text' })
  content: string;

  /** What changed and why; empty for the first version. */
  @Column({ type: 'text', nullable: true })
  note: string | null;
}
