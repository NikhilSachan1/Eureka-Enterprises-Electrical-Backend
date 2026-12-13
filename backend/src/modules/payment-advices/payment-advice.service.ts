import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { DataSource, IsNull, ILike, EntityManager, In } from 'typeorm';
import { resolveReadableSiteFilter } from 'src/modules/common/financials/site-access.helper';
import { MailerService } from '@nestjs-modules/mailer';
import { PaymentAdviceRepository } from './payment-advice.repository';
import { PaymentAdvicePdfService, PaymentAdvicePdfData } from './payment-advice-pdf.service';
import { PaymentAdviceHistoryService } from './payment-advice-history.service';
import { PaymentAdviceHistory } from './types/payment-advice-history.types';
import { PaymentAdviceEntity } from './entities/payment-advice.entity';
import { GetPaymentAdviceDto, SendPaymentAdviceEmailDto } from './dto';
import {
  PAYMENT_ADVICE_ERRORS,
  PAYMENT_ADVICE_RESPONSES,
} from './constants/payment-advice.constants';
import { FinancialApprovalStatus } from 'src/modules/common/financials/financial.constants';
import { DefaultPaginationValues, SortOrder } from 'src/utils/utility/constants/utility.constants';
import { CommunicationLogService } from 'src/modules/common/communication-logs/communication-log.service';
import {
  CommunicationCategory,
  CommunicationStatus,
} from 'src/modules/common/communication-logs/constants/communication-log.constants';
import { EmailService } from 'src/modules/common/email/email.service';
import { EMAIL_TEMPLATE } from 'src/modules/common/email/constants/email.constants';
import { FilesService } from 'src/modules/common/file-upload/files.service';
import { rupees } from 'src/modules/notifications/notification.events';

@Injectable()
export class PaymentAdviceService {
  private readonly logger = new Logger(PaymentAdviceService.name);

  constructor(
    private readonly paymentAdviceRepository: PaymentAdviceRepository,
    private readonly pdfService: PaymentAdvicePdfService,
    private readonly mailerService: MailerService,
    private readonly communicationLogService: CommunicationLogService,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly filesService: FilesService,
    private readonly historyService: PaymentAdviceHistoryService,
  ) {}

  /**
   * Create a payment advice for a bank transfer (called from BankTransferService).
   * This is called within an existing transaction (em provided).
   */
  async createForBankTransfer(
    bankTransferId: string,
    siteId: string,
    vendorId: string,
    financialYear: string,
    createdBy: string,
    em: EntityManager,
    pdfData?: Omit<PaymentAdvicePdfData, 'referenceNumber' | 'generatedAt' | 'financialYear'>,
    transferDate?: Date,
  ): Promise<{ id: string; referenceNumber: string }> {
    // Allocate sequence number (with advisory lock)
    const { sequenceNumber, referenceNumber } =
      await this.paymentAdviceRepository.allocateSequenceNumber(financialYear, em);

    const generatedAt = transferDate ?? new Date();
    const advice = await this.paymentAdviceRepository.create(
      {
        bankTransferId,
        siteId,
        vendorId,
        referenceNumber,
        financialYear,
        sequenceNumber,
        generatedAt,
        pdfKey: null,
        approvalStatus: FinancialApprovalStatus.APPROVED,
        createdBy,
      },
      em,
    );

    // Generate PDF asynchronously after transaction commits — don't block the response
    if (pdfData) {
      setImmediate(() => {
        this.historyFor(bankTransferId)
          .then((history) =>
            this.pdfService.generate({
              ...pdfData,
              history,
              referenceNumber,
              generatedAt,
              financialYear,
            }),
          )
          .then((pdfKey) =>
            this.dataSource
              .getRepository(PaymentAdviceEntity)
              .update({ id: advice.id }, { pdfKey }),
          )
          .catch((err) =>
            this.logger.error(`PDF generation failed for advice ${advice.id}: ${err}`),
          );
      });
    }

    return { id: advice.id, referenceNumber: advice.referenceNumber };
  }

