import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  FindManyOptions,
  FindOneOptions,
  FindOptionsWhere,
  Repository,
} from 'typeorm';
import { JobOpeningEntity } from './entities/job-opening.entity';

@Injectable()
export class JobOpeningRepository {
  constructor(
    @InjectRepository(JobOpeningEntity)
    private readonly repository: Repository<JobOpeningEntity>,
  ) {}

  private repo(em?: EntityManager) {
    return em ? em.getRepository(JobOpeningEntity) : this.repository;
  }

  async create(data: Partial<JobOpeningEntity>, em?: EntityManager): Promise<JobOpeningEntity> {
    try {
      return await this.repo(em).save(this.repo(em).create(data));
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async findOne(
    options: FindOneOptions<JobOpeningEntity>,
    em?: EntityManager,
  ): Promise<JobOpeningEntity | null> {
    return await this.repo(em).findOne(options);
  }

  async findAndCount(
    options: FindManyOptions<JobOpeningEntity>,
    em?: EntityManager,
  ): Promise<[JobOpeningEntity[], number]> {
    return await this.repo(em).findAndCount(options);
  }

  async update(
    where: FindOptionsWhere<JobOpeningEntity>,
    data: Partial<JobOpeningEntity>,
    em?: EntityManager,
  ) {
    try {
      await this.repo(em).update(where, data);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async softDelete(where: FindOptionsWhere<JobOpeningEntity>, em?: EntityManager) {
    await this.repo(em).softDelete(where);
  }
}
