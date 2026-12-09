import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { JobApplicationEntity } from './entities/job-application.entity';

@Injectable()
export class JobApplicationRepository {
  constructor(
    @InjectRepository(JobApplicationEntity)
    private readonly repository: Repository<JobApplicationEntity>,
  ) {}

  async findForCandidate(candidateId: string): Promise<JobApplicationEntity[]> {
    return await this.repository.find({
      where: { candidateId, deletedAt: IsNull() },
      order: { appliedAt: 'DESC' },
    });
  }

  async findOwn(candidateId: string, id: string): Promise<JobApplicationEntity | null> {
    return await this.repository.findOne({ where: { id, candidateId, deletedAt: IsNull() } });
  }

  async findForJob(
    candidateId: string,
    jobOpeningId: string,
  ): Promise<JobApplicationEntity | null> {
    return await this.repository.findOne({
      where: { candidateId, jobOpeningId, deletedAt: IsNull() },
    });
  }

  /** Saves; a duplicate (candidate, job) pair is left for the caller to report. */
  async save(application: JobApplicationEntity): Promise<JobApplicationEntity> {
    return await this.repository.save(application);
  }

  create(data: Partial<JobApplicationEntity>): JobApplicationEntity {
    return this.repository.create(data);
  }

  async update(id: string, data: Partial<JobApplicationEntity>): Promise<void> {
    try {
      await this.repository.update({ id }, data);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }
}
