import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { COMPANY_DETAILS } from 'src/utils/master-constants/master-constants';
import { renderHtmlPdf } from 'src/utils/pdf/render-html-pdf.util';
import { FilesService } from '../common/file-upload/files.service';
import { UserEntity } from '../users/entities/user.entity';
import { FinalSettlementEntity } from './entities/final-settlement.entity';
import {
  FINAL_SETTLEMENT_DOCUMENTS,
  FINAL_SETTLEMENT_ERRORS,
} from './constants/final-settlement.constants';
import { getRelievingLetterTemplate } from './documents/relieving-letter.template';
import { SettlementDocumentData, SettlementDocumentLink } from './final-settlement.types';

const IST = 'Asia/Kolkata';
const REF_ID_LENGTH = 8;

/** The relieving letter: rendered once the settlement is closed, then stored. */
@Injectable()
export class FinalSettlementDocumentService {
  private readonly logger = new Logger(FinalSettlementDocumentService.name);

  constructor(private readonly filesService: FilesService) {}

  async create(
    settlement: FinalSettlementEntity,
    user: UserEntity,
    designation: string | null,
  ): Promise<string> {
    const pdf = await this.render(
      getRelievingLetterTemplate(this.toData(settlement, user, designation)),
    );
    const { STORAGE_PATH, RELIEVING_FILE, MIME_TYPE } = FINAL_SETTLEMENT_DOCUMENTS;
    const key = `${STORAGE_PATH}/${settlement.id}/${Date.now()}-${RELIEVING_FILE}.pdf`;
    return await this.filesService.uploadFile(pdf, key, MIME_TYPE);
  }

  async link(key: string): Promise<SettlementDocumentLink> {
    return await this.filesService.getDownloadFileUrl(key);
  }

  /** "05 January 2027" */
  formatDay(day: string): string {
    return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  private toData(
    settlement: FinalSettlementEntity,
    user: UserEntity,
    designation: string | null,
  ): SettlementDocumentData {
    const id = settlement.id.substring(0, REF_ID_LENGTH).toUpperCase();
    const prefix = FINAL_SETTLEMENT_DOCUMENTS.RELIEVING_REF_PREFIX;
    const closedAt = new Date(settlement.closedAt);
    return {
      companyName: COMPANY_DETAILS.NAME,
      companyAddress: COMPANY_DETAILS.FULL_ADDRESS,
      companyLogo: COMPANY_DETAILS.LOGO_URL,
      refNumber: `${prefix}/${closedAt.getFullYear()}/${id}`,
      letterDate: closedAt.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
        timeZone: IST,
      }),
      employeeName: `${user.firstName} ${user.lastName ?? ''}`.trim(),
      employeeFirstName: user.firstName,
      employeeCode: user.employeeId ?? null,
      designation,
      dateOfJoining: user.dateOfJoining ? this.formatDay(String(user.dateOfJoining)) : null,
      lastWorkingDate: this.formatDay(settlement.lastWorkingDate),
      exitType: settlement.exitType,
    };
  }

  /** A Chrome that cannot start is logged, and the viewer gets a clear message. */
  private async render(html: string): Promise<Buffer> {
    try {
      return await renderHtmlPdf(html);
    } catch (error) {
      this.logger.error(
        `Settlement PDF failed: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw new InternalServerErrorException(FINAL_SETTLEMENT_ERRORS.DOCUMENT_RENDER);
    }
  }
}
