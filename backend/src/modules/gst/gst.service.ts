import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import {
  DataSource,
  IsNull,
  Not,
  Equal,
  Between,
  MoreThanOrEqual,
  LessThanOrEqual,
  In,
} from 'typeorm';
import {
  assertCanReadSite,
  resolveReadableSiteFilter,
} from 'src/modules/common/financials/site-access.helper';
import { GstRepository } from './gst.repository';
import { GetGstRegisterDto, CreateGstPaymentDto, GetGstSummaryDto } from './dto';
import { GstSettlementFilter } from './dto/get-gst-register.dto';
import { GST_ERRORS, GST_RESPONSES } from './constants/gst.constants';
import { GST_QUERIES } from './queries/gst.queries';
import { PartyType, getFinancialYear } from 'src/modules/common/financials/financial.constants';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import { BookPaymentService } from 'src/modules/book-payments/book-payment.service';
import { BankTransferService } from 'src/modules/bank-transfers/bank-transfer.service';
import { buildAuditTrail } from 'src/utils/audit-trail/audit-trail.util';
import {
  buildListOrder,
  REGISTER_INVOICE_SORT_FIELDS,
} from 'src/modules/common/financials/list-order.helper';
import { withListSearch } from 'src/modules/common/financials/list-search.helper';

/** Relations that show how an entry's held GST was settled. */
const GST_SETTLEMENT_RELATIONS = [
  'gstPayment', // legacy direct record
  'gstBookPayment',
  'gstBankTransfer',
  'gstBankTransfer.paymentAdvice',
];

/**
 * GST register — how GST actually moves:
 *
 *  Verification (both sides, every entry): the invoice is matched on the GST portal.
 *    PURCHASE → the vendor's invoice appears in our GSTR-2B (so we can take ITC).
 *    SALE     → our GSTR-1 reflects the invoice (so the client can take ITC).
 *
 *  Settlement (held entries only), through the normal payment chain:
 *    PURCHASE → we withheld the vendor's GST. Once verified in GSTR-2B, "release" books a GST
 *               book payment (release in process); its bank transfer — from the payment sheet or
 *               directly — marks the GST released.
 *    SALE     → the client withheld our GST. "Mark received" records a GST bank transfer.
 *  GST that was not held moved with the invoice payment itself — there is nothing to settle.
 *  Entries settled before this flow carry a legacy gstPaymentId and are left as they are.
 */
@Injectable()
export class GstService {
  constructor(
    private readonly gstRepository: GstRepository,
    private readonly bookPaymentService: BookPaymentService,
    private readonly bankTransferService: BankTransferService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Narrows the register to one stage of held-GST settlement — the same states the summary shows.
   * SETTLED is either a GST bank transfer or a legacy direct record, so it becomes an OR.
   */
  private withSettlementFilter(base: any, status?: GstSettlementFilter): any {
    const unsettled = { gstPaymentId: IsNull(), gstBankTransferId: IsNull() };
    switch (status) {
      case 'NOT_HELD':
        return { ...base, isGstHold: false };
      case 'PENDING':
        return { ...base, isGstHold: true, ...unsettled, gstBookPaymentId: IsNull() };
      case 'IN_PROCESS':
        return { ...base, isGstHold: true, ...unsettled, gstBookPaymentId: Not(IsNull()) };
      case 'SETTLED':
        return [
          { ...base, isGstHold: true, gstBankTransferId: Not(IsNull()) },
          { ...base, isGstHold: true, gstPaymentId: Not(IsNull()) },
        ];
      default:
        return base;
    }
  }

  async findAllRegisterEntries(query: GetGstRegisterDto, userId: string, activeRole?: string) {
    const {
      siteId,
      invoiceId,
      partyType,
      month,
      financialYear,
      vendorId,
      contractorId,
      isVerified,
      settlementStatus,
      dateFrom,
      dateTo,
      search,
      sortField = DefaultPaginationValues.SORT_FIELD,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    const base: any = { deletedAt: IsNull() };
    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      siteId ? [siteId] : undefined,
    );
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) base.siteId = In(siteIds);
    if (partyType) base.partyType = partyType;
    if (month) base.invoiceMonth = month;
    if (financialYear) base.financialYear = financialYear;
    if (vendorId) base.vendorId = vendorId;
    if (contractorId) base.contractorId = contractorId;
    if (invoiceId) base.invoiceId = invoiceId;
    if (isVerified !== undefined) base.isVerified = Equal(isVerified === 'true');
    if (dateFrom && dateTo) base.invoice = { invoiceDate: Between(dateFrom, dateTo) };
    else if (dateFrom) base.invoice = { invoiceDate: MoreThanOrEqual(dateFrom) };
    else if (dateTo) base.invoice = { invoiceDate: LessThanOrEqual(dateTo) };
    // The list's own search: the invoice number.
    const where = withListSearch(this.withSettlementFilter(base, settlementStatus), search, [
      ['invoice', 'invoiceNumber'],
    ]);

    const [records, totalRecords] = await Promise.all([
      this.gstRepository.findAllRegisterEntries({
        where,
        order: buildListOrder(sortField, sortOrder, REGISTER_INVOICE_SORT_FIELDS),
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: [
          'invoice',
          'invoice.jmc',
          'invoice.jmc.po',
          'site',
          'site.company',
          'contractor',
          'vendor',
          ...GST_SETTLEMENT_RELATIONS,
        ],
      }),
      this.gstRepository.countRegisterEntries({ where }),
    ]);

    return { records, totalRecords };
  }

