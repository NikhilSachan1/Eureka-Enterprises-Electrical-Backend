import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, In, Not, Repository } from 'typeorm';
import { McqQuestionEntity } from './entities/mcq-question.entity';
import {
  ChangeMcqQuestionStatusDto,
  CreateMcqQuestionDto,
  GetMcqQuestionsDto,
  ImportMcqQuestionsDto,
  UpdateMcqQuestionDto,
} from './dto';
import {
  McqAnswerType,
  MCQ_ANSWER_TYPE_SQL,
  MCQ_DEFAULT_LEVEL,
  MCQ_LEVELS,
  McqLevel,
  McqQuestionSortFields,
  MCQ_ERRORS,
  MCQ_RESPONSES,
} from './constants/mcq.constants';
import { normalizeQuestion, readQuestionsCsv } from './mcq-csv.util';
import { toIndexSet } from './mcq-answer.util';
import { McqBankCount, McqBankSize, McqImportResult } from './mcq.types';

/** The question bank: add, edit, delete, list and CSV import. */
@Injectable()
export class McqQuestionService {
  constructor(
    @InjectRepository(McqQuestionEntity)
    private readonly repository: Repository<McqQuestionEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async findAll(query: GetMcqQuestionsDto) {
    const { search, isActive, answerType, level, page = 1, pageSize = 10 } = query;
    const builder = this.repository.createQueryBuilder('q');
    if (isActive !== undefined) builder.andWhere('q.isActive = :isActive', { isActive });
    if (level) builder.andWhere('q.level = :level', { level });
    if (answerType) builder.andWhere(MCQ_ANSWER_TYPE_SQL[answerType]);
    const term = search?.trim();
    if (term) {
      builder.andWhere(
        new Brackets((where) => {
          where
            .where('q.question ILIKE :term', { term: `%${term}%` })
            .orWhere('q.options::text ILIKE :term', { term: `%${term}%` })
            .orWhere('q.explanation ILIKE :term', { term: `%${term}%` });
        }),
      );
    }
    const sortField = query.sortField || McqQuestionSortFields.CREATED_AT;
    const [records, totalRecords] = await builder
      .orderBy(`q.${sortField}`, query.sortOrder === 'ASC' ? 'ASC' : 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();
    return { records, totalRecords };
  }

  async findById(id: string): Promise<McqQuestionEntity> {
    const question = await this.repository.findOne({ where: { id } });
    if (!question) throw new NotFoundException(MCQ_ERRORS.QUESTION_NOT_FOUND);
    return question;
  }

  async create(dto: CreateMcqQuestionDto, userId: string) {
    const options = this.cleanOptions(dto.options);
    const correctIndexes = this.checkCorrect(dto.correctIndexes, options.length);
    const normalizedQuestion = normalizeQuestion(dto.question);
    await this.assertNotDuplicate(normalizedQuestion);
    const saved = await this.repository.save(
      this.repository.create({
        question: dto.question.trim(),
        options,
        correctIndexes,
        explanation: this.cleanExplanation(dto.explanation),
        level: dto.level ?? MCQ_DEFAULT_LEVEL,
        normalizedQuestion,
        isActive: dto.isActive ?? true,
        createdBy: userId,
      }),
    );
    return { message: MCQ_RESPONSES.QUESTION_CREATED, id: saved.id };
  }

  async update(id: string, dto: UpdateMcqQuestionDto, userId: string) {
    const existing = await this.findById(id);
    const options = this.cleanOptions(dto.options ?? existing.options);
    const correctIndexes = this.checkCorrect(
      dto.correctIndexes ?? existing.correctIndexes,
      options.length,
    );
    const question = dto.question?.trim() ?? existing.question;
    const normalizedQuestion = normalizeQuestion(question);
    await this.assertNotDuplicate(normalizedQuestion, id);
    await this.repository.update(
      { id },
      {
        question,
        options,
        correctIndexes,
        explanation:
          dto.explanation === undefined
            ? existing.explanation
            : this.cleanExplanation(dto.explanation),
        level: dto.level ?? existing.level,
        normalizedQuestion,
        isActive: dto.isActive ?? existing.isActive,
        updatedBy: userId,
      },
    );
    return { message: MCQ_RESPONSES.QUESTION_UPDATED };
  }

  async changeStatus(id: string, dto: ChangeMcqQuestionStatusDto, userId: string) {
    await this.findById(id);
    await this.repository.update(id, { isActive: dto.isActive, updatedBy: userId });
    return {
      message: dto.isActive ? MCQ_RESPONSES.QUESTION_ACTIVATED : MCQ_RESPONSES.QUESTION_DEACTIVATED,
    };
  }

  async remove(id: string, userId: string) {
    await this.findById(id);
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(McqQuestionEntity).update({ id }, { deletedBy: userId });
      await em.getRepository(McqQuestionEntity).softDelete({ id });
    });
    return { message: MCQ_RESPONSES.QUESTION_DELETED };
  }

