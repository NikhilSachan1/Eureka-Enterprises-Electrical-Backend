import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { OfferStatus } from '../constants/offer.constants';
import { OfferCounter, OfferEventEntry } from '../offer.types';

const money = { type: 'decimal' as const, precision: 12, scale: 2, default: 0 };

/**
 * One version of a job offer. A revision is a new row; the old one is kept as REVISED so every
 * version stays in the history. Salary is monthly, like the salary structure it becomes on joining.
 */
@Entity('application_offers')
@Index('IDX_APPLICATION_OFFER_APPLICATION', ['applicationId'])
@Index('IDX_APPLICATION_OFFER_CANDIDATE', ['candidateId'])
@Index('UQ_APPLICATION_OFFER_OPEN', ['applicationId'], {
  unique: true,
  where: `"deletedAt" IS NULL AND status IN ('SENT', 'COUNTERED')`,
})
export class ApplicationOfferEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  applicationId: string;

  @Column({ type: 'uuid' })
  candidateId: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'varchar', length: 20, default: OfferStatus.SENT })
  status: OfferStatus;

  @Column({ type: 'varchar', length: 150 })
  designation: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  workLocation: string | null;

  @Column({ type: 'date' })
  joiningDate: string;

  @Column({ type: 'date' })
  validUntil: string;

  @Column({ type: 'boolean', default: true })
  isProbation: boolean;

  @Column({ type: 'int', nullable: true })
  probationMonths: number | null;

  /** Notice period while on probation. */
  @Column({ type: 'int', nullable: true })
  probationNoticeDays: number | null;

  /** Notice period once confirmed (or from day one without probation). */
  @Column({ type: 'int' })
  noticePeriodDays: number;

  /** Anything else for the candidate: benefits, documents to bring, conditions. */
  @Column({ type: 'text', nullable: true })
  terms: string | null;

  // ==================== Monthly salary ====================

  @Column(money)
  basicSalary: number;

  @Column(money)
  hra: number;

  @Column(money)
  conveyanceAllowance: number;

  @Column(money)
  medicalAllowance: number;

  @Column(money)
  specialAllowance: number;

  @Column({ type: 'boolean', default: true })
  pfApplicable: boolean;

  /** Worked out from the payroll rules when the offer is sent. */
  @Column(money)
  grossSalary: number;

  @Column(money)
  employeePf: number;

  @Column(money)
  employeeEsic: number;

  @Column(money)
  totalDeductions: number;

  @Column(money)
  netSalary: number;

  @Column(money)
  employerPf: number;

  @Column(money)
  employerEsic: number;

  @Column(money)
  ctc: number;

  // ==================== Answer ====================

  @Column({ type: 'jsonb', nullable: true })
  counter: OfferCounter | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  events: OfferEventEntry[];

  /** The offer letter PDF of this version; built when first opened, stamped again on acceptance. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  letterKey: string | null;
}