  async findRegisterEntryById(id: string) {
    const entry = await this.gstRepository.findOneRegisterEntry({
      where: { id, deletedAt: IsNull() },
      relations: [
        'invoice',
        'invoice.jmc',
        'invoice.jmc.po',
        'site',
        'site.company',
        'contractor',
        'vendor',
        'verifiedByUser',
        ...GST_SETTLEMENT_RELATIONS,
      ],
    });
    if (!entry) throw new NotFoundException(GST_ERRORS.ENTRY_NOT_FOUND);

    // Who did what on this entry, oldest first.
    const isPurchase = entry.partyType === PartyType.PURCHASE;
    const moved = isPurchase ? 'GST released to vendor' : 'GST received from client';
    const auditTrail = await buildAuditTrail(this.dataSource, [
      entry.isVerified && {
        action: isPurchase ? 'Verified in GSTR-2B' : 'Verified in GSTR-1',
        userId: entry.verifiedBy,
        date: entry.verifiedAt,
        notes: entry.verifyRemarks,
      },
      !entry.isVerified &&
        !!entry.revertReason && {
          action: 'Verification reverted',
          userId: entry.updatedBy,
          date: entry.updatedAt,
          notes: entry.revertReason,
        },
      !!entry.gstBookPayment && {
        action: 'GST release booked',
        userId: entry.gstBookPayment.createdBy,
        date: entry.gstBookPayment.createdAt,
        notes: entry.gstBookPayment.remarks,
      },
      !!entry.gstBankTransfer && {
        action: moved,
        userId: entry.gstBankTransfer.createdBy,
        date: entry.gstBankTransfer.createdAt,
        notes: entry.gstBankTransfer.remarks,
      },
      // Legacy: settled directly, before GST moved through book payment / bank transfer.
      !entry.gstBankTransfer &&
        !!entry.gstPayment && {
          action: moved,
          userId: entry.gstPayment.createdBy,
          date: entry.gstPayment.createdAt,
          notes: entry.gstPayment.remarks,
        },
    ]);

    return {
      ...entry,
      auditTrail,
      verifiedByUser: entry.verifiedByUser
        ? {
            id: entry.verifiedByUser.id,
            firstName: entry.verifiedByUser.firstName,
            lastName: entry.verifiedByUser.lastName,
            email: entry.verifiedByUser.email,
            employeeId: entry.verifiedByUser.employeeId,
          }
        : null,
    };
  }

