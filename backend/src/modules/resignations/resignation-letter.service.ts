import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { COMPANY_DETAILS } from 'src/utils/master-constants/master-constants';
import { renderHtmlPdf } from 'src/utils/pdf/render-html-pdf.util';
import { FilesService } from '../common/file-upload/files.service';
import { UserEntity } from '../users/entities/user.entity';
import { ResignationEntity } from './entities/resignation.entity';
import { RESIGNATION_ERRORS, RESIGNATION_LETTER } from './constants/resignation.constants';
import { getResignationLetterTemplate } from './documents/resignation-letter.template';
import { shortNoticeDays } from './resignation.rules';
import { ResignationLetterData, ResignationLetterLink } from './resignation.types';

const IST = 'Asia/Kolkata';
const REF_ID_LENGTH = 8;

/** Builds the resignation acceptance letter PDF, stores it and hands out links. */
@Injectable()
export class ResignationLetterService {
  private readonly logger = new Logger(ResignationLetterService.name);

  constructor(private readonly filesService: FilesService) {}

  /** Renders the letter and stores it; returns the file key. */
  async create(
    resignation: ResignationEntity,
    user: UserEntity,
    designation: string | null,
  ): Promise<string> {
    const pdf = await this.render(
      getResignationLetterTemplate(this.toData(resignation, user, designation)),
    );
    const { STORAGE_PATH, FILE_NAME, MIME_TYPE } = RESIGNATION_LETTER;
    const key = `${STORAGE_PATH}/${resignation.id}/${Date.now()}-${FILE_NAME}.pdf`;
    return await this.filesService.uploadFile(pdf, key, MIME_TYPE);
  }

  async link(key: string): Promise<ResignationLetterLink> {
    return await this.filesService.getDownloadFileUrl(key);
  }

  /** "05 January 2027" */
  formatDay(day: string): string {
    return this.format(new Date(`${day.slice(0, 10)}T00:00:00Z`), 'UTC');
  }

  private format(value: Date, timeZone: string): string {
    return value.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      timeZone,
    });
  }

  private refNumber(resignation: ResignationEntity): string {
    const id = resignation.id.substring(0, REF_ID_LENGTH).toUpperCase();
    const year = new Date(resignation.issuedAt).getFullYear();
    const base = `${RESIGNATION_LETTER.REF_PREFIX}/${year}/${id}`;
    return resignation.issueNumber > 1 ? `${base}/R${resignation.issueNumber - 1}` : base;
  }

  private toData(
    resignation: ResignationEntity,
    user: UserEntity,
    designation: string | null,
  ): ResignationLetterData {
    return {
      companyName: COMPANY_DETAILS.NAME,
      companyAddress: COMPANY_DETAILS.FULL_ADDRESS,
      companyLogo: COMPANY_DETAILS.LOGO_URL,
      refNumber: this.refNumber(resignation),
      letterDate: this.format(new Date(resignation.issuedAt), IST),
      employeeName: `${user.firstName} ${user.lastName ?? ''}`.trim(),
      employeeFirstName: user.firstName,
      employeeCode: user.employeeId ?? null,
      designation,
      submittedOn: this.formatDay(resignation.submittedOn),
      lastWorkingDate: this.formatDay(resignation.lastWorkingDate),
      noticeDays: resignation.noticeDays,
      shortNoticeDays: shortNoticeDays(
        resignation.submittedOn,
        resignation.lastWorkingDate,
        resignation.noticeDays,
      ),
      shortNoticeAction: resignation.shortNoticeAction,
      isRevised: resignation.issueNumber > 1,
    };
  }

  /** A Chrome that cannot start is logged, and the viewer gets a clear message. */
  private async render(html: string): Promise<Buffer> {
    try {
      return await renderHtmlPdf(html);
    } catch (error) {
      this.logger.error(`Letter PDF failed: ${(error as Error).message}`, (error as Error).stack);
      throw new InternalServerErrorException(RESIGNATION_ERRORS.LETTER_RENDER);
    }
  }
}
