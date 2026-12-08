import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, FindOptionsWhere, ILike, IsNull, Raw } from 'typeorm';
import { JobOpeningRepository } from './job-opening.repository';
import { JobOpeningEntity } from './entities/job-opening.entity';
import {
  CreateJobOpeningDto,
  GetJobOpeningDto,
  GetPublicJobOpeningDto,
  UpdateJobOpeningDto,
} from './dto';
import {
  JobOpeningSortFields,
  JobOpeningStatus,
  JOB_OPENING_ERRORS,
  JOB_OPENING_RESPONSES,
  PUBLIC_JOB_OPENING_FIELDS,
} from './constants/job-opening.constants';
import { JobOpeningRanges, PublicJobOpening } from './job-opening.types';

@Injectable()
export class JobOpeningService {
  constructor(
    private readonly repository: JobOpeningRepository,
    private readonly dataSource: DataSource,
  ) {}

  async create(dto: CreateJobOpeningDto, createdBy: string) {
    this.validateRanges(dto);
    const created = await this.repository.create({
      ...dto,
      skills: this.cleanSkills(dto.skills),
      status: JobOpeningStatus.DRAFT,
      createdBy,
    });
    return { message: JOB_OPENING_RESPONSES.CREATED, id: created.id };
  }

  async findAll(query: GetJobOpeningDto) {
    const { search, status, employmentType, page = 1, pageSize = 10 } = query;
    const base: FindOptionsWhere<JobOpeningEntity> = {};
    if (status) base.status = status;
    if (employmentType) base.employmentType = employmentType;

    const [records, totalRecords] = await this.repository.findAndCount({
      where: this.withSearch(base, search),
      order: {
        [query.sortField || JobOpeningSortFields.CREATED_AT]: query.sortOrder || 'DESC',
      },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { records, totalRecords };
  }

  async findById(id: string): Promise<JobOpeningEntity> {
    const job = await this.repository.findOne({ where: { id } });
    if (!job) throw new NotFoundException(JOB_OPENING_ERRORS.NOT_FOUND);
    return job;
  }

  async update(id: string, dto: UpdateJobOpeningDto, updatedBy: string) {
    const job = await this.findById(id);
    this.validateRanges({ ...job, ...dto });
    if (job.status === JobOpeningStatus.OPEN && dto.applicationDeadline) {
      this.assertDeadlineNotPassed(dto.applicationDeadline);
    }

    await this.repository.update(
      { id },
      {
        ...dto,
        ...(dto.skills ? { skills: this.cleanSkills(dto.skills) } : {}),
        updatedBy,
      },
    );
    return { message: JOB_OPENING_RESPONSES.UPDATED };
  }

  async updateStatus(id: string, status: JobOpeningStatus, updatedBy: string) {
    const job = await this.findById(id);
    if (job.status === status) {
      throw new BadRequestException(JOB_OPENING_ERRORS.SAME_STATUS.replace('{status}', status));
    }
    if (job.status === JobOpeningStatus.CLOSED && status === JobOpeningStatus.DRAFT) {
      throw new BadRequestException(JOB_OPENING_ERRORS.REOPEN_DRAFT);
    }

    const changes: Partial<JobOpeningEntity> = { status, updatedBy };
    if (status === JobOpeningStatus.OPEN) {
      if (job.applicationDeadline) this.assertDeadlineNotPassed(job.applicationDeadline);
      changes.publishedAt = job.publishedAt ?? new Date();
      changes.closedAt = null;
    }
    if (status === JobOpeningStatus.CLOSED) {
      changes.closedAt = new Date();
    }

    await this.repository.update({ id }, changes);
    return { message: JOB_OPENING_RESPONSES.STATUS_UPDATED };
  }

  async remove(id: string, deletedBy: string) {
    await this.findById(id);
    // Phase 3 adds a guard here: a job with applications must be closed, not deleted.
    await this.dataSource.transaction(async (em) => {
      await this.repository.update({ id }, { deletedBy }, em);
      await this.repository.softDelete({ id }, em);
    });
    return { message: JOB_OPENING_RESPONSES.DELETED };
  }

  // ==================== Public (careers page) ====================

  async findPublic(query: GetPublicJobOpeningDto) {
    const { search, employmentType, page = 1, pageSize = 10 } = query;
    const base: FindOptionsWhere<JobOpeningEntity> = {
      ...this.publicWhere(),
      ...(employmentType ? { employmentType } : {}),
    };

    const [jobs, totalRecords] = await this.repository.findAndCount({
      select: [...PUBLIC_JOB_OPENING_FIELDS],
      where: this.withSearch(base, search),
      order: { publishedAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { records: jobs.map((job) => this.toPublic(job)), totalRecords };
  }

  async findPublicById(id: string): Promise<PublicJobOpening> {
    const job = await this.repository.findOne({
      select: [...PUBLIC_JOB_OPENING_FIELDS],
      where: { id, ...this.publicWhere() },
    });
    if (!job) throw new NotFoundException(JOB_OPENING_ERRORS.NOT_FOUND);
    return this.toPublic(job);
  }

  // ==================== Helpers ====================

  /** OPEN, not deleted, and the deadline (inclusive) is today or later. */
  private publicWhere(): FindOptionsWhere<JobOpeningEntity> {
    return {
      status: JobOpeningStatus.OPEN,
      deletedAt: IsNull(),
      applicationDeadline: Raw((col) => `(${col} IS NULL OR ${col} >= CURRENT_DATE)`),
    };
  }

  private withSearch(
    base: FindOptionsWhere<JobOpeningEntity>,
    search?: string,
  ): FindOptionsWhere<JobOpeningEntity> | FindOptionsWhere<JobOpeningEntity>[] {
    const term = search?.trim();
    if (!term) return base;
    const like = ILike(`%${term}%`);
    return [
      { ...base, title: like },
      { ...base, department: like },
      { ...base, location: like },
    ];
  }

  private toPublic(job: JobOpeningEntity): PublicJobOpening {
    return job.showSalary ? job : { ...job, salaryMin: null, salaryMax: null };
  }

  private validateRanges(dto: JobOpeningRanges) {
    const { experienceMinYears, experienceMaxYears, salaryMin, salaryMax } = dto;
    if (
      experienceMaxYears != null &&
      Number(experienceMaxYears) < Number(experienceMinYears ?? 0)
    ) {
      throw new BadRequestException(JOB_OPENING_ERRORS.EXPERIENCE_RANGE);
    }
    if (salaryMin != null && salaryMax != null && Number(salaryMax) < Number(salaryMin)) {
      throw new BadRequestException(JOB_OPENING_ERRORS.SALARY_RANGE);
    }
  }

  private assertDeadlineNotPassed(deadline: string) {
    const today = new Date().toISOString().slice(0, 10);
    if (String(deadline).slice(0, 10) < today) {
      throw new BadRequestException(JOB_OPENING_ERRORS.DEADLINE_PASSED);
    }
  }

  private cleanSkills(skills?: string[]): string[] {
    return [...new Set((skills ?? []).map((s) => s.trim()).filter(Boolean))];
  }
}