  /**
   * Regenerate the PDF for an existing payment advice (same reference number, updated content).
   * Called when bank transfer is edited — async, does not block the response.
   */
  regeneratePdfAsync(bankTransferId: string, pdfData: PaymentAdvicePdfData): void {
    setImmediate(async () => {
      try {
        await this.regeneratePdf(bankTransferId, pdfData);
      } catch (err) {
        this.logger.error(`PDF regeneration failed for bankTransferId ${bankTransferId}: ${err}`);
      }
    });
  }

  /**
   * Rebuilds the advice PDF of a bank transfer and waits for it — same reference number, same
   * file path, current content. Used by the on-demand "Regenerate advice" action.
   */
  async regeneratePdf(
    bankTransferId: string,
    pdfData: PaymentAdvicePdfData,
  ): Promise<{ referenceNumber: string; pdfKey: string }> {
    const advice = await this.dataSource
      .getRepository(PaymentAdviceEntity)
      .findOne({ where: { bankTransferId, deletedAt: IsNull() } });
    if (!advice) throw new NotFoundException(PAYMENT_ADVICE_ERRORS.NOT_FOUND);

    const pdfKey = await this.pdfService.generate({
      ...pdfData,
      history: await this.historyFor(bankTransferId),
      referenceNumber: advice.referenceNumber,
      generatedAt: advice.generatedAt,
      financialYear: advice.financialYear,
    });

    await this.dataSource.getRepository(PaymentAdviceEntity).update({ id: advice.id }, { pdfKey });

    this.logger.log(`PDF regenerated for advice ${advice.referenceNumber}`);
    return { referenceNumber: advice.referenceNumber, pdfKey };
  }

  /**
   * Payment history for the advice. Runs after the transfer's transaction has committed, so the
   * transfer itself is included. A failure only drops the section — the advice is still produced.
   */
  private async historyFor(bankTransferId: string): Promise<PaymentAdviceHistory | null> {
    try {
      return await this.historyService.build(bankTransferId);
    } catch (err) {
      this.logger.warn(`Payment history skipped for bank transfer ${bankTransferId}: ${err}`);
      return null;
    }
  }

  async findAll(query: GetPaymentAdviceDto, userId: string, activeRole?: string) {
    const {
      siteId,
      vendorId,
      financialYear,
      search,
      sortField = DefaultPaginationValues.SORT_FIELD,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    const where: any = { deletedAt: IsNull() };
    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      siteId ? [siteId] : undefined,
    );
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) where.siteId = In(siteIds);
    if (vendorId) where.vendorId = vendorId;
    if (financialYear) where.financialYear = financialYear;
    if (search) where.referenceNumber = ILike(`%${search}%`);

    const [records, totalRecords] = await Promise.all([
      this.paymentAdviceRepository.findAll({
        where,
        order: { [sortField]: sortOrder as SortOrder },
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: ['bankTransfer', 'site', 'site.company', 'vendor'],
      }),
      this.paymentAdviceRepository.count({ where }),
    ]);

