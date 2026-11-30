import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { UserEntity } from 'src/modules/users/entities/user.entity';

@Entity('user_food_allowance_history')
export class UserFoodAllowanceHistoryEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IDX_FOOD_ALLOWANCE_HISTORY_USER_ID')
  @Column({ type: 'uuid' })
  userId: string;

  /** null = follow the company config amount */
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  amount: number | null;

  @Column({ type: 'date' })
  effectiveFrom: Date;

  @Column({ type: 'date', nullable: true })
  effectiveTo: Date | null;

  @Column({ type: 'uuid' })
  changedBy: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  changedAt: Date;

  @Column({ type: 'text', nullable: true })
  remarks: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: UserEntity;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'changedBy' })
  changedByUser: UserEntity;
}