  /**
   * Mark an entry as matched on the GST portal (both sides, held or not).
   */
  async verifyEntry(
    id: string,
    verifiedBy: string,
    dto?: { fileKey?: string; fileName?: string; remarks?: string },
  ) {
    const entry = await this.gstRepository.findOneRegisterEntry({
      where: { id, deletedAt: IsNull() },
    });
    if (!entry) throw new NotFoundException(GST_ERRORS.ENTRY_NOT_FOUND);

    if (entry.isVerified) {
      throw new ConflictException(GST_ERRORS.ALREADY_VERIFIED);
    }

    await this.gstRepository.updateRegisterEntry(
      { id, financialYear: entry.financialYear },
      {
        isVerified: true,
        verifiedAt: new Date(),
        verifiedBy,
        verifyFileKey: dto?.fileKey ?? null,
        verifyFileName: dto?.fileName ?? null,
        verifyRemarks: dto?.remarks ?? null,
        revertReason: null,
        updatedBy: verifiedBy,
      },
    );

    return { message: GST_RESPONSES.ENTRY_VERIFIED };
  }

  /**
   * Revert portal verification (blocked once the held GST is settled).
   */
  async revertEntry(id: string, revertedBy: string, reason: string) {
    const entry = await this.gstRepository.findOneRegisterEntry({
      where: { id, deletedAt: IsNull() },
    });
    if (!entry) throw new NotFoundException(GST_ERRORS.ENTRY_NOT_FOUND);

    if (!entry.isVerified) {
      throw new BadRequestException(GST_ERRORS.NOT_VERIFIED);
    }
    if (entry.gstPaymentId || entry.gstBankTransferId) {
      throw new BadRequestException(GST_ERRORS.CANNOT_REVERT_SETTLED);
    }
    if (entry.gstBookPaymentId) {
      throw new BadRequestException(GST_ERRORS.CANNOT_REVERT_BOOKED);
    }

    await this.gstRepository.updateRegisterEntry(
      { id, financialYear: entry.financialYear },
      {
        isVerified: false,
        verifiedAt: null,
        verifiedBy: null,
        revertReason: reason,
        updatedBy: revertedBy,
      },
    );

    return { message: GST_RESPONSES.ENTRY_REVERTED };
  }

