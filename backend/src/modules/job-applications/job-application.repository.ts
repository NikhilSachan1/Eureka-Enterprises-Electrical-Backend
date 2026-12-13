import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, IsNull, Repository, In } from 'typeorm';
import { JobApplicationEntity } from './entities/job-application.entity';
import { JobApplicationEventEntity } from './entities/job-application-event.entity';
import { JobApplicationSkipEntity } from './entities/job-application-skip.entity';
import { JobApplicationStatus } from './constants/job-application.constants';
import { GetJobApplicationsDto } from './dto/get-job-applications.dto';
import {
  HrApplicationJobOption,
  HrApplicationList,
  HrApplicationListItem,
} from './job-application.types';

/** A row of the HR list query, before it is shaped. */
interface HrApplicationRow {
  id: string;
  status: HrApplicationListItem['status'];
  appliedAt: Date;
  statusChangedAt: Date;
  candidateId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  jobId: string;
  jobTitle: string;
  isFresher: boolean | null;
  totalExperienceYears: string | null;
  expectedCtc: string | null;
  noticePeriodDays: string | null;
  city: string | null;
  state: string | null;
  testStatus: string | null;
  previousStatus: JobApplicationStatus | null;
  interviewStatus: string | null;
  interviewRound: number | null;
  interviewScheduledAt: Date | null;
}

const toNumber = (value: string | null): number | null => (value === null ? null : Number(value));

const groupByApplication = <T extends { applicationId: string }>(rows: T[]): Map<string, T[]> => {
  const grouped = new Map<string, T[]>();
  rows.forEach((row) => {
    grouped.set(row.applicationId, [...(grouped.get(row.applicationId) ?? []), row]);
  });
  return grouped;
};

