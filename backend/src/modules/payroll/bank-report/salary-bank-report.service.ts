import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as puppeteer from 'puppeteer';
import { DataSource } from 'typeorm';
import { UtilityService } from 'src/utils/utility/utility.service';
import { COMPANY_DETAILS } from 'src/utils/master-constants/master-constants';
import {
  buildBankNameLabelsQuery,
  buildPayrollBankReportQuery,
  buildPayrollDraftCountQuery,
  buildSalaryDebitAccountQuery,
} from '../queries/payroll.queries';
import { SALARY_BANK_REPORT } from './salary-bank-report.constants';
import { generateSalaryBankReportHTML } from './salary-bank-report.template';
import {
  SalaryBankReportData,
  SalaryBankReportRow,
  SalaryDebitAccount,
} from './salary-bank-report.types';

/** PDF the company sends to its bank to pay a month's salaries. */
@Injectable()
export class SalaryBankReportService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly utilityService: UtilityService,
  ) {}

  async generate(
    month: number,
    year: number,
    accountId?: string,
  ): Promise<{ pdfBuffer: Buffer; filename: string }> {
    const monthName = this.utilityService.getMonthName(month);
    const report = buildPayrollBankReportQuery(month, year);
    const drafts = buildPayrollDraftCountQuery(month, year);
    const debit = buildSalaryDebitAccountQuery(accountId);
    const banks = buildBankNameLabelsQuery();
    const [rows, draftRows, debitRows, bankRows] = (await Promise.all([
      this.dataSource.query(report.query, report.params),
      this.dataSource.query(drafts.query, drafts.params),
      this.dataSource.query(debit.query, debit.params),
      this.dataSource.query(banks.query, banks.params),
    ])) as [
      SalaryBankReportRow[],
      { count: number }[],
      SalaryDebitAccount[],
      { value: string; label: string }[],
    ];
    if (accountId && !debitRows[0]) {
      throw new BadRequestException(SALARY_BANK_REPORT.ERRORS.ACCOUNT_NOT_FOUND);
    }
    const bankLabels = new Map(bankRows.map((bank) => [bank.value, bank.label]));
    const bankLabel = (code: string | null): string | null =>
      code ? bankLabels.get(code) ?? this.humanize(code) : null;
    rows.forEach((row) => (row.bankName = bankLabel(row.bankName)));
    const debitAccount = debitRows[0]
      ? { ...debitRows[0], bankName: bankLabel(debitRows[0].bankName) ?? '' }
      : null;

    if (!rows.length) {
      throw new BadRequestException(
        SALARY_BANK_REPORT.ERRORS.NOTHING_APPROVED.replace('{month}', monthName).replace(
          '{year}',
          String(year),
        ),
      );
    }

    const total = Math.round(rows.reduce((sum, row) => sum + row.netPayable, 0) * 100) / 100;
    const data: SalaryBankReportData = {
      company: {
        name: COMPANY_DETAILS.NAME,
        address: COMPANY_DETAILS.FULL_ADDRESS,
        email: COMPANY_DETAILS.EMAIL_HR,
        phone: COMPANY_DETAILS.PHONE,
      },
      monthName,
      year,
      generatedOn: new Date().toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      }),
      debitAccount,
      rows,
      total,
      totalInWords: this.amountInWords(total),
      missingBankDetails: rows.filter((row) => !row.accountNumber || !row.ifscCode).length,
      draftsLeftOut: draftRows[0]?.count ?? 0,
    };

    const pdfBuffer = await this.renderPdf(generateSalaryBankReportHTML(data));
    const filename = SALARY_BANK_REPORT.FILENAME.replace(
      '{month}',
      this.utilityService.getMonthName(month, true),
    ).replace('{year}', String(year));
    return { pdfBuffer, filename };
  }

  /** hdfc_bank → Hdfc Bank, for codes missing from the bank list. */
  private humanize(code: string): string {
    return code
      .split(/[_s]+/)
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  /** "Twelve Thousand Rupees and Fifty Paise Only" (paise only when there are any). */
  private amountInWords(amount: number): string {
    const rupees = Math.floor(amount);
    const paise = Math.round((amount - rupees) * 100);
    const words = this.utilityService.numberToWords(rupees);
    if (!paise) return words;
    const paiseWords = this.utilityService.numberToWords(paise).replace(' Rupees Only', '');
    return words.replace(' Rupees Only', ` Rupees and ${paiseWords} Paise Only`);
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
        margin: { top: '14mm', right: '12mm', bottom: '14mm', left: '12mm' },
      });
      return Buffer.from(pdf);
    } finally {
      await browser.close();
    }
  }
}
