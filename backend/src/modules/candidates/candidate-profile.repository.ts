import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { CandidateProfileEntity } from './entities/candidate-profile.entity';
import { CandidateDocumentEntity } from './entities/candidate-document.entity';
import { CandidateDocumentType } from './constants/candidate-profile.constants';

@Injectable()
export class CandidateProfileRepository {
  constructor(
    @InjectRepository(CandidateProfileEntity)
    private readonly profiles: Repository<CandidateProfileEntity>,
    @InjectRepository(CandidateDocumentEntity)
    private readonly documents: Repository<CandidateDocumentEntity>,
  ) {}

  /** The saved profile, or a blank unsaved one for a candidate who has not filled anything yet. */
  async findOrNew(candidateId: string): Promise<CandidateProfileEntity> {
    const profile = await this.profiles.findOne({ where: { candidateId, deletedAt: IsNull() } });
    return (
      profile ??
      this.profiles.create({
        candidateId,
        education: [],
        experience: [],
        skills: [],
        isServingNotice: false,
      })
    );
  }

  async saveProfile(profile: CandidateProfileEntity): Promise<CandidateProfileEntity> {
    try {
      return await this.profiles.save(profile);
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async findDocuments(candidateId: string): Promise<CandidateDocumentEntity[]> {
    return await this.documents.find({
      where: { candidateId, deletedAt: IsNull() },
      order: { createdAt: 'ASC' },
    });
  }

  async findDocument(candidateId: string, id: string): Promise<CandidateDocumentEntity | null> {
    return await this.documents.findOne({ where: { id, candidateId, deletedAt: IsNull() } });
  }

  async countDocuments(candidateId: string, type: CandidateDocumentType): Promise<number> {
    return await this.documents.count({ where: { candidateId, type, deletedAt: IsNull() } });
  }

  async createDocument(data: Partial<CandidateDocumentEntity>): Promise<CandidateDocumentEntity> {
    try {
      return await this.documents.save(this.documents.create(data));
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async removeDocument(document: CandidateDocumentEntity): Promise<void> {
    await this.documents.remove(document);
  }

  /** Hidden from the candidate but kept, so an application that was sent with it can still show it. */
  async softRemoveDocument(document: CandidateDocumentEntity): Promise<void> {
    await this.documents.softRemove(document);
  }

  /** Whether any application's saved profile lists this file. */
  async isDocumentInApplication(documentId: string): Promise<boolean> {
    const rows: unknown[] = await this.documents.manager.query(
      `SELECT 1 FROM job_applications
       WHERE "deletedAt" IS NULL AND "profileSnapshot"->'documents' @> $1::jsonb
       LIMIT 1`,
      [JSON.stringify([{ id: documentId }])],
    );
    return rows.length > 0;
  }
}
