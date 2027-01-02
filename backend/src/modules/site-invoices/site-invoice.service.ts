import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  DataSource,
  EntityManager,
  IsNull,
  ILike,
  In,
  Between,
  MoreThanOrEqual,
  LessThanOrEqual,
  Equal,
} from 'typeorm';
import { SiteInvoiceRepository } from './site-invoice.repository';
import { SiteInvoiceEntity } from './entities/site-invoice.entity';
import {
  CreateSiteInvoiceDto,
  UpdateSiteInvoiceDto,
  GetSiteInvoiceDto,
  SettleAdvanceDto,
} from './dto';
import {
  ApproveDto,
  RejectDto,
  UnlockRequestDto,
} from 'src/modules/purchase-orders/dto/approval.dto';
import { INVOICE_ERRORS, INVOICE_RESPONSES } from './constants/site-invoice.constants';
import {
  insertGstRegisterEntryQuery,
  deleteGstRegisterEntryForInvoiceQuery,
  insertTdsRegisterEntryFromInvoiceQuery,
  deleteTdsRegisterEntryForInvoiceQuery,
  findDuplicateInvoiceNumberQuery,
} from './queries/site-invoice.queries';
import { formatUser } from 'src/modules/common/financials/user-format.helper';
import { loadInvoiceTaxStatus } from 'src/modules/common/financials/tax-register-status.helper';
import { buildInvoicePaymentSummary } from 'src/modules/common/financials/invoice-payment-summary.helper';
import {
  checkSiteCreateAccess,
  resolveReadableSiteFilter,
} from 'src/modules/common/financials/site-access.helper';
import { JmcEntity } from 'src/modules/jmc/entities/jmc.entity';
import { SiteReportEntity } from 'src/modules/site-reports/entities/site-report.entity';
import { PurchaseOrderRepository } from 'src/modules/purchase-orders/purchase-order.repository';
import { AdvancePaymentRepository } from 'src/modules/advance-payments/advance-payment.repository';
import {
  formatInr,
  poCeilingMessage,
  roundInr,
} from 'src/modules/common/financials/amount-format.helper';
import {
  PartyType,
  FinancialApprovalStatus,
  FINANCIAL_ERRORS,
  GstType,
  getFinancialYear,
} from 'src/modules/common/financials/financial.constants';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import { partyNameSql } from 'src/modules/common/financials/party-name.helper';
import { ADVANCE_MONEY_MOVED_SQL } from 'src/modules/common/financials/advance-closure.helper';
import { buildListOrder } from 'src/modules/common/financials/list-order.helper';
import { withListSearch } from 'src/modules/common/financials/list-search.helper';

/**
 * One advance's contribution to one invoice. Shared by the list and the detail so both expose the
 * breakdown in exactly the same shape.
 */
function mapAdvanceSettlement(row: {
  id: string;
  advancePaymentId: string;
  advanceNumber: string | null;
  advanceDate: Date | null;
  amount: string;
  settledAt: Date;
}) {
  return {
    // The id the single-reverse endpoint takes: DELETE /site-invoices/:id/advance-settlements/:settlementId
    settlementId: row.id,
    advancePaymentId: row.advancePaymentId,
    advanceNumber: row.advanceNumber ?? null,
    advanceDate: row.advanceDate ?? null,
    amount: Number(row.amount),
    settledAt: row.settledAt,
  };
}

@Injectable()
export class SiteInvoiceService {
  private readonly logger = new Logger(SiteInvoiceService.name);

