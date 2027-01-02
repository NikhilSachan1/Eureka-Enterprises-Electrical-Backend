import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { DataSource, IsNull, In, ILike, Raw } from 'typeorm';
import { PaymentRequestEntity } from './entities/payment-request.entity';
import { SiteInvoiceEntity } from 'src/modules/site-invoices/entities/site-invoice.entity';
import { BookPaymentService } from 'src/modules/book-payments/book-payment.service';
import { formatUser } from 'src/modules/common/financials/user-format.helper';
import { formatInr } from 'src/modules/common/financials/amount-format.helper';
import { resolveReadableSiteFilter } from 'src/modules/common/financials/site-access.helper';
import { withListSearch } from 'src/modules/common/financials/list-search.helper';
import {
  CreatePaymentRequestDto,
  UpdatePaymentRequestDto,
  ApprovePaymentRequestDto,
  RejectPaymentRequestDto,
  GetPaymentRequestDto,
} from './dto';
import {
  PAYMENT_REQUEST_STATUS,
  PAYMENT_REQUEST_ERRORS,
  PAYMENT_REQUEST_RESPONSES,
} from './constants/payment-request.constants';

@Injectable()
export class PaymentRequestService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly bookPaymentService: BookPaymentService,
  ) {}

  private get repo() {
    return this.dataSource.getRepository(PaymentRequestEntity);
  }

  /** Raise a payment request against an invoice (project-wise; site/PO derived from the invoice). */
  async create(dto: CreatePaymentRequestDto, createdBy: string) {
    const invoice = await this.dataSource
      .getRepository(SiteInvoiceEntity)
      .findOne({ where: { id: dto.invoiceId, deletedAt: IsNull() } });
    if (!invoice) throw new NotFoundException(PAYMENT_REQUEST_ERRORS.INVOICE_NOT_FOUND);
    this.assertWithinUnbooked(invoice, Number(dto.requestedAmount));

    const created = await this.repo.save(
      this.repo.create({
        invoiceId: invoice.id,
        siteId: invoice.siteId,
        poId: invoice.poId,
        requestedAmount: dto.requestedAmount,
        reason: dto.reason ?? null,
        status: PAYMENT_REQUEST_STATUS.PENDING,
        createdBy,
      }),
    );
    return { message: PAYMENT_REQUEST_RESPONSES.CREATED, id: created.id };
  }

  /**
   * Edit a request while it is still PENDING. Once approved a book_payment exists against it and
   * once rejected it is a closed record, so neither may be amended in place.
   */
  async update(id: string, dto: UpdatePaymentRequestDto, updatedBy: string) {
    const pr = await this.findActive(id);
    this.assertPending(pr, PAYMENT_REQUEST_ERRORS.NOT_PENDING_EDIT);

    const patch: Partial<PaymentRequestEntity> = {};
    if (dto.requestedAmount !== undefined) {
      const invoice = await this.dataSource
        .getRepository(SiteInvoiceEntity)
        .findOne({ where: { id: pr.invoiceId, deletedAt: IsNull() } });
      if (!invoice) throw new NotFoundException(PAYMENT_REQUEST_ERRORS.INVOICE_NOT_FOUND);
      this.assertWithinUnbooked(invoice, Number(dto.requestedAmount));
      patch.requestedAmount = dto.requestedAmount;
    }
    if (dto.reason !== undefined) patch.reason = dto.reason ?? null;

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException(PAYMENT_REQUEST_ERRORS.NOTHING_TO_UPDATE);
    }

    await this.repo.update({ id }, { ...patch, updatedBy });
    return { message: PAYMENT_REQUEST_RESPONSES.UPDATED };
  }

  /** Soft-delete a request while it is still PENDING. */
  async remove(id: string, deletedBy: string) {
    const pr = await this.findActive(id);
    this.assertPending(pr, PAYMENT_REQUEST_ERRORS.NOT_PENDING_DELETE);

    // Stamp the actor before soft-deleting — softDelete() only sets deletedAt.
    await this.repo.update({ id }, { deletedBy, updatedBy: deletedBy });
    await this.repo.softDelete({ id });
    return { message: PAYMENT_REQUEST_RESPONSES.DELETED };
  }

  /**
   * A request becomes a book payment once approved, so it may not ask for more than the invoice
   * still has to book: net payable (taxable − TDS, plus GST unless held) less advances settled
   * and bookings already made. The book payment re-checks this on approval; checking here stops a
   * request being raised against an invoice that advances have already covered.
   */
  private assertWithinUnbooked(invoice: SiteInvoiceEntity, requested: number): void {
    const taxable = Number(invoice.taxableAmount ?? 0);
    const tds = Number(invoice.tdsAmount ?? 0);
    const gst = invoice.isGstHold ? 0 : Number(invoice.gstAmount ?? 0);
    const unbooked =
      Math.round(
        (taxable -
          tds +
          gst -
          Number(invoice.advanceSettledAmount ?? 0) -
          Number(invoice.bookedTotal ?? 0)) *
          100,
      ) / 100;

    if (unbooked <= 0) {
      throw new BadRequestException(PAYMENT_REQUEST_ERRORS.INVOICE_FULLY_COVERED);
    }
    if (requested > unbooked + 0.01) {
      throw new BadRequestException(
        PAYMENT_REQUEST_ERRORS.EXCEEDS_UNBOOKED.replace(/\{amount\}/g, formatInr(unbooked)).replace(
          '{requested}',
          formatInr(requested),
        ),
      );
    }
  }

  private assertPending(pr: PaymentRequestEntity, template: string): void {
    if (pr.status !== PAYMENT_REQUEST_STATUS.PENDING) {
      throw new BadRequestException(template.replace('{status}', pr.status));
    }
  }

  /**
   * Approve a request (optionally adjusting the amount). Creates a book_payment for the approved
   * amount against the invoice — this is what surfaces in the payment sheet.
   */
  async approve(id: string, dto: ApprovePaymentRequestDto, approvedBy: string) {
    const pr = await this.findActive(id);
    if (pr.status !== PAYMENT_REQUEST_STATUS.PENDING) {
      throw new BadRequestException(PAYMENT_REQUEST_ERRORS.NOT_PENDING);
    }
    const approvedAmount = dto.approvedAmount ?? Number(pr.requestedAmount);

    // The approver's note wins, but fall back to the reason the request was raised with so the
    // book payment still carries some context. `remarks` is optional on approval and the UI does
    // not currently send it, so without this fallback every book payment created from a request
    // was stored with remarks = null and the requester's reason was lost at the handover.
    const remarks = dto.remarks?.trim() || pr.reason?.trim() || undefined;

    // Book payment (its own validation: invoice approved, PO ceiling, etc.) — the amount that
    // reaches the vendor. bookingDate = today.
    const bookingDate = new Date().toISOString().slice(0, 10);
    const bp: { id: string } = await this.bookPaymentService.create(
      {
        invoiceId: pr.invoiceId,
        bookingDate,
        transferAmount: approvedAmount,
        remarks,
      } as any,
      approvedBy,
    );

    await this.repo.update(
      { id },
      {
        status: PAYMENT_REQUEST_STATUS.APPROVED,
        approvedAmount,
        bookPaymentId: bp?.id ?? null,
        approvalBy: approvedBy,
        approvalAt: new Date(),
        updatedBy: approvedBy,
      },
    );
    return { message: PAYMENT_REQUEST_RESPONSES.APPROVED, bookPaymentId: bp?.id ?? null };
  }

  async reject(id: string, dto: RejectPaymentRequestDto, rejectedBy: string) {
    const pr = await this.findActive(id);
    if (pr.status !== PAYMENT_REQUEST_STATUS.PENDING) {
      throw new BadRequestException(PAYMENT_REQUEST_ERRORS.NOT_PENDING);
    }
    await this.repo.update(
      { id },
      {
        status: PAYMENT_REQUEST_STATUS.REJECTED,
        rejectionReason: dto.reason,
        approvalBy: rejectedBy,
        approvalAt: new Date(),
        updatedBy: rejectedBy,
      },
    );
    return { message: PAYMENT_REQUEST_RESPONSES.REJECTED };
  }

  private readonly listRelations = [
    'site',
    'site.company',
    'po',
    'invoice',
    'invoice.contractor',
    'invoice.vendor',
    'createdByUser',
    'approvalByUser',
  ] as const;

  private readonly detailRelations = [...this.listRelations, 'updatedByUser'] as const;

  private formatDateOnly(value?: Date | string | null): string | null {
    if (!value) return null;
    return new Date(value).toISOString().split('T')[0];
  }

  /** Slim list/detail shape aligned with other financial doc APIs + FE schemas. */
  private mapRecord(r: PaymentRequestEntity, opts?: { includeUpdatedBy?: boolean }) {
    return {
      id: r.id,
      invoiceId: r.invoiceId,
      siteId: r.siteId,
      poId: r.poId,
      requestedAmount: r.requestedAmount,
      approvedAmount: r.approvedAmount,
      status: r.status,
      reason: r.reason,
      rejectionReason: r.rejectionReason,
      bookPaymentId: r.bookPaymentId,
      approvalAt: r.approvalAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      createdBy: r.createdBy,
      createdByUser: formatUser(r.createdByUser),
      approvalByUser: formatUser(r.approvalByUser),
      ...(opts?.includeUpdatedBy ? { updatedByUser: formatUser(r.updatedByUser) } : {}),
      site: r.site
        ? {
            name: r.site.name,
            city: r.site.city,
            state: r.site.state,
            company: r.site.company ? { name: r.site.company.name } : null,
          }
        : null,
      vendor: r.invoice?.vendor
        ? {
            name: r.invoice.vendor.name,
            city: r.invoice.vendor.city,
            state: r.invoice.vendor.state,
          }
        : null,
      contractor: r.invoice?.contractor
        ? {
            name: r.invoice.contractor.name,
            city: r.invoice.contractor.city,
            state: r.invoice.contractor.state,
          }
        : null,
      po: r.po
        ? {
            poNumber: r.po.poNumber,
            poDate: this.formatDateOnly(r.po.poDate),
            taxableAmount: r.po.taxableAmount,
            gstAmount: r.po.gstAmount,
            totalAmount: r.po.totalAmount,
          }
        : null,
      invoice: r.invoice
        ? {
            id: r.invoice.id,
            invoiceNumber: r.invoice.invoiceNumber,
            invoiceDate: this.formatDateOnly(r.invoice.invoiceDate),
            taxableAmount: r.invoice.taxableAmount,
            gstAmount: r.invoice.gstAmount,
            tdsAmount: r.invoice.tdsAmount,
            totalAmount: r.invoice.totalAmount,
          }
        : null,
    };
  }

  async findAll(query: GetPaymentRequestDto, userId: string, activeRole?: string) {
    const {
      siteId,
      invoiceId,
      status,
      invoiceNumber,
      companyId,
      companyName,
      vendorId,
      vendorName,
      dateFrom,
      dateTo,
      page = 1,
      pageSize = 10,
    } = query;
    const where: any = { deletedAt: IsNull() };
    // The day a request was raised, in IST (createdAt is a timestamp).
    if (dateFrom || dateTo) {
      where.createdAt = Raw(
        (column) =>
          `(${column} AT TIME ZONE 'Asia/Kolkata')::date BETWEEN COALESCE(CAST(:dateFrom AS date), '-infinity'::date) AND COALESCE(CAST(:dateTo AS date), 'infinity'::date)`,
        { dateFrom: dateFrom ?? null, dateTo: dateTo ?? null },
      );
    }
    const siteIds = await resolveReadableSiteFilter(this.dataSource, userId, activeRole, siteId);
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) where.siteId = In(siteIds);
    if (invoiceId) where.invoiceId = invoiceId;
    if (status) where.status = status;

    // Every condition on a given relation has to be merged into one object — assigning
    // `where.invoice` twice would silently drop the first filter. `site` and `invoice` are
    // already in listRelations, so these reuse joins that were being made anyway.
    const siteWhere: Record<string, unknown> = {};
    if (companyId?.length) siteWhere.companyId = In(companyId);
    if (companyName) siteWhere.company = { name: ILike(`%${companyName}%`) };
    if (Object.keys(siteWhere).length) where.site = siteWhere;

    const invoiceWhere: Record<string, unknown> = {};
    if (vendorId?.length) invoiceWhere.vendorId = In(vendorId);
    if (vendorName) invoiceWhere.vendor = { name: ILike(`%${vendorName}%`) };
    if (Object.keys(invoiceWhere).length) where.invoice = invoiceWhere;
    // The list's own search (sent as `invoiceNumber`): the invoice number or the PO number.
    const listWhere = withListSearch(where, invoiceNumber, [
      ['invoice', 'invoiceNumber'],
      ['po', 'poNumber'],
    ]);

    const [records, totalRecords] = await Promise.all([
      this.repo.find({
        where: listWhere,
        order: { createdAt: 'DESC' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: [...this.listRelations],
      }),
      this.repo.count({ where: listWhere }),
    ]);
    return {
      records: records.map((r) => this.mapRecord(r)),
      totalRecords,
    };
  }

  async findById(id: string) {
    const pr = await this.repo.findOne({
      where: { id, deletedAt: IsNull() },
      relations: [...this.detailRelations],
    });
    if (!pr) throw new NotFoundException(PAYMENT_REQUEST_ERRORS.NOT_FOUND);
    return this.mapRecord(pr, { includeUpdatedBy: true });
  }

  private async findActive(id: string): Promise<PaymentRequestEntity> {
    const pr = await this.repo.findOne({ where: { id, deletedAt: IsNull() } });
    if (!pr) throw new NotFoundException(PAYMENT_REQUEST_ERRORS.NOT_FOUND);
    return pr;
  }
}
