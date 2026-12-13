import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { CompanyPolicyEntity } from './entities/company-policy.entity';
import { CompanyPolicyVersionEntity } from './entities/company-policy-version.entity';
import {
  ChangeCompanyPolicyStatusDto,
  CreateCompanyPolicyDto,
  ReorderCompanyPoliciesDto,
  UpdateCompanyPolicyDto,
} from './dto';
import {
  COMPANY_POLICY_ERRORS,
  COMPANY_POLICY_RESPONSES,
  COMPANY_POLICY_SYSTEM_NAME,
  POSTGRES_UNIQUE_VIOLATION,
} from './constants/company-policy.constants';
import { cleanPolicyHtml, isBlankHtml } from './company-policy-html.util';
import {
  CompanyPolicyManageView,
  CompanyPolicySection,
  CompanyPolicyVersionView,
  CompanyPolicyView,
} from './company-policy.types';

/**
 * Company policy sections. HR adds, edits, orders and hides them; employees and candidates read
 * the active ones, and letters print them as an annexure. Every edit keeps the old text.
 */
@Injectable()
export class CompanyPolicyService {
  constructor(
    @InjectRepository(CompanyPolicyEntity)
    private readonly repository: Repository<CompanyPolicyEntity>,
    @InjectRepository(CompanyPolicyVersionEntity)
    private readonly versionRepository: Repository<CompanyPolicyVersionEntity>,
    private readonly dataSource: DataSource,
  ) {}