    return { records, totalRecords };
  }

  async findById(id: string) {
    const advice = await this.paymentAdviceRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: ['bankTransfer', 'site', 'site.company', 'vendor'],
    });
    if (!advice) throw new NotFoundException(PAYMENT_ADVICE_ERRORS.NOT_FOUND);
    return advice;
  }

  /**
   * Send payment advice email (manual action per BRD §4.7).
   * Logs the send to payment_advice_email_logs and communication_logs.
   */
  /**
   * Emails the vendor its payment advice, automatically, once a vendor line is paid in a payment
   * sheet (notification requirements v7: vendor payment → email only). Fire-and-forget: never
   * throws, the payment already happened.
   *
   * The advice row is written in the bank-transfer transaction, but its PDF is generated just after
   * commit, so this waits briefly for it. The PDF is downloaded and attached as content — an S3 key
   * is not a path the mail transport can open. Without a PDF (still generating, or failed) the
   * email still goes, without the attachment.
   */
  async emailVendorForBankTransfer(bankTransferId: string, sentBy: string): Promise<void> {
    try {
      const repo = this.dataSource.getRepository(PaymentAdviceEntity);
      let advice: PaymentAdviceEntity | null = null;
      for (let attempt = 0; attempt < 10; attempt++) {
        advice = await repo.findOne({
          where: { bankTransferId, deletedAt: IsNull() },
          relations: ['bankTransfer', 'vendor', 'site'],
        });
        if (advice?.pdfKey) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      if (!advice) {
        this.logger.warn(
          `No payment advice for bank transfer ${bankTransferId} — vendor not emailed`,
        );
        return;
      }
      const email = advice.vendor?.email?.trim();
      if (!email) {
        this.logger.warn(`Vendor of payment advice ${advice.referenceNumber} has no email address`);
        return;
      }

      const transfer = advice.bankTransfer;
      const paidOn = transfer?.transferDate
        ? new Date(transfer.transferDate).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })
        : null;
      const message =
        `We have made a payment of ${rupees(transfer?.transferAmount)} to you` +
        (paidOn ? ` on ${paidOn}` : '') +
        (transfer?.utrNumber ? ` (UTR ${transfer.utrNumber})` : '') +
        (advice.site?.name ? ` for ${advice.site.name}` : '') +
        `. Payment advice ${advice.referenceNumber}${advice.pdfKey ? ' is attached' : ''}.`;
      const subject = `Payment advice ${advice.referenceNumber}`;

      const attachments = [];
      if (advice.pdfKey) {
        try {
          attachments.push({
            filename: `${advice.referenceNumber.replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`,
            content: await this.filesService.getFileContent(advice.pdfKey),
            contentType: 'application/pdf',
          });
        } catch (error) {
          this.logger.warn(`Payment advice PDF not attached (${advice.pdfKey}): ${error?.message}`);
        }
      }

      await this.emailService.sendMail({
        receiverEmails: email,
        subject,
        template: EMAIL_TEMPLATE.NOTIFICATION,
        category: CommunicationCategory.PAYMENT_ADVICE,
        emailData: {
          firstName: advice.vendor.name,
          employeeName: advice.vendor.name,
          title: subject,
          message,
          link: '',
          referenceId: advice.id,
          referenceType: 'payment_advice',
        },
        attachments,
      });

      await this.paymentAdviceRepository.createEmailLog({
        paymentAdviceId: advice.id,
        toEmails: [email],
        ccEmails: null,
        subject,
        body: message,
        attachmentKeys: advice.pdfKey ? [advice.pdfKey] : null,
        communicationLogId: null,
        sentAt: new Date(),
        createdBy: sentBy,
      });
    } catch (error) {
      this.logger.warn(
        `Vendor email for bank transfer ${bankTransferId} failed: ${error?.message ?? error}`,
      );
    }
  }

  async sendEmail(id: string, dto: SendPaymentAdviceEmailDto, sentBy: string) {
    const advice = await this.paymentAdviceRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: ['bankTransfer', 'vendor', 'site'],
    });
    if (!advice) throw new NotFoundException(PAYMENT_ADVICE_ERRORS.NOT_FOUND);

    if (!dto.to || dto.to.length === 0) {
      throw new BadRequestException(PAYMENT_ADVICE_ERRORS.EMAIL_VALIDATION_FAILED);
    }

    // Collect S3 attachment keys (PDF + user-uploaded). Per BRD §4.7, the
    // user uploads attachments at send time and the PDF format/distribution
    // is TBD (BRD §12.3). For now we keep the keys in `payment_advice_email_logs`
    // and treat them as `path` references when handing off to the SMTP transport.
    // When the storage layer matures, this is the one place to swap in
    // presigned URLs / streamed downloads.
    const attachmentKeys: string[] = [];
    if (advice.pdfKey) attachmentKeys.push(advice.pdfKey);
    if (dto.attachmentKeys?.length) attachmentKeys.push(...dto.attachmentKeys);

    const mailerAttachments = attachmentKeys.map((key) => ({
      filename: key.split('/').pop() ?? key,
      path: key,
    }));

    // Send raw HTML body — the user composed it in the UI per BRD §4.7,
    // so we bypass the templated EmailService and call the underlying
    // MailerService directly.
    const startedAt = Date.now();
    let status: CommunicationStatus = CommunicationStatus.SENT;
    let errorInfo: { message?: string; code?: string; details?: Record<string, any> } | undefined;

    try {
      await this.mailerService.sendMail({
        to: dto.to,
        cc: dto.cc,
        subject: dto.subject,
        html: dto.body,
        attachments: mailerAttachments.length > 0 ? mailerAttachments : undefined,
      });
    } catch (error) {
      status = CommunicationStatus.FAILED;
      errorInfo = {
        message: error instanceof Error ? error.message : String(error),
        code: (error as { code?: string })?.code ?? 'UNKNOWN',
        details: { stack: error instanceof Error ? error.stack : undefined },
      };
      this.logger.error(`Payment-advice email failed for advice ${id}: ${errorInfo.message}`);
    }

    // Log via the existing communication_logs table — one log per recipient
    // so retry/delivery state is tracked uniformly with every other email.
    // The payment_advice_email_logs row links to ONE of these logs (the
    // primary recipient) so the audit history is searchable from either side.
    let communicationLogId: string | null = null;
    for (const recipient of dto.to) {
      const logRow = await this.communicationLogService.logEmail(
        {
          recipientEmail: recipient,
          subject: dto.subject,
          // No Handlebars template — body is user-composed raw HTML.
          // We pass a stable token so existing dashboards filtering by
          // templateName have something to group on.
          templateName: 'paymentAdvice',
          category: CommunicationCategory.PAYMENT_ADVICE,
          referenceId: id,
          referenceType: 'payment_advice',
          createdBy: sentBy,
        },
        status,
        errorInfo,
      );
      if (!communicationLogId) {
        communicationLogId = logRow.id;
      }
    }

    if (status === CommunicationStatus.FAILED) {
      throw new BadRequestException(
        PAYMENT_ADVICE_ERRORS.EMAIL_SEND_FAILED(errorInfo?.message ?? 'unknown error'),
      );
    }

    // Audit row in payment_advice_email_logs (per-send history with full DTO)
    await this.paymentAdviceRepository.createEmailLog({
      paymentAdviceId: id,
      toEmails: dto.to,
      ccEmails: dto.cc ?? null,
      subject: dto.subject,
      body: dto.body,
      attachmentKeys: attachmentKeys.length > 0 ? attachmentKeys : null,
      communicationLogId,
      sentAt: new Date(),
      createdBy: sentBy,
    });

    this.logger.log(
      `Payment-advice email sent for advice ${id} to ${dto.to.length} recipient(s) in ${
        Date.now() - startedAt
      }ms`,
    );

    return { message: PAYMENT_ADVICE_RESPONSES.EMAIL_SENT };
  }

  /**
   * Delete a payment advice (only if it's safe to do so).
   */
  async remove(id: string, deletedBy: string) {
    const advice = await this.paymentAdviceRepository.findOne({
      where: { id, deletedAt: IsNull() },
    });
    if (!advice) throw new NotFoundException(PAYMENT_ADVICE_ERRORS.NOT_FOUND);

    await this.paymentAdviceRepository.update({ id }, { deletedBy });
    await this.paymentAdviceRepository.softDelete({ id });

    return { message: PAYMENT_ADVICE_RESPONSES.DELETED };
  }
}
