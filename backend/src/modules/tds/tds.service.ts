import { buildAuditTrail } from 'src/utils/audit-trail/audit-trail.util';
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
  Raw,
} from 'typeorm';
import { resolveReadableSiteFilter } from 'src/modules/common/financials/site-access.helper';
import { TdsRepository } from './tds.repository';
import { GetTdsRegisterDto, CreateTdsPaymentDto } from './dto';
import { TDS_ERRORS, TDS_RESPONSES } from './constants/tds.constants';
import {
  PartyType,
  FinancialApprovalStatus,
  getFinancialYear,
} from 'src/modules/common/financials/financial.constants';
import { LEDGER_QUARTER_MONTHS } from 'src/modules/site-invoices/constants/invoice-ledger.constants';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import {
  buildListOrder,
  REGISTER_INVOICE_SORT_FIELDS,
} from 'src/modules/common/financials/list-order.helper';
import { withListSearch } from 'src/modules/common/financials/list-search.helper';

/**
 * TDS register — how TDS actually moves:
 *
 *  PURCHASE (we are the deductor):
 *    1. We deduct TDS from the vendor's payment (entry created at invoice approval).
 *    2. We deposit it with the government via challan (identified by its UTR) — one challan can
 *       cover several vendors.
 *    3. We verify once it is filed in our 26Q / Form 16A is issued. Needs the challan first.
 *
 *  SALE (the client is the deductor):
 *    The client deposits the TDS; we only verify that it is credited in our Form 26AS.
 *    There is no challan on our side.
 */
@Injectable()
export class TdsService {
  constructor(
    private readonly tdsRepository: TdsRepository,
    private readonly dataSource: DataSource,
  ) {}

  private static readonly ENTRY_RELATIONS = [
    // Invoice-level entries (current model): invoice → jmc → po
    'invoice',
    'invoice.jmc',
    'invoice.jmc.po',
    // Legacy entries projected from book payments / bank transfers
    'bookPayment',
    'bookPayment.invoice',
    'bookPayment.invoice.jmc',
    'bookPayment.invoice.jmc.po',
    'bankTransfer',
    'bankTransfer.invoice',
    'bankTransfer.invoice.jmc',
    'bankTransfer.invoice.jmc.po',
    // Party & challan
    'site',
    'site.company',
    'contractor',
    'vendor',
    'tdsPayment',
  ];

  async findAllRegisterEntries(query: GetTdsRegisterDto, userId: string, activeRole?: string) {
    const {
      siteId,
      invoiceId,
      partyType,
      month,
      financialYear,
      quarter,
      vendorId,
      contractorId,
      isVerified,
      challanStatus,
      dateFrom,
      dateTo,
      search,
      sortField = DefaultPaginationValues.SORT_FIELD,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    // Only vendor TDS goes on a challan; contractor TDS is deposited by the client. A challan
    // filter that contradicts the party filter matches nothing.
    const challanSide =
      challanStatus === 'NOT_APPLICABLE'
        ? PartyType.SALE
        : challanStatus
        ? PartyType.PURCHASE
        : undefined;
    if (challanSide && partyType && partyType !== challanSide) {
      return { records: [], totalRecords: 0 };
    }

    const where: any = { deletedAt: IsNull() };
    const siteIds = await resolveReadableSiteFilter(
      this.dataSource,
      userId,
      activeRole,
      siteId ? [siteId] : undefined,
    );
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) where.siteId = In(siteIds);
    if (partyType) where.partyType = partyType;
    if (challanSide) where.partyType = challanSide;
    if (challanStatus === 'PENDING') where.tdsPaymentId = IsNull();
    if (challanStatus === 'DEPOSITED') where.tdsPaymentId = Not(IsNull());
    if (month) where.invoiceMonth = month;
    if (quarter) {
      const { from, to } = LEDGER_QUARTER_MONTHS[quarter];
      const inQuarter = (calendarMonth: number) => calendarMonth >= from && calendarMonth <= to;
      // A month outside the asked quarter matches nothing.
      if (month && !inQuarter(Number(month.slice(5)))) return { records: [], totalRecords: 0 };
      if (!month) {
        // invoiceMonth is YYYY-MM.
        where.invoiceMonth = Raw(
          (alias) => `RIGHT(${alias}, 2)::int BETWEEN :quarterFrom AND :quarterTo`,
          { quarterFrom: from, quarterTo: to },
        );
      }
    }
    if (financialYear) where.financialYear = financialYear;
    if (vendorId) where.vendorId = vendorId;
    if (contractorId) where.contractorId = contractorId;
    if (invoiceId) where.invoiceId = invoiceId;
    if (isVerified !== undefined) where.isVerified = Equal(isVerified === 'true');
    if (dateFrom && dateTo) where.invoice = { invoiceDate: Between(dateFrom, dateTo) };
    else if (dateFrom) where.invoice = { invoiceDate: MoreThanOrEqual(dateFrom) };
    else if (dateTo) where.invoice = { invoiceDate: LessThanOrEqual(dateTo) };
    // The list's own search: the invoice number (legacy entries reach it through the booking).
    const listWhere = withListSearch(where, search, [
      ['invoice', 'invoiceNumber'],
      ['bookPayment', 'invoice', 'invoiceNumber'],
    ]);

    const [records, totalRecords] = await Promise.all([
      this.tdsRepository.findAllRegisterEntries({
        where: listWhere,
        order: buildListOrder(sortField, sortOrder, REGISTER_INVOICE_SORT_FIELDS),
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: TdsService.ENTRY_RELATIONS,
      }),
      this.tdsRepository.countRegisterEntries({ where: listWhere }),
    ]);

    return { records, totalRecords };
  }