  /** Active policies, in order, for employees and candidates. */
  async listActive(): Promise<CompanyPolicyView[]> {
    const policies = await this.repository.find({
      where: { isActive: true },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const names = await this.findUserNames(policies.map((p) => p.updatedBy ?? p.createdBy));
    return policies.map((policy) => this.toView(policy, names));
  }

  /** The active sections a letter prints. */
  async sectionsForLetter(): Promise<CompanyPolicySection[]> {
    const policies = await this.repository.find({
      select: ['title', 'content'],
      where: { isActive: true },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    return policies.map(({ title, content }) => ({ title, content }));
  }

  /** Every policy, hidden ones too, for HR. */
  async listAll(): Promise<CompanyPolicyManageView[]> {
    const policies = await this.repository.find({
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const names = await this.findUserNames(
      policies.flatMap((p) => [p.createdBy, p.updatedBy ?? p.createdBy]),
    );
    return policies.map((policy) => this.toManageView(policy, names));
  }

  async findOne(id: string): Promise<CompanyPolicyManageView> {
    const policy = await this.findPolicy(id);
    const names = await this.findUserNames([policy.createdBy, policy.updatedBy]);
    return this.toManageView(policy, names);
  }

  async versions(id: string): Promise<CompanyPolicyVersionView[]> {
    await this.findPolicy(id);
    const rows = await this.versionRepository.find({
      where: { policyId: id },
      order: { version: 'DESC' },
    });
    const names = await this.findUserNames(rows.map((row) => row.createdBy));
    return rows.map((row) => ({
      id: row.id,
      version: row.version,
      title: row.title,
      content: row.content,
      note: row.note,
      at: row.createdAt,
      byName: this.nameOf(row.createdBy, names),
    }));
  }

  async create(dto: CreateCompanyPolicyDto, userId: string) {
    const title = dto.title.trim();
    const content = this.cleanContent(dto.content);
    await this.assertTitleFree(title);
    try {
      const id = await this.dataSource.transaction(async (em) => {
        const last = await em
          .getRepository(CompanyPolicyEntity)
          .createQueryBuilder('p')
          .select('COALESCE(MAX(p.sortOrder), 0)', 'max')
          .getRawOne<{ max: number }>();
        const saved = await em.getRepository(CompanyPolicyEntity).save(
          em.getRepository(CompanyPolicyEntity).create({
            title,
            content,
            sortOrder: Number(last?.max ?? 0) + 1,
            isActive: dto.isActive ?? true,
            version: 1,
            createdBy: userId,
            updatedBy: userId,
          }),
        );
        await this.saveVersion(em, saved, null, userId);
        return saved.id;
      });
      return { message: COMPANY_POLICY_RESPONSES.CREATED, id };
    } catch (error) {
      this.rethrowDuplicate(error);
    }
  }

  /** A change of title or text is a new version; the old text stays in the history. */
  async update(id: string, dto: UpdateCompanyPolicyDto, userId: string) {
    const policy = await this.findPolicy(id);
    const title = dto.title.trim();
    const content = this.cleanContent(dto.content);
    if (title === policy.title && content === policy.content) {
      return { message: COMPANY_POLICY_RESPONSES.UNCHANGED };
    }
    if (title.toLowerCase() !== policy.title.toLowerCase()) await this.assertTitleFree(title, id);
    try {
      await this.dataSource.transaction(async (em) => {
        const next = { ...policy, title, content, version: policy.version + 1 };
        await em
          .getRepository(CompanyPolicyEntity)
          .update({ id }, { title, content, version: next.version, updatedBy: userId });
        await this.saveVersion(em, next, dto.note?.trim() || null, userId);
      });
    } catch (error) {
      this.rethrowDuplicate(error);
    }
    return { message: COMPANY_POLICY_RESPONSES.UPDATED };
  }

  async changeStatus(id: string, dto: ChangeCompanyPolicyStatusDto, userId: string) {
    await this.findPolicy(id);
    await this.repository.update({ id }, { isActive: dto.isActive, updatedBy: userId });
    return {
      message: dto.isActive
        ? COMPANY_POLICY_RESPONSES.ACTIVATED
        : COMPANY_POLICY_RESPONSES.DEACTIVATED,
    };
  }

  /** The ids must be every policy, once each. */
  async reorder(dto: ReorderCompanyPoliciesDto, userId: string) {
    const all = await this.repository.find({ select: ['id'] });
    const known = new Set(all.map((p) => p.id));
    const given = new Set(dto.ids);
    if (given.size !== dto.ids.length || given.size !== known.size) {
      throw new BadRequestException(COMPANY_POLICY_ERRORS.REORDER_MISMATCH);
    }
    if (dto.ids.some((id) => !known.has(id))) {
      throw new BadRequestException(COMPANY_POLICY_ERRORS.REORDER_MISMATCH);
    }
    await this.dataSource.transaction(async (em) => {
      for (const [index, id] of dto.ids.entries()) {
        await em
          .getRepository(CompanyPolicyEntity)
          .update({ id }, { sortOrder: index + 1, updatedBy: userId });
      }
    });
    return { message: COMPANY_POLICY_RESPONSES.REORDERED };
  }

  async remove(id: string, userId: string) {
    await this.findPolicy(id);
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(CompanyPolicyEntity).update({ id }, { deletedBy: userId });
      await em.getRepository(CompanyPolicyEntity).softDelete({ id });
    });
    return { message: COMPANY_POLICY_RESPONSES.DELETED };
  }

  private async saveVersion(
    em: EntityManager,
    policy: Pick<CompanyPolicyEntity, 'id' | 'version' | 'title' | 'content'>,
    note: string | null,
    userId: string,
  ): Promise<void> {
    await em.getRepository(CompanyPolicyVersionEntity).save(
      em.getRepository(CompanyPolicyVersionEntity).create({
        policyId: policy.id,
        version: policy.version,
        title: policy.title,
        content: policy.content,
        note,
        createdBy: userId,
      }),
    );
  }

  private cleanContent(html: string): string {
    const content = cleanPolicyHtml(html);
    if (isBlankHtml(content)) throw new BadRequestException(COMPANY_POLICY_ERRORS.CONTENT_REQUIRED);
    return content;
  }

  private async assertTitleFree(title: string, exceptId?: string): Promise<void> {
    const builder = this.repository
      .createQueryBuilder('p')
      .where('LOWER(p.title) = LOWER(:title)', { title });
    if (exceptId) builder.andWhere('p.id <> :exceptId', { exceptId });
    if (await builder.getExists()) {
      throw new ConflictException(COMPANY_POLICY_ERRORS.DUPLICATE_TITLE);
    }
  }

  private rethrowDuplicate(error: unknown): never {
    const { code, driverError } = (error ?? {}) as {
      code?: string;
      driverError?: { code?: string };
    };
    if (code === POSTGRES_UNIQUE_VIOLATION || driverError?.code === POSTGRES_UNIQUE_VIOLATION) {
      throw new ConflictException(COMPANY_POLICY_ERRORS.DUPLICATE_TITLE);
    }
    throw error;
  }

  private async findPolicy(id: string): Promise<CompanyPolicyEntity> {
    const policy = await this.repository.findOne({ where: { id } });
    if (!policy) throw new NotFoundException(COMPANY_POLICY_ERRORS.NOT_FOUND);
    return policy;
  }

  private toView(policy: CompanyPolicyEntity, names: Map<string, string>): CompanyPolicyView {
    return {
      id: policy.id,
      title: policy.title,
      content: policy.content,
      version: policy.version,
      updatedAt: policy.updatedAt,
      updatedByName: this.nameOf(policy.updatedBy ?? policy.createdBy, names),
    };
  }

  private toManageView(
    policy: CompanyPolicyEntity,
    names: Map<string, string>,
  ): CompanyPolicyManageView {
    return {
      ...this.toView(policy, names),
      sortOrder: policy.sortOrder,
      isActive: policy.isActive,
      createdAt: policy.createdAt,
      createdByName: this.nameOf(policy.createdBy, names),
    };
  }

  /** Seeded defaults have no author. */
  private nameOf(id: string | null | undefined, names: Map<string, string>): string {
    return (id && names.get(id)) || COMPANY_POLICY_SYSTEM_NAME;
  }

  private async findUserNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return new Map();
    const rows: { id: string; firstName: string; lastName: string }[] = await this.dataSource.query(
      `SELECT id, "firstName", "lastName" FROM users WHERE id = ANY($1)`,
      [unique],
    );
    return new Map(rows.map((row) => [row.id, `${row.firstName} ${row.lastName}`.trim()]));
  }
}
