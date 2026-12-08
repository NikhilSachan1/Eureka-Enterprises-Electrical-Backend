import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOneOptions, IsNull, Repository } from 'typeorm';
import { CandidateEntity } from './entities/candidate.entity';

@Injectable()
export class CandidateRepository {
  constructor(
    @InjectRepository(CandidateEntity)
    private readonly repository: Repository<CandidateEntity>,
  ) {}

  async create(data: Partial<CandidateEntity>): Promise<CandidateEntity> {
    try {
      return await this.repository.save(this.repository.create(data));
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async save(candidate: CandidateEntity): Promise<CandidateEntity> {
    try {
      return await this.repository.save(candidate);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async findOne(options: FindOneOptions<CandidateEntity>): Promise<CandidateEntity | null> {
    return await this.repository.findOne(options);
  }

  async findByEmail(email: string): Promise<CandidateEntity | null> {
    return await this.repository.findOne({
      where: { email: email.trim().toLowerCase(), deletedAt: IsNull() },
    });
  }

  async findById(id: string): Promise<CandidateEntity | null> {
    return await this.repository.findOne({ where: { id, deletedAt: IsNull() } });
  }
}