  async findRegisterEntryById(id: string) {
    const entry = await this.tdsRepository.findOneRegisterEntry({
      where: { id, deletedAt: IsNull() },
      relations: [...TdsService.ENTRY_RELATIONS, 'verifiedByUser'],
    });
    if (!entry) throw new NotFoundException(TDS_ERRORS.ENTRY_NOT_FOUND);

    // Who did what on this entry, oldest first.
    const isPurchase = entry.partyType === PartyType.PURCHASE;
    const auditTrail = await buildAuditTrail(this.dataSource, [
      isPurchase &&
        !!entry.tdsPayment && {
          action: 'TDS challan recorded',
          userId: entry.tdsPayment.createdBy,
          date: entry.tdsPayment.createdAt,
          notes: entry.tdsPayment.remarks,
        },
      entry.isVerified && {
        action: isPurchase ? 'Verified in 26Q' : 'Verified in Form 26AS',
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
   * Verify a TDS entry.
   *   PURCHASE → filed in our 26Q (challan must already be recorded).
   *   SALE     → credit visible in our Form 26AS.
   */
  async verifyEntry(
    id: string,
    verifiedBy: string,
    dto?: { fileKey?: string; fileName?: string; remarks?: string },
  ) {
    const entry = await this.tdsRepository.findOneRegisterEntry({
      where: { id, deletedAt: IsNull() },
      relations: ['invoice'],
    });
    if (!entry) throw new NotFoundException(TDS_ERRORS.ENTRY_NOT_FOUND);

    if (entry.isVerified) {
      throw new ConflictException(TDS_ERRORS.ALREADY_VERIFIED);
    }
    if (entry.partyType === PartyType.PURCHASE && !entry.tdsPaymentId) {
      throw new BadRequestException(
        TDS_ERRORS.CHALLAN_REQUIRED_BEFORE_VERIFY(entry.invoice?.invoiceNumber ?? entry.invoiceId),
      );
    }

    await this.tdsRepository.updateRegisterEntry(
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

    return { message: TDS_RESPONSES.ENTRY_VERIFIED };
  }

  /**
   * Revert verification. The challan (if any) stays — money already deposited is not undone,
   * only the 26Q / 26AS confirmation is.
   */
  async revertEntry(id: string, revertedBy: string, reason: string) {
    const entry = await this.tdsRepository.findOneRegisterEntry({
      where: { id, deletedAt: IsNull() },
    });
    if (!entry) throw new NotFoundException(TDS_ERRORS.ENTRY_NOT_FOUND);

    if (!entry.isVerified) {
      throw new BadRequestException(TDS_ERRORS.NOT_VERIFIED);
    }

    await this.tdsRepository.updateRegisterEntry(
      { id, financialYear: entry.financialYear },
      {
        isVerified: false,
        verifiedAt: null,
        verifiedBy: null,
        revertReason: reason,
        updatedBy: revertedBy,
      },
    );

    return { message: TDS_RESPONSES.ENTRY_REVERTED };
  }

  /**
   * Record a TDS challan deposited with the government (PURCHASE only), all-or-nothing.
   * One challan may cover several vendors of the same site.
   */
  async releasePayment(dto: CreateTdsPaymentDto, releasedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const entries = await this.tdsRepository.getEntriesByIds(dto.entryIds, em);

      if (entries.length === 0) {
        throw new BadRequestException(TDS_ERRORS.NO_ENTRIES);
      }
      if (entries.length !== dto.entryIds.length) {
        throw new BadRequestException(TDS_ERRORS.ENTRIES_NOT_FOUND);
      }
      if (entries.some((e) => e.partyType !== PartyType.PURCHASE)) {
        throw new BadRequestException(TDS_ERRORS.SALE_HAS_NO_CHALLAN);
      }
      const siteIds = [...new Set(entries.map((e) => e.siteId))];
      if (siteIds.length > 1) {
        throw new BadRequestException(TDS_ERRORS.MIXED_SITE);
      }
      for (const entry of entries) {
        if (entry.tdsPaymentId) {
          throw new BadRequestException(
            TDS_ERRORS.ALREADY_IN_CHALLAN(entry.invoice?.invoiceNumber ?? entry.invoiceId),
          );
        }
      }

      const vendorIds = [...new Set(entries.map((e) => e.vendorId))];
      const netAmount = Number(entries.reduce((sum, e) => sum + Number(e.tdsAmount), 0).toFixed(2));

      const payment = await this.tdsRepository.createPayment(
        {
          siteId: siteIds[0],
          partyType: PartyType.PURCHASE,
          contractorId: null,
          vendorId: vendorIds.length === 1 ? vendorIds[0] : null,
          paymentMonth: entries[0].invoiceMonth,
          financialYear: getFinancialYear(dto.paymentDate),
          netAmount,
          utrNumber: dto.utrNumber,
          paymentDate: new Date(dto.paymentDate),
          fileKey: dto.fileKey ?? null,
          fileName: dto.fileName ?? null,
          remarks: dto.remarks ?? null,
          approvalStatus: FinancialApprovalStatus.APPROVED,
          createdBy: releasedBy,
        },
        em,
      );

      for (const entry of entries) {
        await this.tdsRepository.updateRegisterEntry(
          { id: entry.id, financialYear: entry.financialYear },
          { tdsPaymentId: payment.id, updatedBy: releasedBy },
          em,
        );
      }

      return {
        message: TDS_RESPONSES.CHALLAN_RECORDED,
        id: payment.id,
        netAmount,
        entriesCount: entries.length,
      };
    });
  }

  /**
   * Revert a recorded challan — the whole challan, since it is one deposit under one UTR.
   * Every entry in it must be un-verified first (26Q needs the challan). The entries go back to
   * challan pending, which is what lets their invoices be unlocked; the challan is soft-deleted
   * with who reverted it, when and why.
   */
  async revertPayment(id: string, revertedBy: string, reason: string) {
    return await this.dataSource.transaction(async (em) => {
      const payment = await this.tdsRepository.findOnePayment(
        { where: { id, deletedAt: IsNull() }, lock: { mode: 'pessimistic_write' } },
        em,
      );
      if (!payment) throw new NotFoundException(TDS_ERRORS.PAYMENT_NOT_FOUND);

      const entries: { invoiceNumber: string | null; invoiceId: string; isVerified: boolean }[] =
        await em.query(
          `SELECT e."invoiceId", e."isVerified", i."invoiceNumber"
             FROM tds_register_entries e
             LEFT JOIN site_invoices i ON i.id = e."invoiceId"
            WHERE e."tdsPaymentId" = $1 AND e."deletedAt" IS NULL`,
          [id],
        );
      const verified = entries.filter((e) => e.isVerified);
      if (verified.length > 0) {
        throw new BadRequestException(
          TDS_ERRORS.CHALLAN_HAS_VERIFIED_ENTRIES(
            verified.map((e) => e.invoiceNumber ?? e.invoiceId).join(', '),
          ),
        );
      }

      await em.query(
        `UPDATE tds_register_entries
            SET "tdsPaymentId" = NULL, "updatedBy" = $2, "updatedAt" = NOW()
          WHERE "tdsPaymentId" = $1 AND "deletedAt" IS NULL`,
        [id, revertedBy],
      );
      await em.query(
        `UPDATE tds_payments
            SET "revertReason" = $2, "revertedAt" = NOW(), "revertedBy" = $3,
                "deletedBy" = $3, "deletedAt" = NOW(), "updatedBy" = $3, "updatedAt" = NOW()
          WHERE id = $1`,
        [id, reason.trim(), revertedBy],
      );

      return { message: TDS_RESPONSES.CHALLAN_REVERTED, entriesCount: entries.length };
    });
  }

  /**
   * Get TDS challans list.
   */
  async findAllPayments(
    siteId?: string,
    partyType?: PartyType,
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
    if (partyType) where.partyType = partyType;

    return await this.tdsRepository.findAllPayments({
      where,
      order: { createdAt: 'DESC' },
      relations: ['site', 'site.company', 'contractor', 'vendor'],
    });
  }
}
