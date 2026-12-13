import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';

/**
 * One section of the company policy (Leave, Attendance, Notice period...). The text is rich text
 * (HTML). Each edit raises the version and keeps the old text in company_policy_versions.
 */
@Entity('company_policies')
@Index('IDX_COMPANY_POLICY_ORDER', ['sortOrder'])
export class CompanyPolicyEntity extends BaseEntity {
  @Column({ type: 'varchar', length: 150 })
  title: string;

  @Column({ type: 'text' })
  content: string;

  /** Position in the list, from 1. */
  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  /** Hidden sections are not shown to employees or candidates, nor put in letters. */
  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @Column({ type: 'int', default: 1 })
  version: number;
}