  /**
   * Settle HELD GST — entry-wise bulk selection, all-or-nothing.
   *   PURCHASE → release to the vendor (entries must be verified in GSTR-2B).
   *   SALE     → record receipt from the client.
   */
  async releasePayment(dto: CreateGstPaymentDto, releasedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const entries = await this.gstRepository.getEntriesByIds(dto.entryIds, em);

      if (entries.length === 0) {
        throw new BadRequestException(GST_ERRORS.NO_ENTRIES);
      }
      if (entries.length !== dto.entryIds.length) {
        throw new BadRequestException(GST_ERRORS.ENTRIES_NOT_FOUND);
      }

      const siteIds = [...new Set(entries.map((e) => e.siteId))];
      const partyTypes = [...new Set(entries.map((e) => e.partyType))];
      if (siteIds.length > 1 || partyTypes.length > 1) {
        throw new BadRequestException(GST_ERRORS.MIXED_SITE_OR_SIDE);
      }
      const siteId = siteIds[0];
      const partyType = partyTypes[0] as PartyType;
      const isPurchase = partyType === PartyType.PURCHASE;

      if (isPurchase && new Set(entries.map((e) => e.vendorId)).size > 1) {
        throw new BadRequestException(GST_ERRORS.MIXED_VENDOR);
      }
      if (!isPurchase && new Set(entries.map((e) => e.contractorId)).size > 1) {
        throw new BadRequestException(GST_ERRORS.MIXED_CONTRACTOR);
      }

      for (const entry of entries) {
        const invoiceNumber = entry.invoice?.invoiceNumber ?? entry.invoiceId;
        if (!entry.isGstHold) {
          throw new BadRequestException(GST_ERRORS.NOT_HELD(invoiceNumber));
        }
        if (entry.gstPaymentId || entry.gstBankTransferId) {
          throw new BadRequestException(GST_ERRORS.ALREADY_SETTLED(invoiceNumber));
        }
        if (entry.gstBookPaymentId) {
          throw new BadRequestException(GST_ERRORS.RELEASE_IN_PROCESS(invoiceNumber));
        }
        if (isPurchase && !entry.isVerified) {
          throw new BadRequestException(GST_ERRORS.PURCHASE_NOT_VERIFIED(invoiceNumber));
        }
      }
      if (!isPurchase && !dto.utrNumber?.trim()) {
        throw new BadRequestException(GST_ERRORS.UTR_REQUIRED_FOR_RECEIPT);
      }

      const netAmount = Number(entries.reduce((sum, e) => sum + Number(e.gstAmount), 0).toFixed(2));
      const ids: string[] = [];

      for (const entry of entries) {
        if (isPurchase) {
          // Release to vendor → GST book payment; paid later via payment sheet / bank transfer.
          const booking = await this.bookPaymentService.bookGstReleaseWithin(em, {
            invoiceId: entry.invoiceId,
            gstAmount: Number(entry.gstAmount),
            bookingDate: new Date(dto.paymentDate),
            remarks: dto.remarks ?? null,
            createdBy: releasedBy,
          });
          await this.gstRepository.updateRegisterEntry(
            { id: entry.id, financialYear: entry.financialYear },
            { gstBookPaymentId: booking.id, updatedBy: releasedBy },
            em,
          );
          ids.push(booking.id);
        } else {
          // Receipt from client → GST bank transfer straight away.
          const transfer = await this.bankTransferService.recordGstReceiptWithin(em, {
            invoiceId: entry.invoiceId,
            gstAmount: Number(entry.gstAmount),
            utrNumber: dto.utrNumber.trim(),
            transferDate: dto.paymentDate,
            proofFileKey: dto.fileKey ?? null,
            proofFileName: dto.fileName ?? null,
            remarks: dto.remarks ?? null,
            createdBy: releasedBy,
          });
          await this.gstRepository.updateRegisterEntry(
            { id: entry.id, financialYear: entry.financialYear },
            { gstBankTransferId: transfer.id, updatedBy: releasedBy },
            em,
          );
          ids.push(transfer.id);
        }
      }

      return {
        message: isPurchase ? GST_RESPONSES.RELEASED_TO_VENDOR : GST_RESPONSES.RECEIVED_FROM_CLIENT,
        siteId,
        ...(isPurchase ? { bookPaymentIds: ids } : { bankTransferIds: ids }),
        netAmount,
        entriesCount: entries.length,
      };
    });
  }

  /**
   * Get GST summary per BRD §5.3.
   */
  async getSummary(query: GetGstSummaryDto, userId: string, activeRole?: string) {
    const { siteId, financialYear } = query;
    if (siteId) await assertCanReadSite(this.dataSource, userId, activeRole, siteId);
    const fy = financialYear ?? getFinancialYear();

    const result = await this.dataSource.query(GST_QUERIES.GST_SUMMARY, [siteId, fy]);

    return { siteId, financialYear: fy, summary: result };
  }

  /**
   * Get GST settlements list.
   */
  async findAllPayments(
    siteId?: string,
    vendorId?: string,
    partyType?: string,
    contractorId?: string,
    userId?: string,
    activeRole?: string,
  ) {
    const where: any = { deletedAt: IsNull() };
    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      siteId ? [siteId] : undefined,
    );
    if (siteIds?.length === 0) return [];
    if (siteIds) where.siteId = In(siteIds);
    if (vendorId) where.vendorId = vendorId;
    if (partyType) where.partyType = partyType;
    if (contractorId) where.contractorId = contractorId;

    return await this.gstRepository.findAllPayments({
      where,
      order: { createdAt: 'DESC' },
      relations: ['site', 'site.company', 'vendor', 'contractor'],
    });
  }
}
