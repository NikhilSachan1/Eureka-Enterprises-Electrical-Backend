import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  Between,
  DataSource,
  EntityManager,
  ILike,
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Raw,
  Equal,
} from 'typeorm';
import { AdvancePaymentRepository } from './advance-payment.repository';
import { AdvancePaymentEntity } from './entities/advance-payment.entity';
import { CreateAdvancePaymentDto, UpdateAdvancePaymentDto, GetAdvancePaymentDto } from './dto';
import {
  ADVANCE_PAYMENT_ERRORS,
  ADVANCE_PAYMENT_RESPONSES,
  AdvanceClosureType,
} from './constants/advance-payment.constants';
import { AdvanceClosureInfo, AdvanceClosureInfoRow } from './types/advance-closure-info.types';
import { PurchaseOrderEntity } from 'src/modules/purchase-orders/entities/purchase-order.entity';
import {
  PartyType,
  FinancialApprovalStatus,
} from 'src/modules/common/financials/financial.constants';
import {
  checkSiteCreateAccess,
  resolveReadableSiteFilter,
} from 'src/modules/common/financials/site-access.helper';
import { formatInr, roundInr } from 'src/modules/common/financials/amount-format.helper';
import { formatUser } from 'src/modules/common/financials/user-format.helper';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import {
  parseSearchAmount,
  withListSearch,
} from 'src/modules/common/financials/list-search.helper';
import { RejectDto } from 'src/modules/purchase-orders/dto/approval.dto';
import { PurchaseOrderRepository } from 'src/modules/purchase-orders/purchase-order.repository';
import { BookPaymentService } from 'src/modules/book-payments/book-payment.service';
import { partyNameSql } from 'src/modules/common/financials/party-name.helper';
import { ADVANCE_MONEY_MOVED_SQL } from 'src/modules/common/financials/advance-closure.helper';
import { buildListOrder } from 'src/modules/common/financials/list-order.helper';

const ADVANCE_RELATIONS = [
  'po',
  'site',
  'site.company',
  'vendor',
  'contractor',
  'createdByUser',
  'approvalByUser',
];

@Injectable()
export class AdvancePaymentService {
  private readonly logger = new Logger(AdvancePaymentService.name);

