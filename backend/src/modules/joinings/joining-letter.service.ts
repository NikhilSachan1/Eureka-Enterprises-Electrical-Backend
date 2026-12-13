import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import puppeteer from 'puppeteer';
import { FilesService } from '../common/file-upload/files.service';
import { UtilityService } from 'src/utils/utility/utility.service';
import { COMPANY_DETAILS } from 'src/utils/master-constants/master-constants';
import { CandidateProfileEntity } from '../candidates/entities/candidate-profile.entity';
import {
  JOINING_ERRORS,
  JOINING_LETTER,
  LETTER_FILES,
  LetterKind,
} from './constants/joining.constants';
import { getJoiningLetterTemplate } from './documents/joining-letter.template';
import {
  JoiningLetterData,
  JoiningLetterLink,
  JoiningLetterSalaryLine,
  JoiningLetterSource,
} from './joining.types';

const IST = 'Asia/Kolkata';
const MONTHS_PER_YEAR = 12;

/**
 * Builds the offer and appointment letter PDFs (letter, salary annexure, company policies),
 * stores them and hands out links.
 */
@Injectable()
export class JoiningLetterService {
  private readonly logger = new Logger(JoiningLetterService.name);

  constructor(
    private readonly filesService: FilesService,
    private readonly utilityService: UtilityService,
  ) {}

  /** Renders the letter and stores it; returns the file key. */
  async create(source: JoiningLetterSource, applicationId: string): Promise<string> {
    const pdf = await this.render(getJoiningLetterTemplate(this.toData(source)));
    const files = LETTER_FILES[source.kind];
    const name = source.isDraft ? files.draftFileName : files.fileName;
    const key = `${files.storagePath}/${applicationId}/${Date.now()}-${name}.pdf`;
    return await this.filesService.uploadFile(pdf, key, JOINING_LETTER.MIME_TYPE);
  }

  async link(key: string): Promise<JoiningLetterLink> {
    return await this.filesService.getDownloadFileUrl(key);
  }

  /** "EE/OL/2026/3F2A91C0/V2": the offer letter of one version. */
  offerRefNumber(applicationId: string, sentAt: Date, version: number): string {
    return `${JOINING_LETTER.OFFER_REF_PREFIX}/${sentAt.getFullYear()}/${applicationId
      .substring(0, 8)
      .toUpperCase()}/V${version}`;
  }

  /** "EE/AL/2026/3F2A91C0", "/R1" after the first re-issue. */
  refNumber(applicationId: string, issuedAt: Date, issueNumber: number): string {
    const base = `${JOINING_LETTER.REF_PREFIX}/${issuedAt.getFullYear()}/${applicationId
      .substring(0, 8)
      .toUpperCase()}`;
    return issueNumber > 1 ? `${base}/R${issueNumber - 1}` : base;
  }

  private toData(source: JoiningLetterSource): JoiningLetterData {
    const { offer, candidate, profile } = source;
    const money = (value: number | string): number => Number(value) || 0;
    const line = (label: string, value: number | string): JoiningLetterSalaryLine[] =>
      money(value) > 0 ? [{ label, monthly: money(value) }] : [];
    const name = `${candidate.firstName} ${candidate.lastName}`.trim();
    const ctcMonthly = money(offer.ctc);
    return {
      kind: source.kind,
      validUntil: source.kind === LetterKind.OFFER ? this.formatDay(offer.validUntil) : null,
      otherTerms: offer.terms?.trim() || null,
      policies: source.policies,
      companyName: COMPANY_DETAILS.NAME,
      companyAddress: COMPANY_DETAILS.FULL_ADDRESS,
      companyLogo: COMPANY_DETAILS.LOGO_URL,
      refNumber: source.isDraft ? JOINING_LETTER.DRAFT_REF : source.refNumber,
      letterDate: this.formatDay(source.letterDate),
      isDraft: source.isDraft,
      candidateName: name,
      candidateFirstName: candidate.firstName,
      addressLines: this.addressLines(profile),
      candidateEmail: candidate.email,
      candidatePhone: candidate.phone,
      designation: source.designationLabel,
      workLocation: offer.workLocation,
      joiningDate: this.formatDay(offer.joiningDate),
      isProbation: offer.isProbation,
      probationMonths: offer.probationMonths,
      probationNoticeDays: offer.probationNoticeDays,
      noticePeriodDays: offer.noticePeriodDays,
      earnings: [
        ...line('Basic Salary', offer.basicSalary),
        ...line('House Rent Allowance', offer.hra),
        ...line('Conveyance Allowance', offer.conveyanceAllowance),
        ...line('Medical Allowance', offer.medicalAllowance),
        ...line('Special Allowance', offer.specialAllowance),
      ],
      grossMonthly: money(offer.grossSalary),
      deductions: [
        ...line('Provident Fund (employee)', offer.employeePf),
        ...line('ESIC (employee)', offer.employeeEsic),
      ],
      netMonthly: money(offer.netSalary),
      employerContributions: [
        ...line('Provident Fund (employer)', offer.employerPf),
        ...line('ESIC (employer)', offer.employerEsic),
      ],
      ctcMonthly,
      ctcAnnualInWords: this.utilityService.numberToWords(ctcMonthly * MONTHS_PER_YEAR),
      acceptance: source.acceptedAt ? { name, at: this.formatDateTime(source.acceptedAt) } : null,
    };
  }

  private addressLines(profile: CandidateProfileEntity | null): string[] {
    if (!profile) return [];
    const street = [profile.houseNumber, profile.streetName].filter(Boolean).join(', ');
    const place = [profile.city, profile.state].filter(Boolean).join(', ');
    return [
      street,
      profile.landmark ?? '',
      [place, profile.pincode].filter(Boolean).join(' - '),
    ].filter((text) => !!text);
  }

  /** "05 January 2027" */
  private formatDay(value: Date | string): string {
    const day = typeof value === 'string' ? new Date(`${value.slice(0, 10)}T00:00:00`) : value;
    return day.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      ...(typeof value === 'string' ? {} : { timeZone: IST }),
    });
  }

  /** "05 January 2027, 10:42 am IST" */
  private formatDateTime(value: Date): string {
    return `${value.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: IST,
    })} IST`;
  }

  /** A Chrome that cannot start (e.g. a wrong PUPPETEER_CACHE_DIR) is logged, and HR gets a clear message. */
  private async render(html: string): Promise<Buffer> {
    try {
      return await this.renderPdf(html);
    } catch (error) {
      this.logger.error(`Letter PDF failed: ${(error as Error).message}`, (error as Error).stack);
      throw new InternalServerErrorException(JOINING_ERRORS.LETTER_RENDER);
    }
  }

  private async renderPdf(html: string): Promise<Buffer> {
    const browser = await puppeteer.launch({
      headless: true,
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-zygote',
        '--disable-features=VizDisplayCompositor',
      ],
    });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const pdf = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '15mm', right: '12mm', bottom: '15mm', left: '12mm' },
      });
      return Buffer.from(pdf);
    } finally {
      await browser.close();
    }
  }
}
