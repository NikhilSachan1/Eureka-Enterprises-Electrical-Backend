import { Entity, Column, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BaseEntity } from 'src/utils/base-entity/base-entity';
import { UserEntity } from 'src/modules/users/entities/user.entity';
import { CompanyBankAccountEntity } from 'src/modules/company-bank-accounts/entities/company-bank-account.entity';
import { SalaryStructureEntity } from '../../salary-structures/entities/salary-structure.entity';
import { PayrollStatus } from '../constants/payroll.constants';
import { PayrollCalculationSnapshot } from '../types/payroll-snapshot.types';

/**
 * One employee's salary for one month. Never recalculated in place: the amounts, the attendance
 * they were paid on, the salary structure(s) and the rules version used are all stored, so the
 * payslip can always be explained. To change it, cancel and generate again.
 */
@Entity('payroll')
// Partial unique: DB migration 1817000000000 — only non-CANCELLED rows must be unique per user/month/year
@Index('IDX_PAYROLL_USER_MONTH_YEAR_ACTIVE', ['userId', 'month', 'year'], {
  unique: true,
  where: `"status" <> 'CANCELLED'`,
})
export class PayrollEntity extends BaseEntity {
  @Column({ type: 'uuid' })
  userId: string;

  /** Structure in force at the end of the month (all structures used are in `calculation`). */
  @Column({ type: 'uuid' })
  salaryStructureId: string;

  @Index('IDX_PAYROLL_MONTH_YEAR')
  @Column({ type: 'int' })
  month: number;

  @Column({ type: 'int' })
  year: number;

  // ==================== Attendance (pay basis: calendar days) ====================
  /** Days in the month — the divisor for every component. */
  @Column({ type: 'int', default: 0 })
  totalDays: number;

  @Column({ type: 'int', default: 0 })
  presentDays: number;

  @Column({ type: 'decimal', precision: 4, scale: 1, default: 0 })
  halfDays: number;

  @Column({ type: 'int', default: 0 })
  paidLeaveDays: number;

  @Column({ type: 'int', default: 0 })
  holidays: number;

  @Column({ type: 'int', default: 0 })
  absentDays: number;

  @Column({ type: 'int', default: 0 })
  unpaidLeaveDays: number;

  @Column({ type: 'int', default: 0 })
  holidaysWorked: number;

  /** present + half day × 0.5 + paid leave + holidays */
  @Column({ type: 'decimal', precision: 5, scale: 2, default: 0 })
  payDays: number;

  /** absent + unpaid leave + half day × 0.5 */
  @Column({ type: 'decimal', precision: 5, scale: 2, default: 0 })
  lopDays: number;

  /** Salary not earned for the LOP days (already left out of the earnings; shown only). */
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  lopAmount: number;

  @Column({ type: 'jsonb', nullable: true })
  leaveDetails: { leaveCategory: string; leaveType: string; count: number }[];

  // ==================== Earnings (monthly component × pay days ÷ days in month) ==========
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  basicProrated: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  hraProrated: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  conveyanceAllowanceProrated: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  medicalAllowanceProrated: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  specialAllowanceProrated: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  holidayBonus: number;

  // ==================== Statutory (from the rules version) ====================
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  pfWage: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  employeePf: number;

  /** Employer PF, EPS + EPF (split in `calculation`). */
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  employerPf: number;

  /** Earned basic ESIC was worked out on (0 when not covered). Before 1870000000027 it was gross. */
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  esicWage: number;

  /** Employee ESIC */
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  esic: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  employerEsic: number;

  // ==================== Totals ====================
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  grossEarnings: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  totalDeductions: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  netPayable: number;

  // ==================== What it was worked out from ====================
  /** config_settings row of the payroll_rules version used */
  @Column({ type: 'uuid', nullable: true })
  rulesVersionId: string | null;

  @Column({ type: 'jsonb', nullable: true })
  calculation: PayrollCalculationSnapshot | null;

  // ==================== Status & Workflow ====================
  @Column({ type: 'varchar', nullable: false, default: PayrollStatus.DRAFT })
  status: string;

  @Column({ type: 'timestamp', nullable: true })
  generatedAt: Date;

  @Column({ type: 'uuid', nullable: true })
  approvedBy: string;

  @Column({ type: 'timestamp', nullable: true })
  approvedAt: Date;

  @Column({ type: 'uuid', nullable: true })
  paidBy: string | null;

  @Column({ type: 'timestamp', nullable: true })
  paidAt: Date;

  /** Company bank account the salary was paid from. */
  @Column({ type: 'uuid', nullable: true })
  paidFromAccountId: string | null;

  /** Date the salary was paid on (YYYY-MM-DD); paidAt is when it was recorded. */
  @Column({ type: 'date', nullable: true })
  paidOn: string | null;

  @Column({ type: 'uuid', nullable: true })
  cancelledBy: string | null;

  @Column({ type: 'timestamp', nullable: true })
  cancelledAt: Date | null;

  @Column({ type: 'text', nullable: true })
  remarks: string;

  /**
   * Fields that were manually overridden after generation.
   * Shape: { [fieldName]: { original: number; value: number; editedBy: string; editedAt: string } }
   */
  @Column({ type: 'jsonb', nullable: true })
  manualOverrides: Record<
    string,
    { original: number; value: number; editedBy: string; editedAt: string }
  > | null;

  // ==================== Relations ====================
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: UserEntity;

  @ManyToOne(() => SalaryStructureEntity)
  @JoinColumn({ name: 'salaryStructureId' })
  salaryStructure: SalaryStructureEntity;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'approvedBy' })
  approver: UserEntity;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'createdBy' })
  generator: UserEntity;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'paidBy' })
  payer: UserEntity;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'cancelledBy' })
  canceller: UserEntity;

  @ManyToOne(() => CompanyBankAccountEntity, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'paidFromAccountId' })
  paidFromAccount: CompanyBankAccountEntity | null;
}
