import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import {
  DataSource,
  EntityManager,
  IsNull,
  ILike,
  In,
  Between,
  MoreThanOrEqual,
  LessThanOrEqual,
} from 'typeorm';
import { BookPaymentRepository } from './book-payment.repository';
import { BookPaymentEntity } from './entities/book-payment.entity';
import {
  CreateBookPaymentDto,
  UpdateBookPaymentDto,
  GetBookPaymentDto,
  GetVendorListQueryDto,
  VendorListResponseDto,
  BookPaymentDropdownQueryDto,
} from './dto';
import { buildVendorListQuery } from './queries/book-payment.queries';
import { BOOK_PAYMENT_ERRORS, BOOK_PAYMENT_RESPONSES } from './constants/book-payment.constants';
import { formatUser } from 'src/modules/common/financials/user-format.helper';
import { resolveReadableSiteFilter } from 'src/modules/common/financials/site-access.helper';
import { SiteInvoiceEntity } from 'src/modules/site-invoices/entities/site-invoice.entity';
import {
  BOOK_PAYMENT_DROPDOWN,
  BookPaymentSourceType,
  PaymentTypeFilter,
} from './constants/book-payment.constants';
import { partyNameSql } from 'src/modules/common/financials/party-name.helper';
import { buildListOrder } from 'src/modules/common/financials/list-order.helper';
import { withListSearch } from 'src/modules/common/financials/list-search.helper';

/** The booking source each "payment type" filter value stands for. */
const BOOKING_SOURCE_BY_PAYMENT_TYPE: Record<PaymentTypeFilter, BookPaymentSourceType> = {
  [PaymentTypeFilter.INVOICE]: BookPaymentSourceType.INVOICE,
  [PaymentTypeFilter.ADVANCE]: BookPaymentSourceType.ADVANCE,
  [PaymentTypeFilter.GST]: BookPaymentSourceType.GST_RELEASE,
};
import { PurchaseOrderService } from 'src/modules/purchase-orders/purchase-order.service';
import {
  PartyType,
  FinancialApprovalStatus,
  FINANCIAL_ERRORS,
} from 'src/modules/common/financials/financial.constants';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import { UnlockRequestDto } from 'src/modules/purchase-orders/dto/approval.dto';
import { formatInr, roundInr } from 'src/modules/common/financials/amount-format.helper';
import { AdvancePaymentEntity } from 'src/modules/advance-payments/entities/advance-payment.entity';

/**
 * A book payment rolls up onto an invoice only when it is invoice-backed. Advance-backed bookings
 * carry a null `invoiceId`, and `strictNullChecks` is off in this project, so the compiler will not
 * flag a null dereference — the guard has to be explicit rather than relying on types.
 */
function isInvoiceBacked(bp: Pick<BookPaymentEntity, 'sourceType' | 'invoiceId'>): boolean {
  return (
    bp.sourceType !== BookPaymentSourceType.ADVANCE &&
    bp.sourceType !== BookPaymentSourceType.GST_RELEASE &&
    !!bp.invoiceId
  );
}

/**
 * Held GST released to the vendor. It never moves invoice / PO bookedTotal (the ceiling on a held
 * invoice is taxable − TDS); the GST register entry points at it instead.
 */
function isGstRelease(bp: Pick<BookPaymentEntity, 'sourceType'>): boolean {
  return bp.sourceType === BookPaymentSourceType.GST_RELEASE;
}

/** Puts a GST entry back to "release pending" once its GST book payment is gone. */
async function clearGstBooking(bookPaymentId: string, em: EntityManager): Promise<void> {
  await em.query(
    `UPDATE gst_register_entries
        SET "gstBookPaymentId" = NULL, "updatedAt" = NOW()
      WHERE "gstBookPaymentId" = $1 AND "gstBankTransferId" IS NULL`,
    [bookPaymentId],
  );
}

/**
 * Parent chain the list and detail screens render as a breadcrumb.
 * Invoice bookings: invoice → JMC → PO. Advance bookings have no JMC, so the chain is
 * advance payment → PO. Site and company sit on the booking itself for both.
 */
const BOOK_PAYMENT_READ_RELATIONS = [
  'invoice',
  'invoice.jmc',
  'invoice.jmc.po',
  'advancePayment',
  'advancePayment.po',
  'site',
  'site.company',
  'vendor',
  'createdByUser',
  'updatedByUser',
  'approvalByUser',
  'unlockRequestedByUser',
];

