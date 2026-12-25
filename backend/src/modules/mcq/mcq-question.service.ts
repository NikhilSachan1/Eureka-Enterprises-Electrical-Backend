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
  McqQuestionSortFields,
  MCQ_ERRORS,
  MCQ_RESPONSES,
} from './constants/mcq.constants';
import { normalizeQuestion, readQuestionsCsv } from './mcq-csv.util';
import { toIndexSet } from './mcq-answer.util';
import { McqBankSize, McqImportResult } from './mcq.types';

/** The question bank: add, edit, delete, list and CSV import. */
@Injectable()
export class McqQuestionService {
  constructor(
    @InjectRepository(McqQuestionEntity)
    private readonly repository: Repository<McqQuestionEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async findAll(query: GetMcqQuestionsDto) {
    const { search, isActive, answerType, page = 1, pageSize = 10 } = query;
    const builder = this.repository.createQueryBuilder('q');
    if (isActive !== undefined) builder.andWhere('q.isActive = :isActive', { isActive });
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
   * Questions already in the bank (or repeated in the file) are skipped, not errors; a skipped
   * question that has no explanation yet takes the one in the file.
   */
  async import(dto: ImportMcqQuestionsDto, userId: string): Promise<McqImportResult> {
    const { questions, repeated, errors } = readQuestionsCsv(dto.csv);
    if (errors.length) {
      return { message: MCQ_RESPONSES.IMPORT_FAILED, imported: 0, skipped: 0, errors };
    }
    const existing = questions.length
      ? await this.repository.find({
          select: ['id', 'normalizedQuestion', 'explanation'],
          where: { normalizedQuestion: In(questions.map((q) => q.normalizedQuestion)) },
        })
      : [];
    const known = new Map(existing.map((q) => [q.normalizedQuestion, q]));
    const fresh = questions.filter((q) => !known.has(q.normalizedQuestion));
    const toExplain = questions
      .filter((q) => q.explanation && known.has(q.normalizedQuestion))
      .map((q) => ({ bank: known.get(q.normalizedQuestion), explanation: q.explanation }))
      .filter(({ bank }) => bank && !bank.explanation);
    if (fresh.length || toExplain.length) {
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
                normalizedQuestion: q.normalizedQuestion,
                isActive: true,
                createdBy: userId,
              }),
            ),
            { chunk: 200 },
          );
        }
        for (const { bank, explanation } of toExplain) {
          await repo.update({ id: bank.id }, { explanation, updatedBy: userId });
        }
      });
    }
    const skipped = repeated + (questions.length - fresh.length);
    return {
      message: MCQ_RESPONSES.IMPORTED(fresh.length, skipped, toExplain.length),
      imported: fresh.length,
      skipped,
      errors: [],
    };
  }

  /** Active questions, in total and by kind; the send-test form shows these. */
  async bankSize(): Promise<McqBankSize> {
    const [row]: { single: string; multiple: string }[] = await this.repository
      .createQueryBuilder('q')
      .select(`COUNT(*) FILTER (WHERE ${MCQ_ANSWER_TYPE_SQL[McqAnswerType.SINGLE]})`, 'single')
      .addSelect(
        `COUNT(*) FILTER (WHERE ${MCQ_ANSWER_TYPE_SQL[McqAnswerType.MULTIPLE]})`,
        'multiple',
      )
      .where('q.isActive = true')
      .getRawMany();
    const singleCount = Number(row?.single ?? 0);
    const multipleCount = Number(row?.multiple ?? 0);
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