  constructor(
    private readonly advanceRepository: AdvancePaymentRepository,
    private readonly poRepository: PurchaseOrderRepository,
    private readonly bookPaymentService: BookPaymentService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  // ─────────────────────────── validation helpers ───────────────────────────

  /**
   * Postgres unique-violation SQLSTATE. The repository wraps failures in an
   * InternalServerErrorException, so the driver error is looked for on the cause too.
   */
  private isUniqueViolation(error: unknown): boolean {
    const code = (error as { code?: string })?.code;
    const causeCode = ((error as { cause?: { code?: string } })?.cause ?? {})?.code;
    return code === '23505' || causeCode === '23505';
  }

  /**
   * The advance number comes from the caller, so nothing stops two people entering the same one.
   *
   * `UQ_ADVANCE_PAYMENTS_NUMBER` is the real guarantee — a partial unique index over live rows —
   * but on its own it surfaces as a raw 500. This turns the ordinary case into a readable 400
   * before anything is written. The index still wins the genuine race between two simultaneous
   * creates; that path is translated in `create()`.
   *
   * Soft-deleted rows are excluded, matching the index: deleting an advance frees its number.
   *
   * Compared trimmed and case-blind, so `adv#jp1l` clashes with `ADV#JP1L`. The index itself is
   * exact-match, so it only backs this up for an identical spelling.
   */
  private async assertAdvanceNumberFree(
    advanceNumber: string,
    em?: EntityManager,
    excludeId?: string,
  ): Promise<void> {
    const existing = await (em ?? this.dataSource).getRepository(AdvancePaymentEntity).findOne({
      where: {
        advanceNumber: Raw((column) => `UPPER(TRIM(${column})) = UPPER(TRIM(:advanceNumber))`, {
          advanceNumber,
        }),
        deletedAt: IsNull(),
      },
      select: { id: true },
    });

    if (existing && existing.id !== excludeId) {
      throw new BadRequestException(
        ADVANCE_PAYMENT_ERRORS.DUPLICATE_NUMBER.replace('{advanceNumber}', advanceNumber),
      );
    }
  }

  /**
   * The PO an advance may be raised against: it must exist and be APPROVED. Its side decides the
   * advance's side — a PURCHASE PO gives a vendor advance, a SALE PO a contractor advance. When the
   * caller says which side it means (`expectedSide`), the PO has to be on it.
   *
   * Approval matters because the headroom check below is computed from PO totals, and those are
   * not meaningful until the PO itself is approved — moving advance money against a PO that is
   * later rejected would leave money out against nothing.
   */
  private async loadEligiblePo(
    poId: string,
    em?: EntityManager,
    expectedSide?: PartyType,
  ): Promise<PurchaseOrderEntity> {
    const po = await (em ?? this.dataSource)
      .getRepository(PurchaseOrderEntity)
      .findOne({ where: { id: poId, deletedAt: IsNull() } });

    if (!po) throw new NotFoundException(ADVANCE_PAYMENT_ERRORS.PO_NOT_FOUND);
    if (po.partyType !== PartyType.PURCHASE && po.partyType !== PartyType.SALE) {
      throw new BadRequestException(ADVANCE_PAYMENT_ERRORS.PO_NOT_PURCHASE);
    }
    if (expectedSide && po.partyType !== expectedSide) {
      throw new BadRequestException(
        ADVANCE_PAYMENT_ERRORS.PO_SIDE_MISMATCH.replace('{poSide}', po.partyType).replace(
          '{side}',
          expectedSide,
        ),
      );
    }
    if (po.approvalStatus !== FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(
        ADVANCE_PAYMENT_ERRORS.PO_NOT_APPROVED.replace(
          '{status}',
          String(po.approvalStatus).toLowerCase(),
        ),
      );
    }
    return po;
  }

  /**
   * An advance may draw against two things:
   *   1. the part of the PO not yet invoiced, and
   *   2. what approved invoices on the PO still owe (not yet booked / received or covered by an
   *      advance) — the advance gets settled against that due instead of the money moving twice.
   * Other approved advances' unsettled balances compete for the same room, so they come off.
   *
   * (2) is safe because an invoice cannot be booked (vendor) or receive money (contractor) while
   * an advance on its PO has a balance — the advance must be settled first.
   *
   * Re-run at approval as well as create, because several advances can sit PENDING at once and
   * each would pass the create-time check in isolation.
   */
  private async assertWithinPoLimit(
    po: PurchaseOrderEntity,
    amount: number,
    em?: EntityManager,
    excludeAdvanceId?: string,
  ): Promise<void> {
    const [otherUnsettled, openInvoiceDue] = await Promise.all([
      this.advanceRepository.sumUnsettledApprovedByPo(po.id, em, excludeAdvanceId),
      this.advanceRepository.sumOpenInvoiceDueByPo(po.id, po.partyType, em),
    ]);
    const poTotal = Number(po.totalAmount ?? 0);
    const invoiced = Number(po.invoicedTotal ?? 0);
    const uninvoiced = Math.max(0, poTotal - invoiced);
    const available = roundInr(uninvoiced + openInvoiceDue - otherUnsettled);

    if (roundInr(amount) > available) {
      throw new BadRequestException(
        ADVANCE_PAYMENT_ERRORS.EXCEEDS_PO_LIMIT.replace('{requested}', formatInr(amount))
          .replace('{poTotal}', formatInr(poTotal))
          .replace('{invoiced}', formatInr(invoiced))
          .replace('{openDue}', formatInr(openInvoiceDue))
          .replace('{advanced}', formatInr(otherUnsettled))
          // {available} appears twice in the message (the limit, then the working), so replace all.
          .replace(/\{available\}/g, formatInr(Math.max(0, available))),
      );
    }
  }

  /**
   * Creating an advance is reserved for the site's Project Manager; office roles bypass via
   * `activeRole`, exactly as PO creation and site-vendor assignment do.
   *
   * "Project Manager" is a site_allocations role, not a system role, so the permission on the route
   * is necessarily coarse — this is what narrows it to the PM of *this* site.
   */
  private async assertSiteAccess(siteId: string, userId: string, activeRole?: string) {
    const { allowed, reason } = await checkSiteCreateAccess(this.dataSource, userId, siteId, {
      requirePm: true,
      activeRole,
    });
    if (!allowed) {
      throw new ForbiddenException(reason ?? 'Not allowed to record an advance for this site');
    }
  }

  /**
   * An advance is frozen once money has moved or it has been reconciled. Both conditions are
   * checked because they are independent: a booking can exist without settlement and vice versa.
   * A contractor advance has no booking — money moving means a receipt recorded against it.
   */
  private async assertMutable(advance: AdvancePaymentEntity, em?: EntityManager): Promise<void> {
    if (advance.hasBookPayment) {
      throw new BadRequestException(ADVANCE_PAYMENT_ERRORS.LOCKED_HAS_BOOK_PAYMENT);
    }
    if (advance.partyType === PartyType.SALE) {
      const received = await this.advanceRepository.sumPaidByAdvance(advance.id, em);
      if (received > 0) {
        throw new BadRequestException(
          ADVANCE_PAYMENT_ERRORS.LOCKED_HAS_RECEIPT.replace('{received}', formatInr(received)),
        );
      }
    }
    if (Number(advance.settledAmount) > 0) {
      throw new BadRequestException(
        ADVANCE_PAYMENT_ERRORS.LOCKED_SETTLED.replace(
          '{settled}',
          formatInr(Number(advance.settledAmount)),
        ),
      );
    }
  }

  private async findActiveOrFail(id: string): Promise<AdvancePaymentEntity> {
    const advance = await this.advanceRepository.findOne({
      where: { id, deletedAt: IsNull() },
    });
    if (!advance) throw new NotFoundException(ADVANCE_PAYMENT_ERRORS.NOT_FOUND);
    return advance;
  }

  // ─────────────────────────────── commands ───────────────────────────────

  async create(dto: CreateAdvancePaymentDto, createdBy: string, activeRole?: string) {
    return await this.dataSource.transaction(async (em) => {
      const po = await this.loadEligiblePo(dto.poId, em, dto.partyType);
      await this.assertSiteAccess(po.siteId, createdBy, activeRole);
      await this.assertWithinPoLimit(po, Number(dto.amount), em);

      const advanceNumber = dto.advanceNumber.trim();
      await this.assertAdvanceNumberFree(advanceNumber, em);
      const isSale = po.partyType === PartyType.SALE;

      let created: AdvancePaymentEntity;
      try {
        created = await this.advanceRepository.create(
          {
            advanceNumber,
            vendorAdvanceNumber: dto.vendorAdvanceNumber?.trim() || null,
            partyType: po.partyType,
            poId: po.id,
            siteId: po.siteId,
            vendorId: isSale ? null : po.vendorId,
            contractorId: isSale ? po.contractorId : null,
            advanceDate: new Date(dto.advanceDate),
            amount: Number(dto.amount),
            settledAmount: 0,
            fileKey: dto.fileKey ?? null,
            fileName: dto.fileName ?? null,
            remarks: dto.remarks ?? null,
            approvalStatus: FinancialApprovalStatus.PENDING,
            hasBookPayment: false,
            createdBy,
          },
          em,
        );
      } catch (error) {
        // Two simultaneous creates can both clear the check above; the unique index decides, and
        // the loser is translated here. Nothing is read from `em` in this branch — a constraint
        // violation aborts the transaction, so any further query on it would fail with 25P02 and
        // replace this 400 with a 500.
        if (this.isUniqueViolation(error)) {
          throw new BadRequestException(
            ADVANCE_PAYMENT_ERRORS.DUPLICATE_NUMBER.replace('{advanceNumber}', advanceNumber),
          );
        }
        throw error;
      }

      return {
        message: ADVANCE_PAYMENT_RESPONSES.CREATED,
        id: created.id,
        advanceNumber: created.advanceNumber,
      };
    });
  }

  async update(id: string, dto: UpdateAdvancePaymentDto, updatedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const advance = await this.advanceRepository.findOneForUpdate(id, em);
      if (!advance) throw new NotFoundException(ADVANCE_PAYMENT_ERRORS.NOT_FOUND);
      await this.assertMutable(advance, em);

      // A raised amount has to re-clear the PO headroom, excluding this advance's own contribution
      // so it is not counted against itself.
      if (dto.amount !== undefined && Number(dto.amount) !== Number(advance.amount)) {
        const po = await this.loadEligiblePo(advance.poId, em);
        await this.assertWithinPoLimit(po, Number(dto.amount), em, advance.id);
      }

      // An approved advance is already counted in the PO's advancePaidTotal, so a changed amount
      // has to move the rollup by the difference. A pending one contributes nothing yet.
      if (
        dto.amount !== undefined &&
        Number(dto.amount) !== Number(advance.amount) &&
        advance.approvalStatus === FinancialApprovalStatus.APPROVED
      ) {
        await this.poRepository.adjustRollups(
          advance.poId,
          { advancePaidTotal: Number(dto.amount) - Number(advance.amount) },
          em,
        );
      }

      await this.advanceRepository.update(
        { id },
        {
          ...(dto.advanceDate !== undefined ? { advanceDate: new Date(dto.advanceDate) } : {}),
          ...(dto.amount !== undefined ? { amount: Number(dto.amount) } : {}),
          ...(dto.vendorAdvanceNumber !== undefined
            ? { vendorAdvanceNumber: dto.vendorAdvanceNumber?.trim() || null }
            : {}),
          ...(dto.fileKey !== undefined ? { fileKey: dto.fileKey } : {}),
          ...(dto.fileName !== undefined ? { fileName: dto.fileName } : {}),
          ...(dto.remarks !== undefined ? { remarks: dto.remarks } : {}),
          updatedBy,
        },
        em,
      );

      return { message: ADVANCE_PAYMENT_RESPONSES.UPDATED };
    });
  }

  async remove(id: string, deletedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const advance = await this.advanceRepository.findOneForUpdate(id, em);
      if (!advance) throw new NotFoundException(ADVANCE_PAYMENT_ERRORS.NOT_FOUND);
      await this.assertMutable(advance, em);

      // Deleting an approved advance takes its money back out of the PO rollup; a pending one was
      // never in it.
      if (advance.approvalStatus === FinancialApprovalStatus.APPROVED) {
        await this.poRepository.adjustRollups(
          advance.poId,
          { advancePaidTotal: -Number(advance.amount) },
          em,
        );
      }

      await this.advanceRepository.update({ id }, { deletedBy }, em);
      await this.advanceRepository.softDelete({ id }, em);

      return { message: ADVANCE_PAYMENT_RESPONSES.DELETED };
    });
  }

  async approve(id: string, approvedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const advance = await this.advanceRepository.findOneForUpdate(id, em);
      if (!advance) throw new NotFoundException(ADVANCE_PAYMENT_ERRORS.NOT_FOUND);

      if (advance.approvalStatus === FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(ADVANCE_PAYMENT_ERRORS.ALREADY_APPROVED);
      }

      // Re-check the ceiling here, not just at create: other advances on this PO may have been
      // approved in between, and each would have passed its own create-time check in isolation.
      const po = await this.loadEligiblePo(advance.poId, em);
      await this.assertWithinPoLimit(po, Number(advance.amount), em, advance.id);

      await this.advanceRepository.update(
        { id },
        {
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: approvedBy,
          approvalAt: new Date(),
          rejectionReason: null,
          updatedBy: approvedBy,
        },
        em,
      );

      // Approval is the point the money becomes committed against the PO — the headroom check
      // counts APPROVED advances only, so the rollup follows the same rule.
      await this.poRepository.adjustRollups(
        advance.poId,
        { advancePaidTotal: Number(advance.amount) },
        em,
      );

      // A contractor advance is money coming in: nothing to book or pay. The receipts are recorded
      // against it (bank transfers received) as the money arrives.
      if (advance.partyType === PartyType.SALE) {
        this.logger.log(`Contractor advance ${advance.advanceNumber} approved by ${approvedBy}`);
        return { message: ADVANCE_PAYMENT_RESPONSES.APPROVED_RECORD_RECEIPT, bookPaymentId: null };
      }

      // Every payable amount in this system leaves through Book Payment → Payment Sheet → Bank
      // Transfer. An approved advance is a payable amount, so approval opens that route for it
      // instead of waiting for someone to book it by hand. Same transaction as the approval: an
      // approval with no payable row, or a payable row from an approval that rolled back, is worse
      // than neither happening.
      //
      // Already-booked advances are skipped rather than refused — the manual booking route still
      // exists, and an advance that was booked before this ran must not be double-booked.
      const alreadyBooked = await this.bookPaymentService.sumBookedForAdvance(advance.id, em);
      let bookPaymentId: string | null = null;
      if (alreadyBooked <= 0) {
        const booked = await this.bookPaymentService.bookAdvanceWithin(em, {
          advancePaymentId: advance.id,
          transferAmount: Number(advance.amount),
          bookingDate: new Date(),
          remarks: ADVANCE_PAYMENT_RESPONSES.AUTO_BOOKED_REMARK.replace(
            '{advanceNumber}',
            advance.advanceNumber,
          ),
          createdBy: approvedBy,
        });
        bookPaymentId = booked.id;
      }

      this.logger.log(
        `Advance ${advance.advanceNumber} approved by ${approvedBy}` +
          (bookPaymentId ? ` — book payment ${bookPaymentId} created` : ' — already booked'),
      );
      return { message: ADVANCE_PAYMENT_RESPONSES.APPROVED, bookPaymentId };
    });
  }

  async reject(id: string, dto: RejectDto, rejectedBy: string) {
    // Transactional because rejecting an already-approved advance also has to take its money back
    // out of the PO rollup, and the two must not be able to diverge.
    return await this.dataSource.transaction(async (em) => {
      const advance = await this.advanceRepository.findOneForUpdate(id, em);
      if (!advance) throw new NotFoundException(ADVANCE_PAYMENT_ERRORS.NOT_FOUND);

      if (advance.approvalStatus === FinancialApprovalStatus.REJECTED) {
        throw new BadRequestException(ADVANCE_PAYMENT_ERRORS.ALREADY_REJECTED);
      }
      // Rejecting after money has moved would strand a booked payment against a dead document.
      await this.assertMutable(advance, em);

      if (!dto?.reason?.trim()) {
        throw new BadRequestException(ADVANCE_PAYMENT_ERRORS.REJECT_REASON_REQUIRED);
      }

      if (advance.approvalStatus === FinancialApprovalStatus.APPROVED) {
        await this.poRepository.adjustRollups(
          advance.poId,
          { advancePaidTotal: -Number(advance.amount) },
          em,
        );
      }

      await this.advanceRepository.update(
        { id },
        {
          approvalStatus: FinancialApprovalStatus.REJECTED,
          approvalBy: rejectedBy,
          approvalAt: new Date(),
          rejectionReason: dto.reason.trim(),
          updatedBy: rejectedBy,
        },
        em,
      );

      return { message: ADVANCE_PAYMENT_RESPONSES.REJECTED };
    });
  }

  // ──────────────────────────────── queries ────────────────────────────────

  /**
   * The advances on a PO, for the "which advance do I settle?" picker — the same shape as the
   * PO → JMC, JMC → invoice and invoice → book-payment dropdowns: every row is returned, with
   * `eligible` and a `reason` when it is not, so the user sees *why* an advance cannot be picked
   * instead of wondering where it went.
   *
   * `invoiceId` is optional. Given one, the PO is taken from the invoice (the settle screen already
   * knows the invoice, not the PO) and each row also carries `maxSettleableAmount` — the smaller of
   * the advance's balance and the invoice's remaining due, which is exactly the cap the settle
   * endpoint enforces.
   */
  async getDropdown(poId?: string, invoiceId?: string) {
    let resolvedPoId = poId;
    let invoice: {
      id: string;
      invoiceNumber: string | null;
      poId: string | null;
      due: string;
    } | null = null;

    if (invoiceId) {
      // Due = net payable less advances settled and money already booked (vendor) / received
      // (contractor) — the same figure SiteInvoiceService.settleAdvance caps at.
      const rows = await this.dataSource.query(
        `SELECT i.id, i."invoiceNumber", i."poId",
                GREATEST(
                  CASE WHEN i."isGstHold"
                       THEN i."taxableAmount" - COALESCE(i."tdsAmount", 0)
                       ELSE i."taxableAmount" + COALESCE(i."gstAmount", 0) - COALESCE(i."tdsAmount", 0)
                  END
                  - COALESCE(i."advanceSettledAmount", 0)
                  - CASE WHEN i."partyType" = 'SALE' THEN COALESCE(i."paidTotal", 0)
                         ELSE COALESCE(i."bookedTotal", 0) END, 0) AS due
           FROM site_invoices i
          WHERE i.id = $1 AND i."deletedAt" IS NULL`,
        [invoiceId],
      );
      if (!rows.length) {
        throw new NotFoundException(ADVANCE_PAYMENT_ERRORS.DROPDOWN_INVOICE_NOT_FOUND);
      }
      invoice = rows[0];
      if (resolvedPoId && invoice.poId && resolvedPoId !== invoice.poId) {
        // Answering for the PO asked would return advances that can never settle this invoice, so
        // the mismatch is reported rather than quietly producing an all-ineligible list.
        throw new BadRequestException(ADVANCE_PAYMENT_ERRORS.DROPDOWN_PO_INVOICE_MISMATCH);
      }
      resolvedPoId = resolvedPoId ?? invoice.poId ?? undefined;
    }

    if (!resolvedPoId) {
      throw new BadRequestException(ADVANCE_PAYMENT_ERRORS.DROPDOWN_PO_REQUIRED);
    }

    const invoiceDue = invoice ? Number(invoice.due) : null;

    const rows = await this.dataSource.query(
      `
      SELECT
        a.id,
        a."advanceNumber",
        a."vendorAdvanceNumber",
        to_char(a."advanceDate", 'YYYY-MM-DD') AS "advanceDate",
        a.amount,
        a."settledAmount" - a."recoveredAmount" AS "settledAmount",
        a.amount - a."settledAmount" AS balance,
        paid.total AS "paidAmount",
        LEAST(a.amount, paid.total) - a."settledAmount" AS settleable,
        a."approvalStatus",
        a."partyType",
        po."poNumber",
        COALESCE(${partyNameSql('v')}, ${partyNameSql('c')}) AS "vendorName",
        CASE
          WHEN a."approvalStatus" <> 'APPROVED'                   THEN false
          WHEN a.amount - a."settledAmount" <= 0                  THEN false
          WHEN LEAST(a.amount, paid.total) - a."settledAmount" <= 0 THEN false
          WHEN $2::numeric IS NOT NULL AND $2::numeric <= 0       THEN false
          ELSE true
        END AS eligible,
        CASE
          WHEN a."approvalStatus" = 'PENDING'  THEN 'Advance is pending admin approval'
          WHEN a."approvalStatus" = 'REJECTED' THEN 'Advance was rejected'
          WHEN a.amount - a."settledAmount" <= 0
            THEN 'Advance is fully settled — no balance left'
          WHEN LEAST(a.amount, paid.total) - a."settledAmount" <= 0 AND a."partyType" = 'SALE'
            THEN 'Advance not received from the contractor yet — record the receipt first'
          WHEN LEAST(a.amount, paid.total) - a."settledAmount" <= 0
            THEN 'Advance not paid to the vendor yet — bank transfer pending. Settle after the money is transferred'
          WHEN $2::numeric IS NOT NULL AND $2::numeric <= 0 AND a."partyType" = 'SALE'
            THEN 'Invoice has nothing left to settle — already covered by advances and receipts'
          WHEN $2::numeric IS NOT NULL AND $2::numeric <= 0
            THEN 'Invoice has nothing left to settle — already covered by advances and booked payments'
          ELSE NULL
        END AS reason
      FROM advance_payments a
      JOIN purchase_orders po ON po.id = a."poId"
      LEFT JOIN vendors     v ON v.id = a."vendorId"     AND v."deletedAt" IS NULL
      LEFT JOIN contractors c ON c.id = a."contractorId" AND c."deletedAt" IS NULL
      -- Money that actually moved for this advance (same rule as sumPaidByAdvance): only that
      -- much can be settled.
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(m."transferAmount"), 0) AS total
          FROM (${ADVANCE_MONEY_MOVED_SQL}) m
         WHERE m."advancePaymentId" = a.id
      ) paid ON true
      WHERE a."poId" = $1
        AND a."deletedAt" IS NULL
      ORDER BY a."advanceDate" ASC, a."createdAt" ASC
      `,
      [resolvedPoId, invoiceDue],
    );

    return {
      // Echoed back so the settle screen can show what it is settling against without a second call.
      invoice: invoice
        ? { id: invoice.id, invoiceNumber: invoice.invoiceNumber, due: invoiceDue }
        : null,
      records: rows.map((r: Record<string, string | boolean | null>) => {
        const balance = Number(r.balance);
        const settleable = Math.max(0, Number(r.settleable));
        return {
          id: r.id,
          label: `${r.advanceNumber} — ${formatInr(Number(r.amount))}`,
          eligible: r.eligible,
          reason: r.reason ?? null,
          meta: {
            advanceNumber: r.advanceNumber,
            vendorAdvanceNumber: r.vendorAdvanceNumber,
            advanceDate: r.advanceDate,
            amount: Number(r.amount),
            settledAmount: Number(r.settledAmount),
            balanceAmount: balance,
            // Transferred to the vendor / received from the contractor so far; only that part
            // can be settled.
            paidAmount: Number(r.paidAmount),
            approvalStatus: r.approvalStatus,
            partyType: r.partyType,
            poId: resolvedPoId,
            poNumber: r.poNumber,
            // The party's name on either side (kept as vendorName for existing callers).
            vendorName: r.vendorName,
            partyName: r.vendorName,
            // Only meaningful with an invoice in hand; it is the cap `settleAdvance` enforces.
            maxSettleableAmount: invoiceDue === null ? null : Math.min(settleable, invoiceDue),
          },
        };
      }),
    };
  }

  async findAll(query: GetAdvancePaymentDto, userId: string, activeRole?: string) {
    const {
      siteId,
      partyType,
      vendorId,
      contractorId,
      poId,
      poNumber,
      approvalStatus,
      dateFrom,
      dateTo,
      search,
      unsettledOnly,
      sortField = DefaultPaginationValues.SORT_FIELD,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    const where: Record<string, unknown> = { deletedAt: IsNull() };
    const siteIds = await resolveReadableSiteFilter(this.dataSource, userId, activeRole, siteId);
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) where.siteId = In(siteIds);
    // The vendor and contractor workspaces each ask for their own side.
    if (partyType) where.partyType = partyType;
    if (vendorId?.length) where.vendorId = In(vendorId);
    if (contractorId?.length) where.contractorId = In(contractorId);
    if (poId) where.poId = poId;
    // The workspace PO number filter; the list's own search below also matches the PO number.
    if (poNumber) where.po = { poNumber: ILike(`%${poNumber}%`) };
    if (approvalStatus?.length) where.approvalStatus = In(approvalStatus);
    if (dateFrom && dateTo) where.advanceDate = Between(dateFrom, dateTo);
    else if (dateFrom) where.advanceDate = MoreThanOrEqual(dateFrom);
    else if (dateTo) where.advanceDate = LessThanOrEqual(dateTo);

    // The list's own search: advance number, vendor advance number, remarks, PO number, or the
    // exact amount — an OR, as where-objects TypeORM treats as a union.
    const searchWheres = withListSearch(where, search, [
      ['advanceNumber'],
      ['vendorAdvanceNumber'],
      ['remarks'],
      ['po', 'poNumber'],
    ]);
    const amount = parseSearchAmount(search);
    const baseWheres = Array.isArray(searchWheres)
      ? [...searchWheres, ...(amount === null ? [] : [{ ...where, amount: Equal(amount) }])]
      : [searchWheres];

    const [records, totalRecords] = await Promise.all([
      this.advanceRepository.findAll({
        where: baseWheres as never,
        order: buildListOrder(sortField, sortOrder),
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: ADVANCE_RELATIONS,
      }),
      this.advanceRepository.count({ where: baseWheres as never }),
    ]);

    // One query for the whole page rather than one per row.
    const ids = records.map((r) => r.id);
    const [settlementsByAdvance, closureInfo] = await Promise.all([
      this.loadSettlementsByAdvance(ids),
      this.loadClosureInfo(ids),
    ]);
    const mapped = records.map((advance) =>
      this.mapRecord(advance, settlementsByAdvance.get(advance.id) ?? [], closureInfo),
    );
    // Applied after the query rather than in SQL: `unsettledOnly` is a derived comparison between
    // two columns, and expressing it in the where-object union above would double the clauses.
    const filtered = unsettledOnly === 'true' ? mapped.filter((r) => r.balanceAmount > 0) : mapped;

    return { records: filtered, totalRecords };
  }

  async findOne(id: string) {
    const advance = await this.advanceRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: ADVANCE_RELATIONS,
    });
    if (!advance) throw new NotFoundException(ADVANCE_PAYMENT_ERRORS.NOT_FOUND);
    const [settlements, closureInfo] = await Promise.all([
      this.loadSettlementsByAdvance([advance.id]),
      this.loadClosureInfo([advance.id]),
    ]);
    return this.mapRecord(advance, settlements.get(advance.id) ?? [], closureInfo);
  }

  /**
   * Money paid to the vendor, and the refunds / losses of a set of advances — what the list needs
   * to say how much of each advance can still be closed.
   */
  private async loadClosureInfo(advanceIds: string[]): Promise<AdvanceClosureInfo> {
    const [paidByAdvance, rows] = await Promise.all([
      this.advanceRepository.sumPaidByAdvanceIds(advanceIds),
      this.advanceRepository.findClosuresByAdvanceIds(advanceIds),
    ]);
    const closuresByAdvance = new Map<string, AdvanceClosureInfoRow[]>();
    for (const row of rows) {
      const list = closuresByAdvance.get(row.advancePaymentId) ?? [];
      list.push({
        id: row.id,
        type: row.type,
        date: row.date,
        amount: Number(row.amount),
        utrNumber: row.utrNumber,
        approvalStatus: row.approvalStatus,
        rejectionReason: row.rejectionReason,
        remarks: row.remarks,
      });
      closuresByAdvance.set(row.advancePaymentId, list);
    }
    return { paidByAdvance, closuresByAdvance };
  }

  /**
   * Groups settlement rows by advance so both the list and the detail can be built from one query.
   */
  private async loadSettlementsByAdvance(
    advanceIds: string[],
  ): Promise<Map<string, ReturnType<AdvancePaymentService['mapSettlement']>[]>> {
    const rows = await this.advanceRepository.findSettlementsByAdvanceIds(advanceIds);
    const grouped = new Map<string, ReturnType<AdvancePaymentService['mapSettlement']>[]>();
    for (const row of rows) {
      const list = grouped.get(row.advancePaymentId) ?? [];
      list.push(this.mapSettlement(row));
      grouped.set(row.advancePaymentId, list);
    }
    return grouped;
  }

  private mapSettlement(row: {
    id: string;
    invoiceId: string;
    invoiceNumber: string | null;
    invoiceDate: Date | null;
    amount: string;
    settledAt: Date;
  }) {
    return {
      // Reversal happens through the invoice's endpoint, so the id travels with the row.
      settlementId: row.id,
      invoiceId: row.invoiceId,
      invoiceNumber: row.invoiceNumber ?? null,
      invoiceDate: row.invoiceDate ?? null,
      amount: Number(row.amount),
      settledAt: row.settledAt,
    };
  }

  private mapRecord(
    advance: AdvancePaymentEntity,
    settlements: ReturnType<AdvancePaymentService['mapSettlement']>[] = [],
    closureInfo?: AdvanceClosureInfo,
  ) {
    const amount = Number(advance.amount);
    // settledAmount holds invoice settlements and refunds / approved losses together; split them back.
    const closed = Number(advance.settledAmount);
    const recovered = Number(advance.recoveredAmount ?? 0);
    const paid = closureInfo?.paidByAdvance.get(advance.id) ?? 0;
    const closures = closureInfo?.closuresByAdvance.get(advance.id) ?? [];
    const pendingLoss = closures
      .filter(
        (c) =>
          c.type === AdvanceClosureType.LOSS &&
          c.approvalStatus === FinancialApprovalStatus.PENDING,
      )
      .reduce((sum, c) => sum + c.amount, 0);
    const sumApproved = (type: AdvanceClosureType) =>
      closures
        .filter((c) => c.type === type && c.approvalStatus === FinancialApprovalStatus.APPROVED)
        .reduce((sum, c) => sum + c.amount, 0);
    return {
      id: advance.id,
      // Which invoices consumed this advance and how much each took. `settledAmount` is their sum.
      settlements,
      settlementCount: settlements.length,
      advanceNumber: advance.advanceNumber,
      vendorAdvanceNumber: advance.vendorAdvanceNumber,
      // PURCHASE = vendor advance (paid out), SALE = contractor advance (received).
      partyType: advance.partyType,
      poId: advance.poId,
      siteId: advance.siteId,
      vendorId: advance.vendorId,
      contractorId: advance.contractorId,
      advanceDate: advance.advanceDate,
      amount,
      // Adjusted against invoices only.
      settledAmount: roundInr(closed - recovered),
      // Closed by refunds (money sent back the other way) and approved losses / retained amounts.
      recoveredAmount: recovered,
      refundedAmount: roundInr(sumApproved(AdvanceClosureType.REFUND)),
      lossAmount: roundInr(sumApproved(AdvanceClosureType.LOSS)),
      pendingLossAmount: roundInr(pendingLoss),
      // Money moved so far: bank-transferred to the vendor, or received from the contractor.
      paidAmount: roundInr(paid),
      // What a new refund / loss may still take: paid, less adjusted, refunded / lost and pending loss.
      closableAmount: Math.max(0, roundInr(Math.min(amount, paid) - closed - pendingLoss)),
      closures,
      balanceAmount: roundInr(amount - closed),
      isFullySettled: closed >= amount,
      fileKey: advance.fileKey,
      fileName: advance.fileName,
      remarks: advance.remarks,
      approvalStatus: advance.approvalStatus,
      approvalAt: advance.approvalAt,
      rejectionReason: advance.rejectionReason,
      hasBookPayment: advance.hasBookPayment,
      createdAt: advance.createdAt,
      createdByUser: formatUser(advance.createdByUser),
      approvalByUser: formatUser(advance.approvalByUser),
      site: advance.site
        ? {
            id: advance.site.id,
            name: advance.site.name,
            city: advance.site.city ?? null,
            state: advance.site.state ?? null,
          }
        : null,
      company: advance.site?.company
        ? {
            id: advance.site.company.id,
            name: advance.site.company.name,
            city: advance.site.company.city ?? null,
            state: advance.site.company.state ?? null,
          }
        : null,
      vendor: advance.vendor
        ? {
            id: advance.vendor.id,
            name: advance.vendor.name,
            city: advance.vendor.city ?? null,
            state: advance.vendor.state ?? null,
          }
        : null,
      contractor: advance.contractor
        ? {
            id: advance.contractor.id,
            name: advance.contractor.name,
            city: advance.contractor.city ?? null,
            state: advance.contractor.state ?? null,
          }
        : null,
      po: advance.po
        ? {
            id: advance.po.id,
            poNumber: advance.po.poNumber,
            poDate: advance.po.poDate,
            taxableAmount: Number(advance.po.taxableAmount),
            gstAmount: Number(advance.po.gstAmount),
            gstPercentage:
              advance.po.gstPercentage != null ? Number(advance.po.gstPercentage) : null,
            totalAmount: Number(advance.po.totalAmount),
          }
        : null,
    };
  }
}