  constructor(
    private readonly invoiceRepository: SiteInvoiceRepository,
    private readonly poRepository: PurchaseOrderRepository,
    private readonly advanceRepository: AdvancePaymentRepository,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * What the vendor is actually owed in cash for this invoice.
   *
   * Identical to the figure the book-payment ceiling uses, deliberately: an advance offsets cash
   * the vendor receives, so settling against the gross `totalAmount` would treat withheld TDS (and
   * held-back GST) as money the vendor had already been advanced.
   */
  private netPayableOf(inv: SiteInvoiceEntity): number {
    const taxable = Number(inv.taxableAmount ?? 0);
    const tds = Number(inv.tdsAmount ?? 0);
    return inv.isGstHold ? taxable - tds : taxable + Number(inv.gstAmount ?? 0) - tds;
  }

  /**
   * How much of this invoice is still uncovered — what an advance may be settled against.
   *
   * Vendor: booked payments are subtracted alongside advances because both are ways the vendor gets
   * this invoice's money. Ignoring bookings here would let an advance settle against an amount
   * already committed to a bank transfer, and the vendor would be paid twice.
   * Contractor: money already received against the invoice is subtracted the same way.
   */
  private async dueForSettlement(inv: SiteInvoiceEntity): Promise<number> {
    const moved =
      inv.partyType === PartyType.SALE ? Number(inv.paidTotal ?? 0) : Number(inv.bookedTotal ?? 0);
    return this.netPayableOf(inv) - Number(inv.advanceSettledAmount ?? 0) - moved;
  }

  /**
   * Settle a chosen advance against this invoice, for a chosen amount.
   *
   * Deliberately manual. Settlement used to run by itself when an invoice was approved, consuming
   * whatever advances existed on the PO oldest-first — which meant approving an advance could reach
   * back and silently clear an older, already part-paid invoice. Pairing an advance with an invoice
   * is a business judgement, so it is now an explicit action; only the arithmetic is enforced here.
   */
  async settleAdvance(invoiceId: string, dto: SettleAdvanceDto, actor: string) {
    return await this.dataSource.transaction(async (em) => {
      const invoice = await em
        .getRepository(SiteInvoiceEntity)
        .createQueryBuilder('inv')
        .setLock('pessimistic_write')
        .where('inv.id = :id', { id: invoiceId })
        .andWhere('inv."deletedAt" IS NULL')
        .getOne();
      if (!invoice) throw new NotFoundException(INVOICE_ERRORS.NOT_FOUND);

      if (invoice.partyType !== PartyType.PURCHASE && invoice.partyType !== PartyType.SALE) {
        throw new BadRequestException(INVOICE_ERRORS.SETTLE_INVOICE_NOT_PURCHASE);
      }
      const isSale = invoice.partyType === PartyType.SALE;
      if (invoice.approvalStatus !== FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(INVOICE_ERRORS.SETTLE_INVOICE_NOT_APPROVED);
      }

      const advance = await this.advanceRepository.findOneForUpdate(dto.advancePaymentId, em);
      if (!advance) throw new NotFoundException(INVOICE_ERRORS.SETTLE_ADVANCE_NOT_FOUND);
      if (advance.approvalStatus !== FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(INVOICE_ERRORS.SETTLE_ADVANCE_NOT_APPROVED);
      }

      // An advance is raised against one PO's uninvoiced work and validated against that PO's
      // headroom. Settling it elsewhere would leave both POs' figures describing money that is no
      // longer where they think it is.
      if (advance.poId !== invoice.poId) {
        throw new BadRequestException(INVOICE_ERRORS.SETTLE_DIFFERENT_PO);
      }

      const amount = Number(dto.amount);
      const advanceBalance = Number(advance.amount) - Number(advance.settledAmount);
      if (advanceBalance <= 0) {
        throw new BadRequestException(
          INVOICE_ERRORS.SETTLE_ADVANCE_FULLY_SETTLED.replace(
            '{advanceNumber}',
            advance.advanceNumber,
          ),
        );
      }
      if (amount > advanceBalance) {
        throw new BadRequestException(
          INVOICE_ERRORS.SETTLE_EXCEEDS_ADVANCE_BALANCE.replace(
            '{advanceNumber}',
            advance.advanceNumber,
          )
            .replace('{balance}', formatInr(advanceBalance))
            .replace('{requested}', formatInr(amount)),
        );
      }

      // Only money that has actually moved can be settled: reached the vendor (a booked advance
      // still waiting for its bank transfer is not paid yet), or come in from the contractor.
      const paid = await this.advanceRepository.sumPaidByAdvance(advance.id, em);
      const settleable = roundInr(
        Math.min(Number(advance.amount), paid) - Number(advance.settledAmount),
      );
      if (settleable <= 0) {
        throw new BadRequestException(
          (isSale
            ? INVOICE_ERRORS.SETTLE_ADVANCE_NOT_RECEIVED
            : INVOICE_ERRORS.SETTLE_ADVANCE_NOT_PAID
          ).replace('{advanceNumber}', advance.advanceNumber),
        );
      }
      if (amount > settleable) {
        throw new BadRequestException(
          (isSale ? INVOICE_ERRORS.SETTLE_EXCEEDS_RECEIVED : INVOICE_ERRORS.SETTLE_EXCEEDS_PAID)
            .replace('{advanceNumber}', advance.advanceNumber)
            .replace('{paid}', formatInr(paid))
            .replace('{settleable}', formatInr(settleable))
            .replace('{requested}', formatInr(amount)),
        );
      }

      const due = await this.dueForSettlement(invoice);
      if (due <= 0) {
        throw new BadRequestException(
          (isSale ? INVOICE_ERRORS.SETTLE_NO_DUE_SALE : INVOICE_ERRORS.SETTLE_NO_DUE).replace(
            '{netPayable}',
            formatInr(this.netPayableOf(invoice)),
          ),
        );
      }
      if (amount > due) {
        throw new BadRequestException(
          INVOICE_ERRORS.SETTLE_EXCEEDS_DUE.replace('{due}', formatInr(due)).replace(
            '{requested}',
            formatInr(amount),
          ),
        );
      }

      await this.advanceRepository.recordSettlement(
        { advancePaymentId: advance.id, invoiceId: invoice.id, amount, createdBy: actor },
        em,
      );
      await em
        .getRepository(SiteInvoiceEntity)
        .update(
          { id: invoice.id },
          { advanceSettledAmount: () => `"advanceSettledAmount" + ${amount}` },
        );

      this.logger.log(
        `Invoice ${invoice.id}: ${formatInr(amount)} settled from advance ${advance.advanceNumber}`,
      );
      return {
        message: INVOICE_RESPONSES.ADVANCE_SETTLED,
        settledAmount: amount,
        advanceBalanceAfter: advanceBalance - amount,
        invoiceDueAfter: due - amount,
      };
    });
  }

  /**
   * Refuses the operation while any advance is still settled against this invoice.
   *
   * Guards unlock: an unlocked invoice can be edited to a different amount, and a settlement made
   * against the old figure would then be describing money that no longer matches the bill.
   */
  private async assertNoAdvanceSettlements(invoiceId: string, em: EntityManager): Promise<void> {
    const rows = await this.advanceRepository.findSettlementsByInvoiceIds([invoiceId], em);
    if (rows.length === 0) return;

    const total = rows.reduce((sum, r) => sum + Number(r.amount), 0);
    throw new BadRequestException(
      INVOICE_ERRORS.CANNOT_UNLOCK_HAS_SETTLEMENTS.replace('{count}', String(rows.length)).replace(
        '{amount}',
        formatInr(total),
      ),
    );
  }

  /**
   * Undo settlements on this invoice — one row, or all of them.
   *
   * Allowed while the invoice is approved and locked, because unsettling is exactly what a user
   * has to do *before* unlocking it (see grantUnlock).
   */
  async unsettleAdvance(invoiceId: string, settlementId: string | null, actor: string) {
    return await this.dataSource.transaction(async (em) => {
      const invoice = await em
        .getRepository(SiteInvoiceEntity)
        .createQueryBuilder('inv')
        .setLock('pessimistic_write')
        .where('inv.id = :id', { id: invoiceId })
        .andWhere('inv."deletedAt" IS NULL')
        .getOne();
      if (!invoice) throw new NotFoundException(INVOICE_ERRORS.NOT_FOUND);

      const restored = settlementId
        ? await this.advanceRepository.reverseSettlement(settlementId, invoiceId, em)
        : await this.advanceRepository.reverseSettlementsForInvoice(invoiceId, em);

      if (restored <= 0) {
        throw new NotFoundException(INVOICE_ERRORS.SETTLEMENT_NOT_FOUND);
      }

      await em
        .getRepository(SiteInvoiceEntity)
        .update(
          { id: invoice.id },
          { advanceSettledAmount: () => `GREATEST("advanceSettledAmount" - ${restored}, 0)` },
        );

      this.logger.log(
        `Invoice ${invoiceId}: ${formatInr(restored)} of advance released by ${actor}`,
      );
      return { message: INVOICE_RESPONSES.ADVANCE_UNSETTLED, releasedAmount: restored };
    });
  }

  async create(dto: CreateSiteInvoiceDto, createdBy: string, activeRole?: string) {
    return await this.createAgainstJmc(dto, createdBy, activeRole);
  }

  private async createAgainstJmc(
    dto: CreateSiteInvoiceDto,
    createdBy: string,
    activeRole?: string,
    em?: EntityManager,
  ) {
    const jmc = await (em ?? this.dataSource)
      .getRepository(JmcEntity)
      .findOne({ where: { id: dto.jmcId, deletedAt: IsNull() } });
    if (!jmc) throw new NotFoundException(INVOICE_ERRORS.JMC_NOT_FOUND);

    // Site-scoped: allocated team/PM, or office roles (SUPER_ADMIN/ADMIN/…).
    const access = await checkSiteCreateAccess(this.dataSource, createdBy, jmc.siteId, {
      activeRole,
    });
    if (!access.allowed) throw new ForbiddenException(access.reason ?? undefined);

    // 1 JMC = 1 Invoice
    const dup = await this.invoiceRepository.findOne(
      { where: { jmcId: dto.jmcId, deletedAt: IsNull() } },
      em,
    );
    if (dup) throw new ConflictException(INVOICE_ERRORS.INVOICE_ALREADY_EXISTS_FOR_JMC);

    // Auto-resolve reportId from JMC — PURCHASE side requires a report to exist first
    // A report hangs off a JMC, so a No-JMC invoice cannot have one — requiring it would close
    // the route entirely. Ordinary JMC-backed invoices keep the rule exactly as it was.
    let resolvedReportId: string | null = null;
    if (jmc.partyType === PartyType.PURCHASE && !jmc.isNoJmc) {
      const report = await (em ?? this.dataSource)
        .getRepository(SiteReportEntity)
        .findOne({ where: { jmcId: dto.jmcId, deletedAt: IsNull() } });
      if (!report) throw new BadRequestException(INVOICE_ERRORS.REPORT_REQUIRED_FOR_PURCHASE);
      resolvedReportId = report.id;
    }

    await this.assertInvoiceNumberUnique(
      dto.invoiceNumber,
      { partyType: jmc.partyType, contractorId: jmc.contractorId, vendorId: jmc.vendorId },
      null,
      em,
    );

    // Only validate amounts and PO ceiling when amounts are provided
    if (dto.taxableAmount != null && dto.totalAmount != null) {
      this.validateAmounts(dto.taxableAmount, dto.gstAmount ?? 0, dto.totalAmount);
      await this.assertPoCeiling(jmc.poId, dto.totalAmount, null);
    }

    const created = await this.invoiceRepository.create(
      {
        jmcId: jmc.id,
        reportId: resolvedReportId,
        siteId: jmc.siteId,
        partyType: jmc.partyType,
        contractorId: jmc.contractorId,
        vendorId: jmc.vendorId,
        poId: jmc.poId,
        invoiceNumber: dto.invoiceNumber ?? null,
        invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : null,
        taxableAmount: dto.taxableAmount ?? null,
        gstAmount: dto.gstAmount ?? null,
        gstPercentage: dto.gstPercentage ?? null,
        tdsAmount: dto.tdsAmount ?? null,
        tdsPercentage: dto.tdsPercentage ?? null,
        totalAmount: dto.totalAmount ?? null,
        isGstHold: dto.isGstHold ?? false,
        fileKey: dto.fileKey ?? null,
        fileName: dto.fileName ?? null,
        remarks: dto.remarks,
        approvalStatus: FinancialApprovalStatus.PENDING,
        isLocked: false,
        createdBy,
      },
      em,
    );

    return { message: INVOICE_RESPONSES.CREATED, id: created.id };
  }

  async findAll(query: GetSiteInvoiceDto, userId: string, activeRole?: string) {
    const {
      jmcId,
      poId,
      companyId,
      siteId,
      partyType,
      contractorId,
      vendorId,
      approvalStatus,
      isLocked,
      dateFrom,
      dateTo,
      search,
      poNumber,
      jmcNumber,
      sortField = DefaultPaginationValues.SORT_FIELD,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    const where: any = { deletedAt: IsNull() };
    if (jmcId) where.jmcId = jmcId;
    if (poId) where.poId = poId;
    if (companyId?.length) where.site = { companyId: In(companyId) };
    const siteIds = await resolveReadableSiteFilter(this.dataSource, userId, activeRole, siteId);
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) where.siteId = In(siteIds);
    if (partyType) where.partyType = partyType;
    if (contractorId?.length) where.contractorId = In(contractorId);
    if (vendorId?.length) where.vendorId = In(vendorId);
    if (approvalStatus?.length) where.approvalStatus = In(approvalStatus);
    if (isLocked !== undefined) where.isLocked = Equal(isLocked === 'true');
    if (dateFrom && dateTo) where.invoiceDate = Between(dateFrom, dateTo);
    else if (dateFrom) where.invoiceDate = MoreThanOrEqual(dateFrom);
    else if (dateTo) where.invoiceDate = LessThanOrEqual(dateTo);
    if (jmcNumber || poNumber) {
      const jmcCond: any = {};
      if (jmcNumber) jmcCond.jmcNumber = ILike(`%${jmcNumber}%`);
      if (poNumber) jmcCond.po = { poNumber: ILike(`%${poNumber}%`) };
      where.jmc = jmcCond;
    }
    // The list's own search: invoice number, JMC number or PO number.
    const listWhere = withListSearch(where, search, [
      ['invoiceNumber'],
      ['jmc', 'jmcNumber'],
      ['jmc', 'po', 'poNumber'],
    ]);

    const [records, totalRecords] = await Promise.all([
      this.invoiceRepository.findAll({
        where: listWhere,
        order: buildListOrder(sortField, sortOrder),
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: [
          'jmc',
          'jmc.po',
          'report',
          'site',
          'site.company',
          'contractor',
          'vendor',
          'createdByUser',
          'updatedByUser',
          'approvalByUser',
          'unlockRequestedByUser',
        ],
      }),
      this.invoiceRepository.count({ where: listWhere }),
    ]);

    // One query for the whole page, grouped by invoice, so the breakdown is available on the list
    // as well as the detail without an N+1.
    const [settlementRows, taxStatusByInvoice] = await Promise.all([
      this.advanceRepository.findSettlementsByInvoiceIds(records.map((r) => r.id)),
      loadInvoiceTaxStatus(
        this.dataSource,
        records.map((r) => r.id),
      ),
    ]);
    const settlementsByInvoice = new Map<string, ReturnType<typeof mapAdvanceSettlement>[]>();
    for (const row of settlementRows) {
      const list = settlementsByInvoice.get(row.invoiceId) ?? [];
      list.push(mapAdvanceSettlement(row));
      settlementsByInvoice.set(row.invoiceId, list);
    }

    return {
      records: records.map((inv) => {
        let isDisabled: boolean;
        let disabledReason: string | null;

        if (inv.partyType === PartyType.PURCHASE) {
          const bookedTotal = Number(inv.bookedTotal) || 0;
          const netPayable = inv.isGstHold
            ? Number(inv.taxableAmount) - Number(inv.tdsAmount ?? 0)
            : Number(inv.taxableAmount) + Number(inv.gstAmount ?? 0) - Number(inv.tdsAmount ?? 0);
          isDisabled = bookedTotal >= netPayable;
          disabledReason = isDisabled
            ? `Book payment ceiling fully used (₹${bookedTotal.toLocaleString(
                'en-IN',
              )} of ₹${netPayable.toLocaleString('en-IN')})`
            : null;
        } else {
          const paidTotal = Number(inv.paidTotal) || 0;
          const netPayable = inv.isGstHold
            ? Number(inv.taxableAmount) - Number(inv.tdsAmount ?? 0)
            : Number(inv.taxableAmount) + Number(inv.gstAmount ?? 0) - Number(inv.tdsAmount ?? 0);
          isDisabled = paidTotal >= netPayable;
          disabledReason = isDisabled
            ? `Bank transfer ceiling fully used (₹${paidTotal.toLocaleString(
                'en-IN',
              )} of ₹${netPayable.toLocaleString('en-IN')})`
            : null;
        }

        const taxStatus = taxStatusByInvoice.get(inv.id);
        return {
          ...inv,
          advanceSettlements: settlementsByInvoice.get(inv.id) ?? [],
          gstStatus: taxStatus?.gstStatus ?? null,
          tdsStatus: taxStatus?.tdsStatus ?? null,
          paymentSummary: buildInvoicePaymentSummary(inv, taxStatus),
          createdByUser: formatUser(inv.createdByUser),
          updatedByUser: formatUser(inv.updatedByUser),
          approvalByUser: formatUser(inv.approvalByUser),
          unlockRequestedByUser: formatUser(inv.unlockRequestedByUser),
          isDisabled,
          disabledReason,
        };
      }),
      totalRecords,
    };
  }

  async findById(id: string) {
    const invoice = await this.invoiceRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: [
        'jmc',
        'jmc.po',
        'report',
        'site',
        'site.company',
        'contractor',
        'vendor',
        'createdByUser',
        'updatedByUser',
        'approvalByUser',
        'unlockRequestedByUser',
      ],
    });
    if (!invoice) throw new NotFoundException(INVOICE_ERRORS.NOT_FOUND);