  /**
   * All or nothing: if any row has a problem nothing is saved and every problem is listed.
   * Questions already in the bank (or repeated in the file) are skipped, not errors. A skipped
   * question takes the file's level when the row has one, and the file's explanation when it has
   * none yet.
   */
  async import(dto: ImportMcqQuestionsDto, userId: string): Promise<McqImportResult> {
    const { questions, repeated, errors } = readQuestionsCsv(dto.csv);
    if (errors.length) {
      return { message: MCQ_RESPONSES.IMPORT_FAILED, imported: 0, skipped: 0, errors };
    }
    const existing = questions.length
      ? await this.repository.find({
          select: ['id', 'normalizedQuestion', 'explanation', 'level'],
          where: { normalizedQuestion: In(questions.map((q) => q.normalizedQuestion)) },
        })
      : [];
    const known = new Map(existing.map((q) => [q.normalizedQuestion, q]));
    const fresh = questions.filter((q) => !known.has(q.normalizedQuestion));
    const toUpdate = questions.flatMap((q) => {
      const bank = known.get(q.normalizedQuestion);
      if (!bank) return [];
      const changes: Partial<Pick<McqQuestionEntity, 'explanation' | 'level'>> = {};
      if (q.explanation && !bank.explanation) changes.explanation = q.explanation;
      if (q.level && q.level !== bank.level) changes.level = q.level;
      return Object.keys(changes).length ? [{ id: bank.id, changes }] : [];
    });
    if (fresh.length || toUpdate.length) {
      await this.dataSource.transaction(async (em) => {
        const repo = em.getRepository(McqQuestionEntity);
        if (fresh.length) {
          await repo.save(
            fresh.map((q) =>
              repo.create({
                question: q.question,
                options: q.options,
                correctIndexes: q.correctIndexes,
                explanation: q.explanation,
                level: q.level ?? MCQ_DEFAULT_LEVEL,
                normalizedQuestion: q.normalizedQuestion,
                isActive: true,
                createdBy: userId,
              }),
            ),
            { chunk: 200 },
          );
        }
        for (const { id, changes } of toUpdate) {
          await repo.update({ id }, { ...changes, updatedBy: userId });
        }
      });
    }
    const skipped = repeated + (questions.length - fresh.length);
    return {
      message: MCQ_RESPONSES.IMPORTED(fresh.length, skipped, toUpdate.length),
      imported: fresh.length,
      skipped,
      errors: [],
    };
  }

  /** Active questions, in total, by kind and by level; the send-test form shows these. */
  async bankSize(): Promise<McqBankSize> {
    const rows: { level: McqLevel; single: string; multiple: string }[] = await this.repository
      .createQueryBuilder('q')
      .select('q.level', 'level')
      .addSelect(`COUNT(*) FILTER (WHERE ${MCQ_ANSWER_TYPE_SQL[McqAnswerType.SINGLE]})`, 'single')
      .addSelect(
        `COUNT(*) FILTER (WHERE ${MCQ_ANSWER_TYPE_SQL[McqAnswerType.MULTIPLE]})`,
        'multiple',
      )
      .where('q.isActive = true')
      .groupBy('q.level')
      .getRawMany();
    const levels = MCQ_LEVELS.map((level) => {
      const row = rows.find((r) => r.level === level);
      return { level, ...this.toCount(Number(row?.single ?? 0), Number(row?.multiple ?? 0)) };
    });
    return {
      ...this.toCount(
        levels.reduce((sum, l) => sum + l.singleCount, 0),
        levels.reduce((sum, l) => sum + l.multipleCount, 0),
      ),
      levels,
    };
  }

  /** Active questions at these levels, by kind. */
  async countActive(levels: McqLevel[]): Promise<McqBankCount> {
    const { levels: byLevel } = await this.bankSize();
    const picked = byLevel.filter((l) => levels.includes(l.level));
    return this.toCount(
      picked.reduce((sum, l) => sum + l.singleCount, 0),
      picked.reduce((sum, l) => sum + l.multipleCount, 0),
    );
  }

  private toCount(singleCount: number, multipleCount: number): McqBankCount {
    return { activeQuestionCount: singleCount + multipleCount, singleCount, multipleCount };
  }

  /** Trimmed; empty becomes null. */
  private cleanExplanation(explanation: string | null | undefined): string | null {
    return explanation?.trim() || null;
  }

  private cleanOptions(options: string[]): string[] {
    const cleaned = options.map((option) => option.trim());
    if (cleaned.some((option) => !option)) {
      throw new BadRequestException(MCQ_ERRORS.EMPTY_OPTION);
    }
    if (new Set(cleaned.map((option) => option.toLowerCase())).size !== cleaned.length) {
      throw new BadRequestException(MCQ_ERRORS.DUPLICATE_OPTIONS);
    }
    return cleaned;
  }

  /** At least one, each pointing at an option; stored sorted without repeats. */
  private checkCorrect(correctIndexes: number[], optionCount: number): number[] {
    const indexes = toIndexSet(correctIndexes);
    if (!indexes.length || indexes.some((index) => index < 0 || index >= optionCount)) {
      throw new BadRequestException(MCQ_ERRORS.CORRECT_OPTION);
    }
    return indexes;
  }

  private async assertNotDuplicate(normalizedQuestion: string, exceptId?: string) {
    const count = await this.repository.count({
      where: { normalizedQuestion, ...(exceptId ? { id: Not(exceptId) } : {}) },
    });
    if (count > 0) throw new ConflictException(MCQ_ERRORS.DUPLICATE_QUESTION);
  }
}
