import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { CandidateEducation, CandidateExperience } from '../candidate-profile.types';

/** Everything a candidate fills in once and reuses for every application. One row per candidate. */
@Entity('candidate_profiles')
@Index('UQ_CANDIDATE_PROFILE_CANDIDATE', ['candidateId'], { unique: true })
export class CandidateProfileEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  candidateId: string;

  // Personal details, the same fields an employee has. Gender and blood group are
  // values from the employee configuration lists; state and city from geography.
  @Column({ type: 'varchar', length: 100, nullable: true })
  fatherName: string | null;

  @Column({ type: 'date', nullable: true })
  dateOfBirth: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  gender: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  bloodGroup: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  emergencyContactNumber: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  houseNumber: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  streetName: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  landmark: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  city: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  state: string | null;

  @Column({ type: 'varchar', length: 6, nullable: true })
  pincode: string | null;

  // Education and experience. Null until the candidate answers.
  @Column({ type: 'boolean', nullable: true })
  isFresher: boolean | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  education: CandidateEducation[];

  @Column({ type: 'jsonb', default: () => "'[]'" })
  experience: CandidateExperience[];

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  skills: string[];

  /** Whole years over all jobs; null for a fresher. */
  @Column({ type: 'int', nullable: true })
  totalExperienceYears: number | null;

  // Salary and notice. Annual CTC in rupees.
  @Column({ type: 'numeric', precision: 12, scale: 2, nullable: true })
  currentCtc: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, nullable: true })
  expectedCtc: string | null;

  @Column({ type: 'int', nullable: true })
  noticePeriodDays: number | null;

  @Column({ type: 'boolean', default: false })
  isServingNotice: boolean;

  @Column({ type: 'date', nullable: true })
  lastWorkingDay: string | null;

  // Identity and bank, the same numbers an employee gives. Their files are documents.
  @Column({ type: 'varchar', length: 12, nullable: true })
  aadharNumber: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  panNumber: string | null;

  @Column({ type: 'varchar', length: 8, nullable: true })
  passportNumber: string | null;

  @Column({ type: 'varchar', length: 16, nullable: true })
  drivingLicenseNumber: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  esicNumber: string | null;

  @Column({ type: 'varchar', length: 12, nullable: true })
  uanNumber: string | null;

  /** A value from the bank names list. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  bankName: string | null;

  @Column({ type: 'varchar', length: 18, nullable: true })
  accountNumber: string | null;

  @Column({ type: 'varchar', length: 11, nullable: true })
  ifscCode: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  accountHolderName: string | null;
}