    // Which advances covered this invoice and how much each contributed. `advanceSettledAmount`
    // on the invoice is their sum; this is the breakdown behind it, in the order settlement
    // consumed them (oldest advance first).
    const [rows, taxStatusByInvoice] = await Promise.all([
      this.advanceRepository.findSettlementsByInvoiceIds([invoice.id]),
      loadInvoiceTaxStatus(this.dataSource, [invoice.id]),
    ]);
    const taxStatus = taxStatusByInvoice.get(invoice.id);

    return {
      ...invoice,
      advanceSettlements: rows.map(mapAdvanceSettlement),
      gstStatus: taxStatus?.gstStatus ?? null,
      tdsStatus: taxStatus?.tdsStatus ?? null,
      paymentSummary: buildInvoicePaymentSummary(invoice, taxStatus),
      createdByUser: formatUser(invoice.createdByUser),
      updatedByUser: formatUser(invoice.updatedByUser),
      approvalByUser: formatUser(invoice.approvalByUser),
      unlockRequestedByUser: formatUser(invoice.unlockRequestedByUser),
    };
  }

  async update(id: string, dto: UpdateSiteInvoiceDto, updatedBy: string) {
    const inv = await this.findActiveById(id);
    this.assertEditable(inv);

    // UpdateSiteInvoiceDto deliberately omits @Type(() => Number) so absent
    // numeric fields stay undefined under enableImplicitConversion.
    const newTaxable = dto.taxableAmount ?? Number(inv.taxableAmount);
    const newGst = dto.gstAmount ?? Number(inv.gstAmount);
    const newTotal = dto.totalAmount ?? Number(inv.totalAmount);
    this.validateAmounts(newTaxable, newGst, newTotal);

    if (dto.invoiceNumber !== undefined) {
      await this.assertInvoiceNumberUnique(dto.invoiceNumber, inv, id);
    }

    // Ceiling check — exclude the current invoice so its own amount isn't double-counted.
    if (dto.totalAmount !== undefined) {
      await this.assertPoCeiling(inv.poId, newTotal, id);
    }

    await this.invoiceRepository.update({ id }, {
      ...dto,
      invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : undefined,
      updatedBy,
    } as Partial<SiteInvoiceEntity>);
    return { message: INVOICE_RESPONSES.UPDATED };
  }

  async remove(id: string, deletedBy: string) {
    const inv = await this.findActiveById(id);
    this.assertEditable(inv);

    const childCheck = await this.dataSource.query(
      `
        SELECT 1 FROM book_payments WHERE "invoiceId" = $1 AND "deletedAt" IS NULL
        UNION ALL
        SELECT 1 FROM bank_transfers WHERE "invoiceId" = $1 AND "deletedAt" IS NULL
        LIMIT 1
      `,
      [id],
    );
    if (childCheck.length > 0) {
      throw new BadRequestException(INVOICE_ERRORS.CANNOT_DELETE_HAS_CHILDREN);
    }

    await this.invoiceRepository.update({ id }, { deletedBy });
    await this.invoiceRepository.softDelete({ id });
    return { message: INVOICE_RESPONSES.DELETED };
  }

  /**
   * Approve invoice — runs in a transaction with PO row locked so that
   * concurrent approvals respect the PO ceiling. (Plan §3.4 hardening #8)
   */
  async approve(id: string, dto: ApproveDto, approvedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const inv = await em.getRepository(SiteInvoiceEntity).findOne({
        where: { id, deletedAt: IsNull() },
      });
      if (!inv) throw new NotFoundException(INVOICE_ERRORS.NOT_FOUND);
      if (inv.approvalStatus === FinancialApprovalStatus.APPROVED) {
        throw new ConflictException(FINANCIAL_ERRORS.ALREADY_APPROVED);
      }
      // Rejection is terminal — a rejected doc is locked and cannot be resurrected.
      if (inv.approvalStatus === FinancialApprovalStatus.REJECTED) {
        throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_APPROVE_REJECTED);
      }

      // "No Invoice" case (FE checkbox): explicit 0/0 on both amounts means the JMC's work
      // will be billed later via a future combined invoice — this entry never gets a real
      // invoiceNumber/date/attachment. Explicit 0 (not null) is the signal, so an in-progress
      // draft that simply hasn't been filled in yet still gets blocked below as normal.
      const isZeroValueInvoice =
        inv.taxableAmount !== null &&
        Number(inv.taxableAmount) === 0 &&
        inv.totalAmount !== null &&
        Number(inv.totalAmount) === 0;

      // Invoice must be complete before it can be approved
      if (
        !isZeroValueInvoice &&
        (inv.invoiceNumber == null ||
          inv.invoiceDate == null ||
          inv.taxableAmount == null ||
          inv.totalAmount == null ||
          inv.fileKey == null ||
          inv.fileName == null)
      ) {
        throw new BadRequestException(INVOICE_ERRORS.INVOICE_INCOMPLETE);
      }

      // Bottom-up chain: JMC must be APPROVED before Invoice can be approved
      const jmc = await em.getRepository(JmcEntity).findOne({
        where: { id: inv.jmcId, deletedAt: IsNull() },
      });
      if (!jmc || jmc.approvalStatus !== FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(INVOICE_ERRORS.JMC_NOT_APPROVED_FOR_APPROVAL);
      }

      // Lock PO + assert ceiling (also validates PO is APPROVED)
      const po = await this.poRepository.findOneForUpdate(inv.poId, em);
      if (!po) throw new NotFoundException(FINANCIAL_ERRORS.PARENT_NOT_FOUND);
      const newInvoicedTotal = Number(po.invoicedTotal) + Number(inv.totalAmount);
      if (roundInr(newInvoicedTotal) > roundInr(Number(po.totalAmount))) {
        throw new BadRequestException(
          poCeilingMessage(po.totalAmount, po.invoicedTotal, inv.totalAmount),
        );
      }

      // Approve invoice
      await em.getRepository(SiteInvoiceEntity).update(
        { id },
        {
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: approvedBy,
          approvalAt: new Date(),
          approvalReason: dto.reason ?? null,
          isLocked: true,
          unlockRequestedAt: null,
          unlockRequestedBy: null,
          unlockReason: null,
          updatedBy: approvedBy,
        },
      );

      // Maintain PO rollup
      await this.poRepository.adjustRollups(
        inv.poId,
        { invoicedTotal: Number(inv.totalAmount), lastInvoiceAt: new Date() },
        em,
      );

      // Approval deliberately does NOT settle advances. Deciding which advance clears which
      // invoice is a business judgement — it is done explicitly via settleAdvance().

      // Project GST + TDS register entries atomically with approval.
      await this.projectGstRegisterEntry(inv, em);
      await this.projectTdsRegisterEntry(inv, em);

      return { message: INVOICE_RESPONSES.APPROVED };
    });
  }

  private async projectGstRegisterEntry(
    inv: SiteInvoiceEntity,
    em: import('typeorm').EntityManager,
  ) {
    // Always delete the existing unverified/unpaid entry first.
    // This ensures re-approval after editing picks up new taxable/gst amounts,
    // a shifted invoice date (FY partition change), or party changes.
    // Safe no-op if the entry is verified or already payment-released.
    await em.query(deleteGstRegisterEntryForInvoiceQuery, [inv.id]);

    if (Number(inv.gstAmount) === 0) return; // no GST — entry cleaned up above, nothing to insert

    const invoiceDate = new Date(inv.invoiceDate);
    const invoiceMonth = `${invoiceDate.getUTCFullYear()}-${String(
      invoiceDate.getUTCMonth() + 1,
    ).padStart(2, '0')}`;
    const financialYear = getFinancialYear(invoiceDate);
    const gstType = inv.partyType === PartyType.PURCHASE ? GstType.GST_3B : GstType.GST_1;

    // Always pending: portal verification is needed whether or not GST was held. The hold flag
    // only decides whether the amount is later settled through the GST register.
    await em.query(insertGstRegisterEntryQuery, [
      inv.id,
      inv.siteId,
      inv.partyType,
      inv.contractorId ?? null,
      inv.vendorId ?? null,
      invoiceMonth,
      financialYear,
      gstType,
      Number(inv.taxableAmount),
      Number(inv.gstAmount),
      Boolean(inv.isGstHold),
    ]);
  }

  private async projectTdsRegisterEntry(
    inv: SiteInvoiceEntity,
    em: import('typeorm').EntityManager,
  ) {
    if (Number(inv.tdsAmount ?? 0) === 0) return;

    // Delete any existing unverified/unpaid invoice-level TDS entry first.
    // Re-approval after an edit picks up the updated taxable/tds amounts.
    await em.query(deleteTdsRegisterEntryForInvoiceQuery, [inv.id]);

    const invoiceDate = new Date(inv.invoiceDate);
    const invoiceMonth = `${invoiceDate.getUTCFullYear()}-${String(
      invoiceDate.getUTCMonth() + 1,
    ).padStart(2, '0')}`;
    const financialYear = getFinancialYear(invoiceDate);

    await em.query(insertTdsRegisterEntryFromInvoiceQuery, [
      inv.id,
      inv.siteId,
      inv.partyType,
      inv.contractorId ?? null,
      inv.vendorId ?? null,
      invoiceMonth,
      financialYear,
      Number(inv.taxableAmount),
      Number(inv.tdsAmount),
    ]);
  }

  async reject(id: string, dto: RejectDto, rejectedBy: string) {
    const inv = await this.findActiveById(id);
    if (inv.approvalStatus === FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_REJECT_APPROVED);
    }
    if (inv.approvalStatus === FinancialApprovalStatus.REJECTED) {
      throw new ConflictException(FINANCIAL_ERRORS.ALREADY_REJECTED);
    }
    await this.invoiceRepository.update(
      { id },
      {
        approvalStatus: FinancialApprovalStatus.REJECTED,
        approvalBy: rejectedBy,
        approvalAt: new Date(),
        approvalReason: dto.reason,
        isLocked: true, // terminal — rejected docs stay locked
        updatedBy: rejectedBy,
      },
    );
    return { message: INVOICE_RESPONSES.REJECTED };
  }

  async rejectUnlock(id: string, rejectedBy: string) {
    const inv = await this.findActiveById(id);
    if (!inv.unlockRequestedAt) {
      throw new BadRequestException(FINANCIAL_ERRORS.UNLOCK_REJECT_NO_REQUEST);
    }
    await this.invoiceRepository.update(
      { id },
      {
        unlockRequestedAt: null,
        unlockRequestedBy: null,
        unlockReason: null,
        updatedBy: rejectedBy,
      },
    );
    return { message: INVOICE_RESPONSES.UNLOCK_REJECTED };
  }

  async requestUnlock(id: string, dto: UnlockRequestDto, requestedBy: string) {
    const inv = await this.findActiveById(id);
    if (!inv.isLocked || inv.approvalStatus !== FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(INVOICE_ERRORS.ONLY_APPROVED_LOCKED_CAN_REQUEST_UNLOCK);
    }
    // Checked here as well as at grant time, so the requester is told to unsettle now rather than
    // after waiting for an approver who would only hit the same wall.
    await this.assertNoAdvanceSettlements(id, this.dataSource.manager);

    await this.invoiceRepository.update(
      { id },
      {
        unlockRequestedAt: new Date(),
        unlockRequestedBy: requestedBy,
        unlockReason: dto.reason,
        updatedBy: requestedBy,
      },
    );
    return { message: INVOICE_RESPONSES.UNLOCK_REQUESTED };
  }

  /**
   * Grant unlock — also reverses the PO rollup since the invoice goes back to PENDING.
   */
  async grantUnlock(id: string, grantedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const inv = await em.getRepository(SiteInvoiceEntity).findOne({
        where: { id, deletedAt: IsNull() },
      });
      if (!inv) throw new NotFoundException(INVOICE_ERRORS.NOT_FOUND);
      if (!inv.unlockRequestedAt) {
        throw new BadRequestException(FINANCIAL_ERRORS.UNLOCK_NOT_REQUESTED);
      }

      // Reverse rollup if invoice was approved
      if (inv.approvalStatus === FinancialApprovalStatus.APPROVED) {
        await this.poRepository.findOneForUpdate(inv.poId, em);
        await this.poRepository.adjustRollups(
          inv.poId,
          { invoicedTotal: -Number(inv.totalAmount) },
          em,
        );

        // Settlements are NOT reversed automatically here. Unlocking makes the amount editable,
        // so a settlement recorded against the old figure must not survive — but silently undoing
        // it would be the system moving money on its own, which is the behaviour this feature was
        // deliberately moved away from. The user unsettles explicitly, then unlocks.
        await this.assertNoAdvanceSettlements(inv.id, em);

        // Block unlock if GST payment has already been released — the entry is
        // immutable and cannot be re-projected with edited amounts.
        const gstPaid = await em.query(
          `SELECT 1 FROM gst_register_entries
           WHERE "invoiceId" = $1
             AND ("gstPaymentId" IS NOT NULL OR "gstBookPaymentId" IS NOT NULL OR "gstBankTransferId" IS NOT NULL)
           LIMIT 1`,
          [id],
        );
        if (gstPaid.length > 0) {
          throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_UNLOCK_GST_PAID);
        }

        // Block unlock if TDS payment has already been released against this invoice's TDS entry.
        const tdsPaid = await em.query(
          `SELECT 1 FROM tds_register_entries
           WHERE "invoiceId" = $1
             AND "bookPaymentId" IS NULL
             AND "bankTransferId" IS NULL
             AND "tdsPaymentId" IS NOT NULL
           LIMIT 1`,
          [id],
        );
        if (tdsPaid.length > 0) {
          throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_UNLOCK_TDS_PAID);
        }

        // Wipe ALL GST entries for this invoice (verified or not — paid ones
        // are blocked above). On re-approval, projectGstRegisterEntry creates a
        // fresh row that reflects the post-edit amounts / invoice date.
        await em.query(`DELETE FROM gst_register_entries WHERE "invoiceId" = $1`, [id]);

        // Wipe invoice-level TDS entries. On re-approval, projectTdsRegisterEntry re-creates.
        await em.query(
          `DELETE FROM tds_register_entries
           WHERE "invoiceId" = $1 AND "bookPaymentId" IS NULL AND "bankTransferId" IS NULL`,
          [id],
        );
      }

      await em.getRepository(SiteInvoiceEntity).update(
        { id },
        {
          approvalStatus: FinancialApprovalStatus.PENDING,
          approvalBy: null,
          approvalAt: null,
          approvalReason: null,
          isLocked: false,
          unlockRequestedAt: null,
          unlockRequestedBy: null,
          unlockReason: null,
          updatedBy: grantedBy,
        },
      );

      return { message: INVOICE_RESPONSES.UNLOCK_GRANTED };
    });
  }

  // Helpers

  private async findActiveById(id: string): Promise<SiteInvoiceEntity> {
    const inv = await this.invoiceRepository.findOne({ where: { id, deletedAt: IsNull() } });
    if (!inv) throw new NotFoundException(INVOICE_ERRORS.NOT_FOUND);
    return inv;
  }

  private assertEditable(inv: SiteInvoiceEntity): void {
    if (inv.approvalStatus !== FinancialApprovalStatus.PENDING) {
      throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_DELETE_NOT_PENDING);
    }
    if (inv.isLocked) {
      throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_EDIT_LOCKED);
    }
  }

  private validateAmounts(taxable: number, gst: number, total: number): void {
    const expected = Number((Number(taxable) + Number(gst)).toFixed(2));
    const got = Number(Number(total).toFixed(2));
    if (expected !== got) {
      throw new BadRequestException(INVOICE_ERRORS.AMOUNT_VALIDATION_FAILED);
    }
  }

  /**
   * Soft ceiling check at create / update time.
   *
   * Sums ALL non-rejected, non-deleted invoices on the PO (excluding the
   * invoice being edited, if any) and compares against PO.totalAmount.
   *
   * This is a user-friendly guard so operators see the error immediately.
   * The hard, race-condition-proof check still runs inside the approval
   * transaction with a pessimistic PO lock (approve() method).
   *
   * @param poId          - PO the invoice belongs to
   * @param newTotal      - totalAmount of the invoice being saved
   * @param excludeId     - id of the invoice being updated (null on create)
   */
  /**
   * Refuses an invoice number another live invoice already uses: any sale invoice for SALE (our
   * own series), the same contractor/vendor for PURCHASE (each vendor has its own series). A blank
   * number is allowed — the invoice can be saved as a draft and completed before approval.
   */
  private async assertInvoiceNumberUnique(
    invoiceNumber: string | null | undefined,
    party: Pick<SiteInvoiceEntity, 'partyType' | 'contractorId' | 'vendorId'>,
    excludeId: string | null,
    em?: EntityManager,
  ): Promise<void> {
    const number = invoiceNumber?.trim();
    if (!number) return;

    const rows: { invoiceNumber: string }[] = await (em ?? this.dataSource).query(
      findDuplicateInvoiceNumberQuery,
      [number, party.partyType, party.contractorId ?? null, party.vendorId ?? null, excludeId],
    );
    if (rows.length === 0) return;

    const message =
      party.partyType === PartyType.SALE
        ? INVOICE_ERRORS.SALE_INVOICE_NUMBER_EXISTS
        : INVOICE_ERRORS.PURCHASE_INVOICE_NUMBER_EXISTS;
    throw new ConflictException(message.replace('{invoiceNumber}', number));
  }

  private async assertPoCeiling(
    poId: string,
    newTotal: number,
    excludeId: string | null,
  ): Promise<void> {
    // Load PO total amount
    const [poRow] = await this.dataSource.query<{ totalAmount: string }[]>(
      `SELECT "totalAmount" FROM purchase_orders WHERE id = $1 AND "deletedAt" IS NULL`,
      [poId],
    );
    if (!poRow) return; // PO vanished — approve() will catch it with a lock

    // Sum all non-rejected invoices on this PO (pending + approved)
    const [sumRow] = await this.dataSource.query<{ existing: string }[]>(
      `SELECT COALESCE(SUM("totalAmount"), 0) AS existing
         FROM site_invoices
        WHERE "poId" = $1
          AND "deletedAt" IS NULL
          AND "approvalStatus" != 'REJECTED'
          ${excludeId ? `AND id != $2` : ''}`,
      excludeId ? [poId, excludeId] : [poId],
    );

    const existing = Number(sumRow?.existing ?? 0);
    const poTotal = Number(poRow.totalAmount);

    if (roundInr(existing + Number(newTotal)) > roundInr(poTotal)) {
      throw new BadRequestException(
        INVOICE_ERRORS.PO_CEILING_EXCEEDED_ON_SAVE.replace('{poTotal}', formatInr(poTotal))
          .replace('{existing}', formatInr(existing))
          .replace('{remaining}', formatInr(Math.max(0, roundInr(poTotal - existing))))
          .replace('{requested}', formatInr(newTotal)),
      );
    }
  }

  /**
   * Dropdown endpoint — returns Invoices for a site with eligibility flags.
   *
   * forDocument = "book-payment"                   → PURCHASE invoices. Eligible: APPROVED + bookedTotal < ceiling (isGstHold=true: taxable−tds; isGstHold=false: taxable+gst−tds).
   * forDocument = "bank-transfer" + PURCHASE        → PURCHASE invoices booked but not yet paid. Eligible: APPROVED + bookedTotal > 0 + paidTotal < bookedTotal.
   * forDocument = "bank-transfer" + SALE (default)  → SALE invoices. Eligible: APPROVED + paidTotal < taxableAmount − tdsAmount.
   */
  async getDropdown(
    siteId: string,
    requestedFor: 'book-payment' | 'bank-transfer' | undefined,
    partyTypeOverride?: 'PURCHASE' | 'SALE',
  ) {
    // A vendor invoice asked for with no `forDocument` (the payment request form) ends up as a
    // book payment once the request is approved, so it is measured like one: net payable less
    // advances settled and bookings already made. Falling through to the sale arithmetic ignored
    // the advances and showed a fully-settled invoice as still owing.
    const forDocument =
      requestedFor ?? (partyTypeOverride === 'PURCHASE' ? 'book-payment' : 'bank-transfer');
    const partyType = partyTypeOverride ?? (forDocument === 'book-payment' ? 'PURCHASE' : 'SALE');

    const isPurchaseBankTransfer = forDocument === 'bank-transfer' && partyType === 'PURCHASE';

    const rows = await this.dataSource.query(
      `
      SELECT
        i.id,
        i."invoiceNumber",
        i."invoiceDate",
        i."partyType",
        i."taxableAmount",
        i."gstAmount",
        i."tdsAmount",
        i."totalAmount",
        i."bookedTotal",
        i."paidTotal",
        i."advanceSettledAmount",
        i."isGstHold",
        i."approvalStatus",
        COALESCE(${partyNameSql('c')}, ${partyNameSql('v')}) AS "partyName",
        COALESCE(adv.balance, 0) AS "unsettledAdvanceBalance",
        adv.numbers              AS "unsettledAdvanceNumbers",
        CASE
          WHEN i."approvalStatus" != 'APPROVED'                                                                                           THEN false
          WHEN $3 = 'book-payment' AND i."bookedTotal" + COALESCE(i."advanceSettledAmount", 0) >= CASE WHEN i."isGstHold" THEN i."taxableAmount" - COALESCE(i."tdsAmount", 0) ELSE i."taxableAmount" + COALESCE(i."gstAmount", 0) - COALESCE(i."tdsAmount", 0) END THEN false
          WHEN $3 = 'book-payment' AND COALESCE(adv.balance, 0) > 0                                                                      THEN false
          WHEN $3 = 'bank-transfer' AND $4 = 'PURCHASE'  AND i."bookedTotal" = 0                                                         THEN false
          WHEN $3 = 'bank-transfer' AND $4 = 'PURCHASE'  AND i."paidTotal"   >= i."bookedTotal"                                          THEN false
          WHEN $3 = 'bank-transfer' AND $4 != 'PURCHASE' AND i."paidTotal" + COALESCE(i."advanceSettledAmount", 0) >= CASE WHEN i."isGstHold" THEN i."taxableAmount" - COALESCE(i."tdsAmount", 0) ELSE i."taxableAmount" + COALESCE(i."gstAmount", 0) - COALESCE(i."tdsAmount", 0) END THEN false
          WHEN $3 = 'bank-transfer' AND $4 != 'PURCHASE' AND COALESCE(adv.balance, 0) > 0 THEN false
          ELSE true
        END AS eligible,
        CASE
          WHEN i."approvalStatus" = 'PENDING'  THEN 'Invoice is pending admin approval'
          WHEN i."approvalStatus" = 'REJECTED' THEN 'Invoice was rejected'
          WHEN $3 = 'book-payment' AND i."bookedTotal" + COALESCE(i."advanceSettledAmount", 0) >= CASE WHEN i."isGstHold" THEN i."taxableAmount" - COALESCE(i."tdsAmount", 0) ELSE i."taxableAmount" + COALESCE(i."gstAmount", 0) - COALESCE(i."tdsAmount", 0) END
            THEN 'Invoice fully covered — booked and settled advances already equal the net payable'
          WHEN $3 = 'bank-transfer' AND $4 = 'PURCHASE' AND i."bookedTotal" = 0
            THEN 'Invoice not yet booked — do a Book Payment first'
          WHEN $3 = 'bank-transfer' AND $4 = 'PURCHASE' AND i."paidTotal" >= i."bookedTotal"
            THEN 'Invoice fully paid — booked amount exhausted'
          WHEN $3 = 'bank-transfer' AND $4 != 'PURCHASE' AND i."paidTotal" + COALESCE(i."advanceSettledAmount", 0) >= CASE WHEN i."isGstHold" THEN i."taxableAmount" - COALESCE(i."tdsAmount", 0) ELSE i."taxableAmount" + COALESCE(i."gstAmount", 0) - COALESCE(i."tdsAmount", 0) END
            THEN 'Invoice fully received — receipts and settled advances already equal the net receivable'
          ELSE NULL
        END AS reason
      FROM site_invoices i
      LEFT JOIN contractors c ON c.id = i."contractorId" AND c."deletedAt" IS NULL
      LEFT JOIN vendors     v ON v.id = i."vendorId"     AND v."deletedAt" IS NULL
      -- Approved advances on the invoice's PO that still have a balance. A vendor invoice cannot be
      -- booked while any exist — the advance has to be settled against it first (see
      -- BookPaymentService.assertNoUnsettledAdvance, which enforces the same rule). A contractor
      -- invoice cannot take a receipt while money received as advance is not settled yet (see
      -- BankTransferService.assertNoUnsettledContractorAdvance); only received money counts there.
      LEFT JOIN LATERAL (
        SELECT SUM(x.balance) AS balance,
               string_agg(x."advanceNumber", ', ' ORDER BY x."advanceDate", x."createdAt") AS numbers
          FROM (
            SELECT a."advanceNumber", a."advanceDate", a."createdAt",
                   CASE WHEN a."partyType" = 'SALE'
                        THEN LEAST(a.amount, COALESCE((
                               SELECT SUM(m."transferAmount") FROM (${ADVANCE_MONEY_MOVED_SQL}) m
                                WHERE m."advancePaymentId" = a.id), 0)) - a."settledAmount"
                        ELSE a.amount - a."settledAmount" END AS balance
              FROM advance_payments a
             WHERE a."poId" = i."poId"
               AND a."deletedAt" IS NULL
               AND a."approvalStatus" = 'APPROVED'
               AND a.amount - a."settledAmount" > 0
          ) x
         WHERE x.balance > 0
      ) adv ON true
      WHERE i."siteId"    = $1
        AND i."partyType" = $2
        AND i."deletedAt" IS NULL
        AND i."invoiceNumber" IS NOT NULL
      ORDER BY i."createdAt" DESC
      `,
      [siteId, partyType, forDocument, partyType],
    );

    return {
      records: rows.map((r: any) => ({
        id: r.id,
        label: `${r.invoiceNumber} — ${r.partyName ?? 'Unknown'}`,
        eligible: r.eligible,
        // Built here rather than in SQL so the amount reads as ₹1,23,456.00 like every other message.
        reason:
          r.reason ??
          (Number(r.unsettledAdvanceBalance) > 0 &&
          (forDocument === 'book-payment' ||
            (forDocument === 'bank-transfer' && partyType === 'SALE'))
            ? (forDocument === 'book-payment'
                ? INVOICE_ERRORS.BOOK_BLOCKED_UNSETTLED_ADVANCE
                : INVOICE_ERRORS.RECEIPT_BLOCKED_UNSETTLED_ADVANCE
              )
                .replace('{balance}', formatInr(Number(r.unsettledAdvanceBalance)))
                .replace('{advances}', r.unsettledAdvanceNumbers ?? '')
            : null),
        meta: {
          unsettledAdvanceBalance: roundInr(Number(r.unsettledAdvanceBalance ?? 0)),
          invoiceNumber: r.invoiceNumber,
          partyType: r.partyType,
          partyName: r.partyName,
          taxableAmount: Number(r.taxableAmount),
          gstAmount: Number(r.gstAmount ?? 0),
          tdsAmount: Number(r.tdsAmount ?? 0),
          totalAmount: Number(r.totalAmount),
          bookedTotal: Number(r.bookedTotal),
          paidTotal: Number(r.paidTotal),
          advanceSettledAmount: Number(r.advanceSettledAmount ?? 0),
          isGstHold: r.isGstHold ?? false,
          // Rounded to paise: the raw float difference (e.g. 16285.399999999994) was pre-filled
          // into the form and compared against the server's ceiling.
          remaining: roundInr(
            isPurchaseBankTransfer
              ? Number(r.bookedTotal) - Number(r.paidTotal)
              : forDocument === 'book-payment'
              ? // Same arithmetic as BookPaymentService.create's ceiling: an advance settled against
                // this invoice has already paid that part, so it is not left to book.
                (r.isGstHold
                  ? Number(r.taxableAmount) - Number(r.tdsAmount ?? 0)
                  : Number(r.taxableAmount) + Number(r.gstAmount ?? 0) - Number(r.tdsAmount ?? 0)) -
                Number(r.advanceSettledAmount ?? 0) -
                Number(r.bookedTotal)
              : (r.isGstHold
                  ? Number(r.taxableAmount) - Number(r.tdsAmount ?? 0)
                  : Number(r.taxableAmount) + Number(r.gstAmount ?? 0) - Number(r.tdsAmount ?? 0)) -
                Number(r.advanceSettledAmount ?? 0) -
                Number(r.paidTotal),
          ),
          approvalStatus: r.approvalStatus,
        },
      })),
    };
  }
}
