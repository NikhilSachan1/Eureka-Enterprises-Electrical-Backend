import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, FindOptionsWhere, ILike, In, IsNull, Raw } from 'typeorm';
import { CONFIGURATION_KEYS } from 'src/utils/master-constants/master-constants';
import { ConfigurationService } from '../configurations/configuration.service';
import { ConfigSettingService } from '../config-settings/config-setting.service';
import { JobOpeningRepository } from './job-opening.repository';
import { JobOpeningEntity } from './entities/job-opening.entity';
import { JobApplicationEntity } from '../job-applications/entities/job-application.entity';
import { JOB_APPLICATION_ERRORS } from '../job-applications/constants/job-application.constants';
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
import {
  ConfigOption,
  JobOpeningConfigOptions,
  JobOpeningRanges,
  JobOpeningSummary,
  PublicJobOpening,
} from './job-opening.types';

@Injectable()
export class JobOpeningService {
  constructor(
    private readonly repository: JobOpeningRepository,
    private readonly dataSource: DataSource,
    private readonly configurationService: ConfigurationService,
    private readonly configSettingService: ConfigSettingService,
  ) {}

  async create(dto: CreateJobOpeningDto, createdBy: string) {
    this.validateRanges(dto);
    await this.validateConfigValues(dto);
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

    const options = await this.loadConfigOptions();
    const [records, totalRecords] = await this.repository.findAndCount({
      where: this.withSearch(base, search, options),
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
    await this.validateConfigValues(dto);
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
    const applications = await this.dataSource
      .getRepository(JobApplicationEntity)
      .count({ where: { jobOpeningId: id, deletedAt: IsNull() } });
    if (applications > 0) {
      throw new ConflictException(JOB_APPLICATION_ERRORS.JOB_HAS_APPLICATIONS);
    }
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

    const options = await this.loadConfigOptions();
    const [jobs, totalRecords] = await this.repository.findAndCount({
      select: [...PUBLIC_JOB_OPENING_FIELDS],
      where: this.withSearch(base, search, options),
      order: { publishedAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { records: jobs.map((job) => this.toPublic(job, options)), totalRecords };
  }

  async findPublicById(id: string): Promise<PublicJobOpening> {
    const job = await this.repository.findOne({
      select: [...PUBLIC_JOB_OPENING_FIELDS],
      where: { id, ...this.publicWhere() },
    });
    if (!job) throw new NotFoundException(JOB_OPENING_ERRORS.NOT_FOUND);
    return this.toPublic(job, await this.loadConfigOptions());
  }

  // ==================== For applications ====================

  /** Open and before its deadline, the same rule as the careers page. */
  async isAcceptingApplications(id: string): Promise<boolean> {
    const count = await this.dataSource
      .getRepository(JobOpeningEntity)
      .count({ where: { id, ...this.publicWhere() } });
    return count > 0;
  }

  /** Jobs that applications point to, including closed and deleted ones. */
  async findSummaries(ids: string[]): Promise<Map<string, JobOpeningSummary>> {
    if (!ids.length) return new Map();
    const [jobs, open, options] = await Promise.all([
      this.dataSource.getRepository(JobOpeningEntity).find({
        select: ['id', 'title', 'designation', 'location', 'employmentType'],
        where: { id: In(ids) },
        withDeleted: true,
      }),
      this.dataSource.getRepository(JobOpeningEntity).find({
        select: ['id'],
        where: { id: In(ids), ...this.publicWhere() },
      }),
      this.loadConfigOptions(),
    ]);
    const openIds = new Set(open.map((job) => job.id));
    return new Map(
      jobs.map((job) => [
        job.id,
        {
          id: job.id,
          title: job.title,
          designation: job.designation,
          designationLabel: this.findLabel(options.designations, job.designation),
          location: job.location,
          employmentType: job.employmentType,
          isAcceptingApplications: openIds.has(job.id),
        },
      ]),
    );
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

  /** Title or location contains the term, or the designation's label does. */
  private withSearch(
    base: FindOptionsWhere<JobOpeningEntity>,
    search: string | undefined,
    { designations }: JobOpeningConfigOptions,
  ): FindOptionsWhere<JobOpeningEntity> | FindOptionsWhere<JobOpeningEntity>[] {
    const term = search?.trim();
    if (!term) return base;
    const like = ILike(`%${term}%`);
    const matchingDesignations = designations
      .filter(({ label }) => label.toLowerCase().includes(term.toLowerCase()))
      .map(({ value }) => value);
    return [
      { ...base, title: like },
      { ...base, location: like },
      ...(matchingDesignations.length ? [{ ...base, designation: In(matchingDesignations) }] : []),
    ];
  }

  private toPublic(job: JobOpeningEntity, options: JobOpeningConfigOptions): PublicJobOpening {
    const salary = job.showSalary ? {} : { salaryMin: null, salaryMax: null };
    return {
      ...job,
      ...salary,
      designationLabel: this.findLabel(options.designations, job.designation),
      qualificationLabels: (job.qualifications ?? [])
        .map((degree) => this.findLabel(options.degrees, degree))
        .filter((label): label is string => !!label),
    };
  }

  private findLabel(options: ConfigOption[], value: string | null): string | null {
    if (!value) return null;
    return options.find((option) => option.value === value)?.label ?? null;
  }

  /** Designation code → label, from the configuration list. */
  async getDesignationLabels(): Promise<Map<string, string>> {
    const options = await this.getConfigOptions(CONFIGURATION_KEYS.DESIGNATIONS);
    return new Map(options.map((option) => [option.value, option.label]));
  }

  private async loadConfigOptions(): Promise<JobOpeningConfigOptions> {
    const [designations, degrees] = await Promise.all([
      this.getConfigOptions(CONFIGURATION_KEYS.DESIGNATIONS),
      this.getConfigOptions(CONFIGURATION_KEYS.DEGREES),
    ]);
    return { designations, degrees };
  }

  /** Active options of a configuration list, e.g. degrees. Empty when it is not set up. */
  async getConfigOptions(key: string): Promise<ConfigOption[]> {
    const value = await this.getConfigValue(key);
    return Array.isArray(value) ? (value as ConfigOption[]) : [];
  }

  /** The active value of a configuration, whatever its shape; null when it is not set up. */
  async getConfigValue(key: string): Promise<unknown> {
    const configuration = await this.configurationService.findOne({ where: { key } });
    if (!configuration) return null;
    const setting = await this.configSettingService.findOne({
      where: { configId: configuration.id, isActive: true },
    });
    return setting?.value ?? null;
  }

  /** Designation and every qualification must be values from their configuration lists. */
  private async validateConfigValues(dto: { designation?: string; qualifications?: string[] }) {
    const { designations, degrees } = await this.loadConfigOptions();
    const checks = [
      { field: 'designation', value: dto.designation, options: designations },
      ...(dto.qualifications ?? []).map((value) => ({
        field: 'qualification',
        value,
        options: degrees,
      })),
    ];
    for (const { field, value, options } of checks) {
      if (value && options.length && !options.some((option) => option.value === value)) {
        throw new BadRequestException(
          JOB_OPENING_ERRORS.INVALID_CONFIG_VALUE.replace(/\{field\}/g, field).replace(
            '{value}',
            value,
          ),
        );
      }
    }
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
