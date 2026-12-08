import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { UserEntity } from '../users/entities/user.entity';
import { UserStatus } from '../users/constants/user.constants';
import { CANDIDATE_ERRORS, CANDIDATE_PHONE_PREFIXES } from './constants/candidate.constants';

/**
 * People already in the ERP (active employees and system users) cannot use the careers portal.
 * A released employee (ARCHIVED, exit done) can sign up and apply again.
 */
@Injectable()
export class CandidateEligibilityService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
  ) {}

  async assertNotCurrentEmployee(email: string, phone: string): Promise<void> {
    if (await this.isCurrentEmployee(email, phone)) {
      throw new ForbiddenException(CANDIDATE_ERRORS.CURRENT_EMPLOYEE);
    }
  }

  /** Same email (any case) or same mobile number (with or without +91) as a non-archived user. */
  async isCurrentEmployee(email: string, phone: string): Promise<boolean> {
    const phones = CANDIDATE_PHONE_PREFIXES.map((prefix) => `${prefix}${phone}`);
    const count = await this.userRepository
      .createQueryBuilder('user')
      .where('user.deletedAt IS NULL')
      .andWhere('user.status != :archived', { archived: UserStatus.ARCHIVED })
      .andWhere(
        new Brackets((match) => {
          match
            .where('LOWER(user.email) = :email', { email: email.trim().toLowerCase() })
            .orWhere("REPLACE(user.contactNumber, ' ', '') IN (:...phones)", { phones });
        }),
      )
      .getCount();
    return count > 0;
  }
}