@Injectable()
export class JobApplicationRepository {
  constructor(
    @InjectRepository(JobApplicationEntity)
    private readonly repository: Repository<JobApplicationEntity>,
    @InjectRepository(JobApplicationEventEntity)
    private readonly events: Repository<JobApplicationEventEntity>,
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

  async findById(id: string): Promise<JobApplicationEntity | null> {
    return await this.repository.findOne({ where: { id, deletedAt: IsNull() } });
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
  async save(application: JobApplicationEntity, em?: EntityManager): Promise<JobApplicationEntity> {
    return await (em ? em.getRepository(JobApplicationEntity) : this.repository).save(application);
  }

  create(data: Partial<JobApplicationEntity>): JobApplicationEntity {
    return this.repository.create(data);
  }

  async update(id: string, data: Partial<JobApplicationEntity>, em?: EntityManager): Promise<void> {
    try {
      await (em ? em.getRepository(JobApplicationEntity) : this.repository).update({ id }, data);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async addEvent(data: Partial<JobApplicationEventEntity>, em?: EntityManager): Promise<void> {
    const repo = em ? em.getRepository(JobApplicationEventEntity) : this.events;
    await repo.save(repo.create(data));
  }

  async findEvents(applicationId: string): Promise<JobApplicationEventEntity[]> {
    return await this.events.find({
      where: { applicationId, deletedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
  }

  /** Every status change, oldest first, grouped by application; the candidate sees them. */
  async findEventsFor(applicationIds: string[]): Promise<Map<string, JobApplicationEventEntity[]>> {
    if (!applicationIds.length) return new Map();
    const events = await this.events.find({
      where: { applicationId: In(applicationIds), deletedAt: IsNull() },
      order: { createdAt: 'ASC' },
    });
    return groupByApplication(events);
  }

  /** HR's skips of the MCQ test or the interviews, oldest first, grouped by application. */
  async findSkipsFor(applicationIds: string[]): Promise<Map<string, JobApplicationSkipEntity[]>> {
    if (!applicationIds.length) return new Map();
    const skips = await this.events.manager.getRepository(JobApplicationSkipEntity).find({
      where: { applicationId: In(applicationIds), deletedAt: IsNull() },
      order: { createdAt: 'ASC' },
    });
    return groupByApplication(skips);
  }

  /** Names for history rows: candidates and users by id. */
  async findActorNames(candidateIds: string[], userIds: string[]): Promise<Map<string, string>> {
    const [candidates, users] = await Promise.all([
      candidateIds.length
        ? this.repository.manager.query(
            `SELECT id, "firstName", "lastName" FROM candidates WHERE id = ANY($1)`,
            [candidateIds],
          )
        : [],
      userIds.length
        ? this.repository.manager.query(
            `SELECT id, "firstName", "lastName" FROM users WHERE id = ANY($1)`,
            [userIds],
          )
        : [],
    ]);
    return new Map(
      [...candidates, ...users].map((row: { id: string; firstName: string; lastName: string }) => [
        row.id,
        `${row.firstName} ${row.lastName}`.trim(),
      ]),
    );
  }

  /** HR's table: newest first, filtered by job, status and candidate name, email or mobile. */
  async findForHr(query: GetJobApplicationsDto): Promise<HrApplicationList> {
    const { search, status, jobOpeningId, page = 1, pageSize = 10 } = query;
    const conditions = ['a."deletedAt" IS NULL'];
    const params: unknown[] = [];
    if (status) {
      params.push(status);
      conditions.push(`a.status = $${params.length}`);
    }
    if (jobOpeningId) {
      params.push(jobOpeningId);
      conditions.push(`a."jobOpeningId" = $${params.length}`);
    }
    const term = search?.trim();
    if (term) {
      params.push(`%${term}%`);
      const p = `$${params.length}`;
      conditions.push(
        `((c."firstName" || ' ' || c."lastName") ILIKE ${p} OR c.email ILIKE ${p} OR c.phone ILIKE ${p})`,
      );
    }
    const from = `
      FROM job_applications a
      JOIN candidates c ON c.id = a."candidateId"
      JOIN job_openings j ON j.id = a."jobOpeningId"
      LEFT JOIN LATERAL (
        SELECT iv.status, iv."roundNumber", iv."scheduledAt" FROM application_interviews iv
        WHERE iv."applicationId" = a.id AND iv."deletedAt" IS NULL AND iv.status <> 'CANCELLED'
        ORDER BY iv."createdAt" DESC LIMIT 1
      ) i ON true
      WHERE ${conditions.join(' AND ')}`;

    const [rows, [{ total }]] = await Promise.all([
      this.repository.manager.query(
        `SELECT a.id, a.status, a."appliedAt", a."statusChangedAt",
                c.id AS "candidateId", c."firstName", c."lastName", c.email, c.phone,
                j.id AS "jobId", j.title AS "jobTitle",
                (a."profileSnapshot"->'educationExperience'->>'isFresher')::boolean AS "isFresher",
                a."profileSnapshot"->'educationExperience'->>'totalExperienceYears' AS "totalExperienceYears",
                a."profileSnapshot"->'salaryNotice'->>'expectedCtc' AS "expectedCtc",
                a."profileSnapshot"->'salaryNotice'->>'noticePeriodDays' AS "noticePeriodDays",
                a."profileSnapshot"->'personal'->>'city' AS city,
                a."profileSnapshot"->'personal'->>'state' AS state,
                (SELECT t.status FROM application_tests t
                 WHERE t."applicationId" = a.id AND t."deletedAt" IS NULL AND t.status <> 'CANCELLED'
                 ORDER BY t."sentAt" DESC LIMIT 1) AS "testStatus",
                (SELECT e."fromStatus" FROM job_application_events e
                 WHERE e."applicationId" = a.id AND e."deletedAt" IS NULL AND e."toStatus" = a.status
                 ORDER BY e."createdAt" DESC LIMIT 1) AS "previousStatus",
                i.status AS "interviewStatus",
                i."roundNumber" AS "interviewRound",
                i."scheduledAt" AS "interviewScheduledAt"
         ${from}
         ORDER BY a."appliedAt" DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pageSize, (page - 1) * pageSize],
      ) as Promise<HrApplicationRow[]>,
      this.repository.manager.query(`SELECT COUNT(*)::int AS total ${from}`, params) as Promise<
        { total: number }[]
      >,
    ]);

    return {
      totalRecords: total,
      records: rows.map((row) => ({
        id: row.id,
        status: row.status,
        appliedAt: row.appliedAt,
        statusChangedAt: row.statusChangedAt,
        candidate: {
          id: row.candidateId,
          firstName: row.firstName,
          lastName: row.lastName,
          email: row.email,
          phone: row.phone,
        },
        job: { id: row.jobId, title: row.jobTitle },
        isFresher: row.isFresher,
        totalExperienceYears: toNumber(row.totalExperienceYears),
        expectedCtc: toNumber(row.expectedCtc),
        noticePeriodDays: toNumber(row.noticePeriodDays),
        city: row.city,
        state: row.state,
        testStatus: row.testStatus,
        previousStatus: row.previousStatus,
        interviewStatus: row.interviewStatus,
        interviewRound: row.interviewRound,
        interviewScheduledAt: row.interviewScheduledAt,
      })),
    };
  }

  /** Jobs that have at least one application, most applied first. */
  async findJobOptions(): Promise<HrApplicationJobOption[]> {
    const rows: { id: string; title: string; applications: number }[] =
      await this.repository.manager.query(
        `SELECT j.id, j.title, COUNT(a.id)::int AS applications
         FROM job_applications a
         JOIN job_openings j ON j.id = a."jobOpeningId"
         WHERE a."deletedAt" IS NULL
         GROUP BY j.id, j.title
         ORDER BY applications DESC, j.title ASC`,
      );
    return rows;
  }

  async findCandidates(
    ids: string[],
  ): Promise<{ id: string; firstName: string; lastName: string; email: string; phone: string }[]> {
    if (!ids.length) return [];
    return await this.repository.manager.query(
      `SELECT id, "firstName", "lastName", email, phone FROM candidates WHERE id = ANY($1)`,
      [ids],
    );
  }
}