@Injectable()
export class BookPaymentService {
  constructor(
    private readonly bookPaymentRepository: BookPaymentRepository,
    private readonly purchaseOrderService: PurchaseOrderService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Create a book payment — runs in a transaction with the invoice locked
   * to enforce the ceiling check (Σ booked ≤ invoice net payable).
   */
  async create(dto: CreateBookPaymentDto, createdBy: string) {
    if (dto.sourceType === BookPaymentSourceType.ADVANCE) {
      return await this.createFromAdvance(dto, createdBy);
    }
    if (dto.sourceType === BookPaymentSourceType.GST_RELEASE) {
      throw new BadRequestException(BOOK_PAYMENT_ERRORS.GST_RELEASE_ONLY_FROM_GST_SUMMARY);
    }

    return await this.dataSource.transaction(async (em) => {
      // Lock invoice + validate
      const invoice = await em
        .getRepository(SiteInvoiceEntity)
        .createQueryBuilder('inv')
        .setLock('pessimistic_write')
        .where('inv.id = :id', { id: dto.invoiceId })
        .andWhere('inv."deletedAt" IS NULL')
        .getOne();

      if (!invoice) throw new NotFoundException(BOOK_PAYMENT_ERRORS.INVOICE_NOT_FOUND);
      if (invoice.partyType !== PartyType.PURCHASE) {
        throw new BadRequestException(BOOK_PAYMENT_ERRORS.INVOICE_NOT_PURCHASE);
      }
      if (invoice.approvalStatus !== FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(BOOK_PAYMENT_ERRORS.INVOICE_NOT_APPROVED);
      }

      await this.assertNoUnsettledAdvance(invoice.poId, em);

      // Snapshot amounts from invoice (informational)
      const invoiceTaxable = Number(invoice.taxableAmount);
      const gstAmount = Number(invoice.gstAmount ?? 0);
      const gstPercentage = invoice.gstPercentage ?? null;

      // invoiceNetPayable: isGstHold=true → taxable−tds; isGstHold=false → taxable+gst−tds
      const invoiceNetPayable = invoice.isGstHold
        ? invoiceTaxable - Number(invoice.tdsAmount ?? 0)
        : invoiceTaxable + gstAmount - Number(invoice.tdsAmount ?? 0);

      // Ceiling: advances already paid to the vendor plus existing bookings must not exceed
      // invoiceNetPayable. Subtracting the advance is what stops the same work being paid twice —
      // once when the advance went out, and again as a booking against the full invoice.
      const advanceSettled = Number(invoice.advanceSettledAmount ?? 0);
      const existingBooked = await this.bookPaymentRepository.sumByInvoice(dto.invoiceId, em);
      const remaining = roundInr(invoiceNetPayable - advanceSettled - existingBooked);
      if (remaining <= 0) {
        throw new BadRequestException(
          BOOK_PAYMENT_ERRORS.INVOICE_FULLY_BOOKED.replace(
            '{netPayable}',
            formatInr(invoiceNetPayable),
          )
            .replace('{advance}', formatInr(advanceSettled))
            .replace('{booked}', formatInr(existingBooked)),
        );
      }

      const transferAmount = roundInr(Number(dto.transferAmount));
      if (transferAmount > remaining) {
        throw new BadRequestException(
          BOOK_PAYMENT_ERRORS.INVOICE_CEILING_EXCEEDED_DETAIL.replace(
            '{netPayable}',
            formatInr(invoiceNetPayable),
          )
            .replace('{advance}', formatInr(advanceSettled))
            .replace('{booked}', formatInr(existingBooked))
            .replace('{remaining}', formatInr(remaining))
            .replace('{requested}', formatInr(transferAmount)),
        );
      }

      // Each book payment books exactly what is transferred — no per-payment hold
      const paymentTotalAmount = transferAmount;

      // Auto-approved + auto-locked on creation.
      const created = await this.bookPaymentRepository.create(
        {
          invoiceId: invoice.id,
          siteId: invoice.siteId,
          vendorId: invoice.vendorId,
          poId: invoice.poId,
          bookingDate: new Date(dto.bookingDate),
          taxableAmount: invoiceTaxable,
          gstAmount,
          gstPercentage,
          paymentTotalAmount,
          paymentHoldAmount: 0,
          paymentHoldReason: dto.paymentHoldReason ?? null,
          remarks: dto.remarks ?? null,
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: createdBy,
          approvalAt: new Date(),
          isLocked: true,
          hasTransfer: false,
          createdBy,
        },
        em,
      );

      // Increment invoice.bookedTotal and PO.bookedTotal by transferAmount
      await em
        .getRepository(SiteInvoiceEntity)
        .update({ id: invoice.id }, { bookedTotal: () => `"bookedTotal" + ${transferAmount}` });

      await this.purchaseOrderService.adjustRollups(
        invoice.poId,
        { bookedTotal: transferAmount },
        em,
      );

      return { message: BOOK_PAYMENT_RESPONSES.CREATED, id: created.id };
    });
  }

  /**
   * Book a payment against an **advance** rather than an invoice.
   *
   * An advance is money owed to the vendor with no bill behind it, so there is no invoice to lock,
   * no net-payable to derive and no tax breakup — the booked figure is simply part of the advance.
   * `taxableAmount` carries the transferred amount so the payment-advice PDF, which reads that
   * column, still prints a sensible number.
   *
   * The ceiling is the advance's own amount less whatever is already booked against it.
   * `settledAmount` deliberately plays no part: settlement is invoices consuming the advance, while
   * booking is releasing the cash — two independent axes over the same money.
   *
   * Only `bookedTotal` on the PO moves. There is no invoice rollup to touch, and `paidTotal` stays
   * where it is until a bank transfer actually goes out, exactly as on the invoice path.
   */
  private async createFromAdvance(dto: CreateBookPaymentDto, createdBy: string) {
    return await this.dataSource.transaction(async (em) =>
      this.bookAdvanceWithin(em, {
        advancePaymentId: dto.advancePaymentId,
        transferAmount: Number(dto.transferAmount),
        bookingDate: new Date(dto.bookingDate),
        paymentHoldReason: dto.paymentHoldReason ?? null,
        remarks: dto.remarks ?? null,
        createdBy,
      }),
    );
  }

  /**
   * Refuses an invoice booking while any approved advance on the invoice's PO still has a balance.
   *
   * Without this, a vendor could be paid the full invoice by book payment + bank transfer while the
   * advance sat unsettled, i.e. paid twice for the same work. The advance must be settled against
   * the invoice first; settle caps at min(advance balance, invoice due), so after settling either
   * the advance is cleared (booking may go ahead) or the invoice is covered (nothing left to book).
   */
  private async assertNoUnsettledAdvance(poId: string | null, em: EntityManager): Promise<void> {
    if (!poId) return;

    const rows: { advanceNumber: string; balance: string }[] = await em.query(
      `SELECT ap."advanceNumber", ap.amount - ap."settledAmount" AS balance
         FROM advance_payments ap
        WHERE ap."poId" = $1
          AND ap."partyType" = 'PURCHASE'
          AND ap."deletedAt" IS NULL
          AND ap."approvalStatus" = $2
          AND ap.amount - ap."settledAmount" > 0
        ORDER BY ap."advanceDate" ASC, ap."createdAt" ASC`,
      [poId, FinancialApprovalStatus.APPROVED],
    );
    if (rows.length === 0) return;

    const balance = roundInr(rows.reduce((sum, r) => sum + Number(r.balance), 0));
    throw new BadRequestException(
      BOOK_PAYMENT_ERRORS.PO_HAS_UNSETTLED_ADVANCE.replace('{balance}', formatInr(balance)).replace(
        '{advances}',
        rows.map((r) => r.advanceNumber).join(', '),
      ),
    );
  }

  /** Total already booked against an advance, ignoring rejected rows. */
  async sumBookedForAdvance(advancePaymentId: string, em?: EntityManager): Promise<number> {
    return await this.bookPaymentRepository.sumByAdvance(advancePaymentId, em);
  }

  /**
   * Books an advance inside a transaction the caller already owns.
   *
   * Split out of `createFromAdvance` so advance *approval* can create the booking in the very same
   * transaction it approves in. An approval that marks money payable but fails to create the
   * payable row — or a booking that survives a rolled-back approval — is worse than neither.
   */
  async bookAdvanceWithin(
    em: EntityManager,
    params: {
      advancePaymentId: string;
      transferAmount: number;
      bookingDate: Date;
      paymentHoldReason?: string | null;
      remarks?: string | null;
      createdBy: string;
    },
  ) {
    const dto = {
      advancePaymentId: params.advancePaymentId,
      transferAmount: params.transferAmount,
      bookingDate: params.bookingDate,
      paymentHoldReason: params.paymentHoldReason ?? null,
      remarks: params.remarks ?? null,
    };
    const createdBy = params.createdBy;

    {
      const advance = await em
        .getRepository(AdvancePaymentEntity)
        .createQueryBuilder('ap')
        .setLock('pessimistic_write')
        .where('ap.id = :id', { id: dto.advancePaymentId })
        .andWhere('ap."deletedAt" IS NULL')
        .getOne();

      if (!advance) throw new NotFoundException(BOOK_PAYMENT_ERRORS.ADVANCE_NOT_FOUND);
      if (advance.partyType !== PartyType.PURCHASE) {
        throw new BadRequestException(BOOK_PAYMENT_ERRORS.ADVANCE_NOT_VENDOR);
      }
      if (advance.approvalStatus !== FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(BOOK_PAYMENT_ERRORS.ADVANCE_NOT_APPROVED);
      }

      const advanceAmount = Number(advance.amount);
      const existingBooked = await this.bookPaymentRepository.sumByAdvance(advance.id, em);
      const remaining = roundInr(advanceAmount - existingBooked);
      if (remaining <= 0) {
        throw new BadRequestException(
          BOOK_PAYMENT_ERRORS.ADVANCE_FULLY_BOOKED.replace('{advanceNumber}', advance.advanceNumber)
            .replace('{amount}', formatInr(advanceAmount))
            .replace('{booked}', formatInr(existingBooked)),
        );
      }

      const transferAmount = roundInr(Number(dto.transferAmount));
      if (transferAmount > remaining) {
        throw new BadRequestException(
          BOOK_PAYMENT_ERRORS.ADVANCE_CEILING_EXCEEDED.replace(
            '{advanceNumber}',
            advance.advanceNumber,
          )
            .replace('{amount}', formatInr(advanceAmount))
            .replace('{booked}', formatInr(existingBooked))
            .replace('{remaining}', formatInr(remaining))
            .replace('{requested}', formatInr(transferAmount)),
        );
      }

      const created = await this.bookPaymentRepository.create(
        {
          sourceType: BookPaymentSourceType.ADVANCE,
          advancePaymentId: advance.id,
          invoiceId: null,
          siteId: advance.siteId,
          vendorId: advance.vendorId,
          poId: advance.poId,
          bookingDate: new Date(dto.bookingDate),
          taxableAmount: transferAmount,
          gstAmount: 0,
          gstPercentage: null,
          paymentTotalAmount: transferAmount,
          paymentHoldAmount: 0,
          paymentHoldReason: dto.paymentHoldReason ?? null,
          remarks: dto.remarks ?? null,
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: createdBy,
          approvalAt: new Date(),
          isLocked: true,
          hasTransfer: false,
          createdBy,
        } as Partial<BookPaymentEntity>,
        em,
      );

      // Freezes the advance against edit and delete — the money has started moving.
      await em
        .getRepository(AdvancePaymentEntity)
        .update({ id: advance.id }, { hasBookPayment: true });

      await this.purchaseOrderService.adjustRollups(
        advance.poId,
        { bookedTotal: transferAmount },
        em,
      );

      return { message: BOOK_PAYMENT_RESPONSES.CREATED, id: created.id };
    }
  }

  /**
   * Books the release of an invoice's held GST to its vendor, inside the GST service's
   * transaction. The GST service has already checked the entry (held, verified in GSTR-2B, not
   * booked or settled). The booking carries only the GST — taxable 0, no TDS — and stays out of
   * the invoice / PO bookedTotal. It then goes to the payment sheet / bank transfer like any
   * other book payment; the transfer marks the GST entry released.
   */
  async bookGstReleaseWithin(
    em: EntityManager,
    params: {
      invoiceId: string;
      gstAmount: number;
      bookingDate: Date;
      remarks?: string | null;
      createdBy: string;
    },
  ): Promise<BookPaymentEntity> {
    const invoice = await em
      .getRepository(SiteInvoiceEntity)
      .findOne({ where: { id: params.invoiceId, deletedAt: IsNull() } });
    if (!invoice) throw new NotFoundException(BOOK_PAYMENT_ERRORS.INVOICE_NOT_FOUND);
    if (invoice.partyType !== PartyType.PURCHASE) {
      throw new BadRequestException(BOOK_PAYMENT_ERRORS.INVOICE_NOT_PURCHASE);
    }
    if (invoice.approvalStatus !== FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(BOOK_PAYMENT_ERRORS.INVOICE_NOT_APPROVED);
    }

    const gstAmount = Number(Number(params.gstAmount).toFixed(2));
    return await this.bookPaymentRepository.create(
      {
        sourceType: BookPaymentSourceType.GST_RELEASE,
        invoiceId: invoice.id,
        advancePaymentId: null,
        siteId: invoice.siteId,
        vendorId: invoice.vendorId,
        poId: invoice.poId,
        bookingDate: params.bookingDate,
        taxableAmount: 0,
        gstAmount,
        gstPercentage: invoice.gstPercentage ?? null,
        paymentTotalAmount: gstAmount,
        paymentHoldAmount: 0,
        paymentHoldReason: null,
        remarks: params.remarks ?? null,
        approvalStatus: FinancialApprovalStatus.APPROVED,
        approvalBy: params.createdBy,
        approvalAt: new Date(),
        isLocked: true,
        hasTransfer: false,
        createdBy: params.createdBy,
      } as Partial<BookPaymentEntity>,
      em,
    );
  }

  /**
   * Clears `hasBookPayment` once the last booking against an advance is gone, so an advance booked
   * by mistake becomes editable again instead of being frozen forever.
   */
  private async refreshAdvanceBookedFlag(
    advancePaymentId: string,
    em: EntityManager,
  ): Promise<void> {
    const remainingBookings = await this.bookPaymentRepository.sumByAdvance(advancePaymentId, em);
    if (remainingBookings <= 0) {
      await em
        .getRepository(AdvancePaymentEntity)
        .update({ id: advancePaymentId }, { hasBookPayment: false });
    }
  }

  async findAll(query: GetBookPaymentDto, userId: string, activeRole?: string) {
    const {
      invoiceId,
      companyId,
      siteId,
      vendorId,
      poId,
      dateFrom,
      dateTo,
      search,
      poNumber,
      invoiceNumber,
      paymentType,
      hasTransfer,
      sortField = DefaultPaginationValues.SORT_FIELD,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    const where: any = { deletedAt: IsNull() };
    if (invoiceId) where.invoiceId = invoiceId;
    if (paymentType) where.sourceType = BOOKING_SOURCE_BY_PAYMENT_TYPE[paymentType];
    if (hasTransfer !== undefined) where.hasTransfer = hasTransfer;
    if (companyId?.length) where.site = { companyId: In(companyId) };
    const siteIds = await resolveReadableSiteFilter(this.dataSource, userId, activeRole, siteId);
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) where.siteId = In(siteIds);
    if (vendorId?.length) where.vendorId = In(vendorId);
    if (poId) where.poId = poId;
    if (dateFrom && dateTo) where.bookingDate = Between(dateFrom, dateTo);
    else if (dateFrom) where.bookingDate = MoreThanOrEqual(dateFrom);
    else if (dateTo) where.bookingDate = LessThanOrEqual(dateTo);
    if (search) where.remarks = ILike(`%${search}%`);
    // Invoice-backed bookings reach the PO through invoice → JMC → PO, advance bookings through
    // advance → PO, so both the PO filter and the number search are an OR of the two routes
    // (TypeORM: an array of where-objects). The number search (`invoiceNumber`, the list's own
    // box) matches the invoice, its JMC and its PO, or the advance and its PO.
    let finalWhere: any = where;
    if (invoiceNumber || poNumber) {
      const po = poNumber ? { poNumber: ILike(`%${poNumber}%`) } : undefined;
      const viaInvoice = po ? { ...where, invoice: { jmc: { po } } } : where;
      const viaAdvance = po ? { ...where, advancePayment: { po } } : where;
      finalWhere = invoiceNumber
        ? [
            withListSearch(viaInvoice, invoiceNumber, [
              ['invoice', 'invoiceNumber'],
              ['invoice', 'jmc', 'jmcNumber'],
              ['invoice', 'jmc', 'po', 'poNumber'],
            ]),
            withListSearch(viaAdvance, invoiceNumber, [
              ['advancePayment', 'advanceNumber'],
              ['advancePayment', 'po', 'poNumber'],
            ]),
          ].flat()
        : [viaInvoice, viaAdvance];
    }

    const [records, totalRecords] = await Promise.all([
      this.bookPaymentRepository.findAll({
        where: finalWhere,
        order: buildListOrder(sortField, sortOrder),
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: BOOK_PAYMENT_READ_RELATIONS,
      }),
      this.bookPaymentRepository.count({ where: finalWhere }),
    ]);

    return {
      records: records.map((bp) => ({
        ...bp,
        createdByUser: formatUser(bp.createdByUser),
        updatedByUser: formatUser(bp.updatedByUser),
        approvalByUser: formatUser(bp.approvalByUser),
        unlockRequestedByUser: formatUser(bp.unlockRequestedByUser),
      })),
      totalRecords,
    };
  }

  async findById(id: string) {
    const bp = await this.bookPaymentRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: BOOK_PAYMENT_READ_RELATIONS,
    });
    if (!bp) throw new NotFoundException(BOOK_PAYMENT_ERRORS.NOT_FOUND);
    return {
      ...bp,
      createdByUser: formatUser(bp.createdByUser),
      updatedByUser: formatUser(bp.updatedByUser),
      approvalByUser: formatUser(bp.approvalByUser),
      unlockRequestedByUser: formatUser(bp.unlockRequestedByUser),
    };
  }

  async update(id: string, dto: UpdateBookPaymentDto, updatedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const bp = await this.bookPaymentRepository.findOneForUpdate(id, em);
      if (!bp) throw new NotFoundException(BOOK_PAYMENT_ERRORS.NOT_FOUND);

      // Must be unlocked first (via the unlock workflow) before it can be edited.
      if (bp.isLocked) {
        throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_EDIT_LOCKED);
      }
      if (bp.hasTransfer) {
        throw new BadRequestException(BOOK_PAYMENT_ERRORS.CANNOT_UPDATE_HAS_TRANSFER);
      }

      // A GST release always books the full held GST of its invoice — only date / remarks change.
      if (isGstRelease(bp) && dto.transferAmount !== undefined) {
        if (Number(dto.transferAmount) !== Number(bp.paymentTotalAmount)) {
          throw new BadRequestException(BOOK_PAYMENT_ERRORS.GST_RELEASE_AMOUNT_NOT_EDITABLE);
        }
        dto = { ...dto, transferAmount: undefined };
      }

      if (dto.transferAmount !== undefined) {
        const newTransferAmount = Number(dto.transferAmount);
        const oldTransferAmount = Number(bp.paymentTotalAmount);

        // The ceiling re-check below reads the source invoice, so it only applies to invoice-backed
        // bookings. An advance-backed one is capped by its advance, not an invoice, and reaching
        // here with a null invoiceId would fetch nothing and then dereference null.
        if (!isInvoiceBacked(bp)) {
          throw new BadRequestException(BOOK_PAYMENT_ERRORS.ADVANCE_BACKED_AMOUNT_NOT_EDITABLE);
        }

        // Re-check ceiling: remove old amount, add new amount
        const invoice = await em
          .getRepository(SiteInvoiceEntity)
          .createQueryBuilder('inv')
          .setLock('pessimistic_write')
          .where('inv.id = :id', { id: bp.invoiceId })
          .andWhere('inv."deletedAt" IS NULL')
          .getOne();
        if (!invoice) throw new NotFoundException(BOOK_PAYMENT_ERRORS.INVOICE_NOT_FOUND);

        const invoiceTaxable = Number(invoice.taxableAmount);
        const invoiceNetPayable = invoice.isGstHold
          ? invoiceTaxable - Number(invoice.tdsAmount ?? 0)
          : invoiceTaxable + Number(invoice.gstAmount ?? 0) - Number(invoice.tdsAmount ?? 0);

        // Same advance subtraction as create() — an edit must not be able to reach a total the
        // original booking was refused for.
        const advanceSettled = Number(invoice.advanceSettledAmount ?? 0);
        const existingBooked = await this.bookPaymentRepository.sumByInvoice(bp.invoiceId, em);
        const adjustedBooked = existingBooked - oldTransferAmount + newTransferAmount;
        if (roundInr(adjustedBooked + advanceSettled) > roundInr(invoiceNetPayable)) {
          // Other bookings only: this payment's old amount is being replaced by the new one.
          const otherBooked = existingBooked - oldTransferAmount;
          throw new BadRequestException(
            BOOK_PAYMENT_ERRORS.INVOICE_CEILING_EXCEEDED_DETAIL.replace(
              '{netPayable}',
              formatInr(invoiceNetPayable),
            )
              .replace('{advance}', formatInr(advanceSettled))
              .replace('{booked}', formatInr(otherBooked))
              .replace(
                '{remaining}',
                formatInr(Math.max(0, roundInr(invoiceNetPayable - advanceSettled - otherBooked))),
              )
              .replace('{requested}', formatInr(newTransferAmount)),
          );
        }

        const delta = newTransferAmount - oldTransferAmount;
        // Raising the amount is new booking, so the same rule as create(): settle advances first.
        if (delta > 0) {
          await this.assertNoUnsettledAdvance(invoice.poId, em);
        }
        if (delta !== 0) {
          await em
            .getRepository(SiteInvoiceEntity)
            .update({ id: bp.invoiceId }, { bookedTotal: () => `"bookedTotal" + ${delta}` });
          await this.purchaseOrderService.adjustRollups(bp.poId, { bookedTotal: delta }, em);
        }

        await this.bookPaymentRepository.update(
          { id },
          {
            paymentTotalAmount: newTransferAmount,
            paymentHoldReason:
              dto.paymentHoldReason !== undefined ? dto.paymentHoldReason : bp.paymentHoldReason,
            bookingDate: dto.bookingDate ? new Date(dto.bookingDate) : undefined,
            remarks: dto.remarks !== undefined ? dto.remarks : bp.remarks,
            // Editing re-approves + re-locks (book payments are always auto-approved + locked).
            approvalStatus: FinancialApprovalStatus.APPROVED,
            approvalBy: updatedBy,
            approvalAt: new Date(),
            isLocked: true,
            updatedBy,
          } as Partial<BookPaymentEntity>,
          em,
        );
      } else {
        await this.bookPaymentRepository.update(
          { id },
          {
            paymentHoldReason:
              dto.paymentHoldReason !== undefined ? dto.paymentHoldReason : bp.paymentHoldReason,
            bookingDate: dto.bookingDate ? new Date(dto.bookingDate) : undefined,
            remarks: dto.remarks !== undefined ? dto.remarks : bp.remarks,
            approvalStatus: FinancialApprovalStatus.APPROVED,
            approvalBy: updatedBy,
            approvalAt: new Date(),
            isLocked: true,
            updatedBy,
          } as Partial<BookPaymentEntity>,
          em,
        );
      }

      return { message: BOOK_PAYMENT_RESPONSES.UPDATED };
    });
  }

  async remove(id: string, deletedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const bp = await this.bookPaymentRepository.findOneForUpdate(id, em);
      if (!bp) throw new NotFoundException(BOOK_PAYMENT_ERRORS.NOT_FOUND);

      // Must be unlocked first (via the unlock workflow) before it can be deleted.
      if (bp.isLocked) {
        throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_EDIT_LOCKED);
      }
      if (bp.hasTransfer) {
        throw new BadRequestException(BOOK_PAYMENT_ERRORS.CANNOT_DELETE_HAS_TRANSFER);
      }

      // Reverse the booked amount that was added at create time
      const effectiveAmount = Number(bp.paymentTotalAmount);
      // Only invoice-backed bookings roll up onto an invoice — an advance-backed one has no
      // invoiceId, and updating by a null id would silently match nothing.
      if (isInvoiceBacked(bp)) {
        await em
          .getRepository(SiteInvoiceEntity)
          .update(
            { id: bp.invoiceId },
            { bookedTotal: () => `"bookedTotal" - ${effectiveAmount}` },
          );
      }
      if (isGstRelease(bp)) {
        // Never added to bookedTotal — the GST entry just goes back to "release pending".
        await clearGstBooking(bp.id, em);
      } else {
        await this.purchaseOrderService.adjustRollups(
          bp.poId,
          { bookedTotal: -effectiveAmount },
          em,
        );
      }

      await this.bookPaymentRepository.update({ id }, { deletedBy }, em);
      await this.bookPaymentRepository.softDelete({ id }, em);

      // Deleted last booking on an advance → the advance is editable again.
      if (bp.advancePaymentId) {
        await this.refreshAdvanceBookedFlag(bp.advancePaymentId, em);
      }

      return { message: BOOK_PAYMENT_RESPONSES.DELETED };
    });
  }

  async approve(id: string, approvedBy: string) {
    const bp = await this.bookPaymentRepository.findOne({
      where: { id, deletedAt: IsNull() },
    });
    if (!bp) throw new NotFoundException(BOOK_PAYMENT_ERRORS.NOT_FOUND);
    if (bp.approvalStatus === FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(BOOK_PAYMENT_ERRORS.ALREADY_APPROVED);
    }
    // Rejection is terminal — a rejected doc is locked and cannot be resurrected.
    if (bp.approvalStatus === FinancialApprovalStatus.REJECTED) {
      throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_APPROVE_REJECTED);
    }
    await this.bookPaymentRepository.update({ id }, {
      approvalStatus: FinancialApprovalStatus.APPROVED,
      approvalBy: approvedBy,
      approvalAt: new Date(),
      isLocked: true, // approved ⇒ locked (e.g. re-approving after an unlock)
      updatedBy: approvedBy,
    } as Partial<BookPaymentEntity>);
    return { message: BOOK_PAYMENT_RESPONSES.APPROVED };
  }

  async reject(id: string, rejectedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const bp = await this.bookPaymentRepository.findOneForUpdate(id, em);
      if (!bp) throw new NotFoundException(BOOK_PAYMENT_ERRORS.NOT_FOUND);
      if (bp.approvalStatus === FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(BOOK_PAYMENT_ERRORS.CANNOT_REJECT_APPROVED);
      }

      // Reverse bookedTotal that was incremented on create. Advance-backed bookings have no
      // invoice to reverse against — only the PO rollup applies to them.
      const effectiveAmount = Number(bp.paymentTotalAmount);
      if (isInvoiceBacked(bp)) {
        await em
          .getRepository(SiteInvoiceEntity)
          .update(
            { id: bp.invoiceId },
            { bookedTotal: () => `"bookedTotal" - ${effectiveAmount}` },
          );
      }
      if (isGstRelease(bp)) {
        await clearGstBooking(bp.id, em);
      } else {
        await this.purchaseOrderService.adjustRollups(
          bp.poId,
          { bookedTotal: -effectiveAmount },
          em,
        );
      }

      await this.bookPaymentRepository.update(
        { id },
        {
          approvalStatus: FinancialApprovalStatus.REJECTED,
          approvalBy: rejectedBy,
          approvalAt: new Date(),
          isLocked: true, // terminal — rejected docs stay locked
          updatedBy: rejectedBy,
        } as Partial<BookPaymentEntity>,
        em,
      );

      // Rejected after the status update, so sumByAdvance (which skips REJECTED) sees the new
      // state and can clear the flag when this was the only booking.
      if (bp.advancePaymentId) {
        await this.refreshAdvanceBookedFlag(bp.advancePaymentId, em);
      }

      return { message: BOOK_PAYMENT_RESPONSES.REJECTED };
    });
  }

  // ── Unlock workflow (JMC-style) ───────────────────────────────────────────

  async requestUnlock(id: string, dto: UnlockRequestDto, requestedBy: string) {
    const bp = await this.findActiveById(id);
    if (bp.hasTransfer) {
      throw new BadRequestException(BOOK_PAYMENT_ERRORS.CANNOT_UNLOCK_HAS_TRANSFER);
    }
    if (!bp.isLocked || bp.approvalStatus !== FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(BOOK_PAYMENT_ERRORS.ONLY_APPROVED_LOCKED_CAN_REQUEST_UNLOCK);
    }
    await this.bookPaymentRepository.update({ id }, {
      unlockRequestedAt: new Date(),
      unlockRequestedBy: requestedBy,
      unlockReason: dto.reason,
      updatedBy: requestedBy,
    } as Partial<BookPaymentEntity>);
    return { message: BOOK_PAYMENT_RESPONSES.UNLOCK_REQUESTED };
  }

  async grantUnlock(id: string, grantedBy: string) {
    const bp = await this.findActiveById(id);
    if (!bp.unlockRequestedAt) {
      throw new BadRequestException(FINANCIAL_ERRORS.UNLOCK_NOT_REQUESTED);
    }
    // A transfer must never exist here (blocked at request time), but re-check defensively.
    if (bp.hasTransfer) {
      throw new BadRequestException(BOOK_PAYMENT_ERRORS.CANNOT_UNLOCK_HAS_TRANSFER);
    }
    // NOTE: bookedTotal is intentionally NOT reversed — it is tied to the row existing
    // (added at create, reversed only on reject/delete), not to approval state. The
    // booking stays live through APPROVED→PENDING; a subsequent edit re-adjusts by delta.
    await this.bookPaymentRepository.update({ id }, {
      approvalStatus: FinancialApprovalStatus.PENDING,
      approvalBy: null,
      approvalAt: null,
      isLocked: false,
      unlockRequestedAt: null,
      unlockRequestedBy: null,
      unlockReason: null,
      updatedBy: grantedBy,
    } as Partial<BookPaymentEntity>);
    return { message: BOOK_PAYMENT_RESPONSES.UNLOCK_GRANTED };
  }

  async rejectUnlock(id: string, rejectedBy: string) {
    const bp = await this.findActiveById(id);
    if (!bp.unlockRequestedAt) {
      throw new BadRequestException(FINANCIAL_ERRORS.UNLOCK_REJECT_NO_REQUEST);
    }
    await this.bookPaymentRepository.update({ id }, {
      unlockRequestedAt: null,
      unlockRequestedBy: null,
      unlockReason: null,
      updatedBy: rejectedBy,
    } as Partial<BookPaymentEntity>);
    return { message: BOOK_PAYMENT_RESPONSES.UNLOCK_REJECTED };
  }

  private async findActiveById(id: string): Promise<BookPaymentEntity> {
    const bp = await this.bookPaymentRepository.findOne({ where: { id, deletedAt: IsNull() } });
    if (!bp) throw new NotFoundException(BOOK_PAYMENT_ERRORS.NOT_FOUND);
    return bp;
  }

  // ── Service methods exposed for downstream modules (proper service-to-service communication) ────────────

  /**
   * Lock a book payment row inside a transaction for bank transfer validation.
   * Used by BankTransferService.
   */
  async findOneForUpdate(
    id: string,
    em: import('typeorm').EntityManager,
  ): Promise<BookPaymentEntity | null> {
    return await this.bookPaymentRepository.findOneForUpdate(id, em);
  }

  /**
   * Mark a book payment as having a bank transfer.
   * Used by BankTransferService.
   */
  async markHasTransfer(
    id: string,
    hasTransfer: boolean,
    em: import('typeorm').EntityManager,
  ): Promise<void> {
    await this.bookPaymentRepository.update({ id }, { hasTransfer }, em);
  }

  /**
   * Dropdown endpoint — Book Payments with eligibility flags for PURCHASE Bank Transfer creation.
   *   • invoiceId                → that invoice's bookings (original behaviour)
   *   • siteId + paymentType     → the project's bookings of that type. Advance bookings have no
   *                                invoice and GST releases sit outside it, so this is how a
   *                                transfer reaches them.
   * Eligible only when approved and not yet transferred (1 BookPayment = 1 BankTransfer).
   */
  async getDropdown(query: BookPaymentDropdownQueryDto) {
    const { invoiceId, siteId, paymentType } = query;
    const where: string[] = ['bp."deletedAt" IS NULL'];
    const params: unknown[] = [];
    if (invoiceId) {
      params.push(invoiceId);
      where.push(`bp."invoiceId" = $${params.length}`);
    } else if (siteId && paymentType) {
      params.push(siteId);
      where.push(`bp."siteId" = $${params.length}`);
    } else {
      throw new BadRequestException(BOOK_PAYMENT_ERRORS.DROPDOWN_FILTER_REQUIRED);
    }
    if (paymentType) {
      params.push(BOOKING_SOURCE_BY_PAYMENT_TYPE[paymentType]);
      where.push(`bp."sourceType" = $${params.length}`);
    }

    const rows = await this.dataSource.query(
      `
      SELECT
        bp.id,
        bp."sourceType",
        bp."paymentTotalAmount",
        bp."taxableAmount",
        bp."gstAmount",
        bp."paymentHoldAmount",
        to_char(bp."bookingDate", 'YYYY-MM-DD') AS "bookingDate",
        bp."hasTransfer",
        bp."approvalStatus",
        inv."invoiceNumber",
        ap."advanceNumber",
        ${partyNameSql('v')} AS "vendorName"
      FROM book_payments bp
      LEFT JOIN site_invoices inv ON inv.id = bp."invoiceId"
      LEFT JOIN advance_payments ap ON ap.id = bp."advancePaymentId"
      LEFT JOIN vendors v ON v.id = bp."vendorId"
      WHERE ${where.join(' AND ')}
      ORDER BY bp."createdAt" DESC
`,
      params,
    );

    return {
      records: rows.map((r: any) => {
        const reason = r.hasTransfer
          ? BOOK_PAYMENT_DROPDOWN.REASON_HAS_TRANSFER
          : r.approvalStatus !== 'APPROVED'
          ? BOOK_PAYMENT_DROPDOWN.REASON_NOT_APPROVED
          : null;
        return {
          id: r.id,
          label: this.dropdownLabel(r),
          eligible: reason === null,
          reason,
          meta: {
            sourceType: r.sourceType,
            paymentTotalAmount: Number(r.paymentTotalAmount),
            taxableAmount: Number(r.taxableAmount),
            gstAmount: Number(r.gstAmount),
            paymentHoldAmount: Number(r.paymentHoldAmount ?? 0),
            expectedTransferAmount: Number(r.paymentTotalAmount) - Number(r.paymentHoldAmount ?? 0),
            bookingDate: r.bookingDate,
            hasTransfer: r.hasTransfer,
            approvalStatus: r.approvalStatus,
            invoiceNumber: r.invoiceNumber ?? null,
            advanceNumber: r.advanceNumber ?? null,
            vendorName: r.vendorName ?? null,
          },
        };
      }),
    };
  }

  /** e.g. "GST Release · INV-104 · ₹18,000 — 12/11/2026"; an invoice booking keeps the short form. */
  private dropdownLabel(r: any): string {
    const amountAndDate = `₹${Number(r.paymentTotalAmount).toLocaleString('en-IN')} — ${
      r.bookingDate ? r.bookingDate.split('-').reverse().join('/') : ''
    }`;
    if (r.sourceType === BookPaymentSourceType.INVOICE) return amountAndDate;
    const reference =
      r.sourceType === BookPaymentSourceType.ADVANCE ? r.advanceNumber : r.invoiceNumber;
    return [
      BOOK_PAYMENT_DROPDOWN.SOURCE_LABEL[r.sourceType] ?? r.sourceType,
      reference,
      r.vendorName,
      amountAndDate,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  async getVendorList(query: GetVendorListQueryDto): Promise<VendorListResponseDto> {
    const {
      countQuery,
      countParams,
      vendorIdsQuery,
      vendorIdsParams,
      bookPaymentDetailQuery,
      unbookedInvoiceDetailQuery,
      bookPaymentSummaryQuery,
      bookPaymentSummaryParams,
      unbookedInvoiceSummaryQuery,
      unbookedInvoiceSummaryParams,
    } = buildVendorListQuery(query);

    const [vendorIdRows, [{ total }], [bpSummaryRow], [invSummaryRow]] = await Promise.all([
      this.bookPaymentRepository.executeRawQuery(vendorIdsQuery, vendorIdsParams),
      this.bookPaymentRepository.executeRawQuery(countQuery, countParams),
      this.bookPaymentRepository.executeRawQuery(bookPaymentSummaryQuery, bookPaymentSummaryParams),
      this.bookPaymentRepository.executeRawQuery(
        unbookedInvoiceSummaryQuery,
        unbookedInvoiceSummaryParams,
      ),
    ]);

    const totalRecords = Number(total);

    const summary = {
      totalVendors: totalRecords,
      totalBookPayments: Number(bpSummaryRow?.totalBookPayments ?? 0),
      totalTaxableAmount: Number(bpSummaryRow?.totalTaxableAmount ?? 0),
      totalGstAmount: Number(bpSummaryRow?.totalGstAmount ?? 0),
      totalTdsAmount: Number(bpSummaryRow?.totalTdsAmount ?? 0),
      totalNetPayableAmount: Number(bpSummaryRow?.totalNetPayableAmount ?? 0),
      totalPaymentAmount: Number(bpSummaryRow?.totalPaymentAmount ?? 0),
      totalHoldAmount: Number(bpSummaryRow?.totalHoldAmount ?? 0),
      totalUnbookedInvoices: Number(invSummaryRow?.totalUnbookedInvoices ?? 0),
      totalPendingToBook: Number(invSummaryRow?.totalPendingToBook ?? 0),
    };

    if (vendorIdRows.length === 0) {
      return { records: [], totalRecords, summary };
    }

    const pageVendorIds = vendorIdRows.map((r: any) => r.vendorId);

    // Pull this page's book payments and un-booked invoices in parallel.
    const [bpRows, invRows]: [any[], any[]] = await Promise.all([
      this.bookPaymentRepository.executeRawQuery(bookPaymentDetailQuery, [pageVendorIds]),
      this.bookPaymentRepository.executeRawQuery(unbookedInvoiceDetailQuery, [pageVendorIds]),
    ]);

    const bpMap = new Map<string, any[]>();
    for (const row of bpRows) {
      if (!bpMap.has(row.vendorId)) bpMap.set(row.vendorId, []);
      bpMap.get(row.vendorId)?.push(row);
    }
    const invMap = new Map<string, any[]>();
    for (const row of invRows) {
      if (!invMap.has(row.vendorId)) invMap.set(row.vendorId, []);
      invMap.get(row.vendorId)?.push(row);
    }

    const vendorFrom = (r: any) => ({
      id: r.vendorId,
      name: r.vendorName,
      city: r.vendorCity,
      state: r.vendorState,
      contactNumber: r.vendorContact,
      email: r.vendorEmail ?? null,
      bankDetails: {
        accountHolderName: r.vendorAccountHolderName ?? null,
        bankName: r.vendorBankName ?? null,
        accountNumber: r.vendorAccountNumber ?? null,
        ifscCode: r.vendorIfscCode ?? null,
      },
    });
    const displayNameOf = (r: any) =>
      [r.vendorName, r.siteName, r.companyName, r.siteCity, r.siteState]
        .filter(Boolean)
        .join(' | ');

    const records = pageVendorIds
      .filter((vid: string) => bpMap.has(vid) || invMap.has(vid))
      .map((vid: string) => {
        const bpVendorRows = bpMap.get(vid) ?? [];
        const invVendorRows = invMap.get(vid) ?? [];
        const vendor = vendorFrom(bpVendorRows[0] ?? invVendorRows[0]);

        const bookPayments = bpVendorRows.map((r) => {
          // A GST release carries only the held GST — no taxable, no TDS — so its net payable is
          // the GST itself.
          const isGstReleaseRow = r.sourceType === BookPaymentSourceType.GST_RELEASE;
          const tdsAmount =
            !isGstReleaseRow && r.invoiceTdsAmount !== null ? Number(r.invoiceTdsAmount) : 0;
          const isGstHold = r.invoiceIsGstHold === true;
          const netPayableAmount = isGstReleaseRow
            ? Number(r.paymentTotalAmount)
            : isGstHold
            ? Number(r.taxableAmount) - tdsAmount
            : Number(r.taxableAmount) + Number(r.gstAmount) - tdsAmount;
          const isAdvance = r.sourceType === BookPaymentSourceType.ADVANCE;
          return {
            id: r.bpId,
            bookingDate: r.bookingDate,
            taxableAmount: Number(r.taxableAmount),
            gstAmount: Number(r.gstAmount),
            gstPercentage: r.gstPercentage !== null ? Number(r.gstPercentage) : null,
            tdsAmount,
            isGstHold,
            netPayableAmount,
            paymentTotalAmount: Number(r.paymentTotalAmount),
            paymentHoldAmount: Number(r.paymentHoldAmount),
            paymentHoldReason: r.paymentHoldReason ?? null,
            remarks: r.remarks ?? null,
            approvalStatus: r.approvalStatus,
            hasTransfer: r.hasTransfer,
            sourceType: r.sourceType ?? BookPaymentSourceType.INVOICE,
            displayName: displayNameOf(r),
            // Invoice chain stops at the invoice; advance chain starts at the advance. The other
            // block stays null so the UI reads exactly one parent.
            invoice: isAdvance
              ? null
              : {
                  id: r.invoiceId,
                  invoiceNumber: r.invoiceNumber ?? null,
                  invoiceDate: r.invoiceDate ?? null,
                  totalAmount: r.invoiceTotalAmount !== null ? Number(r.invoiceTotalAmount) : null,
                  taxableAmount:
                    r.invoiceTaxableAmount !== null ? Number(r.invoiceTaxableAmount) : null,
                  gstAmount: r.invoiceGstAmount !== null ? Number(r.invoiceGstAmount) : null,
                  gstPercentage:
                    r.invoiceGstPercentage !== null ? Number(r.invoiceGstPercentage) : null,
                  tdsAmount: r.invoiceTdsAmount !== null ? Number(r.invoiceTdsAmount) : null,
                  isGstHold: r.invoiceIsGstHold,
                  netPayableAmount:
                    r.invoiceNetPayableAmount !== null ? Number(r.invoiceNetPayableAmount) : null,
                  bookedTotal: r.invoiceBookedTotal !== null ? Number(r.invoiceBookedTotal) : null,
                  pendingToBook:
                    r.invoicePendingToBook !== null ? Number(r.invoicePendingToBook) : null,
                  approvalStatus: r.invoiceApprovalStatus,
                },
            advance: isAdvance
              ? {
                  id: r.advancePaymentId,
                  advanceNumber: r.advanceNumber ?? null,
                  advanceDate: r.advanceDate ?? null,
                  amount: r.advanceAmount !== null ? Number(r.advanceAmount) : null,
                  settledAmount:
                    r.advanceSettledAmount !== null ? Number(r.advanceSettledAmount) : 0,
                }
              : null,
            jmc:
              !isAdvance && r.jmcId
                ? { id: r.jmcId, jmcNumber: r.jmcNumber, jmcDate: r.jmcDate }
                : null,
            po: r.poId
              ? {
                  id: r.poId,
                  poNumber: r.poNumber,
                  poDate: r.poDate,
                  totalAmount: Number(r.poTotalAmount),
                }
              : null,
            site: {
              id: r.siteId,
              name: r.siteName,
              city: r.siteCity ?? null,
              state: r.siteState ?? null,
            },
            company: { id: r.companyId, name: r.companyName },
          };
        });

        const unbookedInvoices = invVendorRows.map((r) => ({
          id: r.invoiceId,
          invoiceNumber: r.invoiceNumber ?? null,
          invoiceDate: r.invoiceDate ?? null,
          taxableAmount: Number(r.taxableAmount ?? 0),
          gstAmount: Number(r.gstAmount ?? 0),
          gstPercentage: r.gstPercentage !== null ? Number(r.gstPercentage) : null,
          tdsAmount: Number(r.tdsAmount ?? 0),
          isGstHold: r.isGstHold,
          netPayableAmount: Number(r.netPayableAmount ?? 0),
          bookedTotal: Number(r.bookedTotal ?? 0),
          pendingToBook: Number(r.pendingToBook ?? 0),
          totalAmount: r.invoiceTotalAmount !== null ? Number(r.invoiceTotalAmount) : null,
          approvalStatus: r.invoiceApprovalStatus,
          displayName: displayNameOf(r),
          jmc: r.jmcId ? { id: r.jmcId, jmcNumber: r.jmcNumber, jmcDate: r.jmcDate } : null,
          po: r.poId
            ? {
                id: r.poId,
                poNumber: r.poNumber,
                poDate: r.poDate,
                totalAmount: Number(r.poTotalAmount),
              }
            : null,
          site: {
            id: r.siteId,
            name: r.siteName,
            city: r.siteCity ?? null,
            state: r.siteState ?? null,
          },
          company: { id: r.companyId, name: r.companyName },
        }));

        const vendorSummary = {
          totalBookPayments: bookPayments.length,
          totalTaxableAmount: bookPayments.reduce((s, b) => s + b.taxableAmount, 0),
          totalGstAmount: bookPayments.reduce((s, b) => s + b.gstAmount, 0),
          totalTdsAmount: bookPayments.reduce((s, b) => s + b.tdsAmount, 0),
          totalNetPayableAmount: bookPayments.reduce((s, b) => s + b.netPayableAmount, 0),
          totalPaymentAmount: bookPayments.reduce((s, b) => s + b.paymentTotalAmount, 0),
          totalHoldAmount: bookPayments.reduce((s, b) => s + b.paymentHoldAmount, 0),
          totalUnbookedInvoices: unbookedInvoices.length,
          totalPendingToBook: unbookedInvoices.reduce((s, i) => s + i.pendingToBook, 0),
        };

        return { vendor, vendorSummary, bookPayments, unbookedInvoices };
      });

    return { records, totalRecords, summary };
  }
}
