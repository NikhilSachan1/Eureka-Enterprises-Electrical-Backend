import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  And,
  Between,
  DataSource,
  EntityManager,
  FindOptionsWhere,
  ILike,
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import { AdvanceLossEntity } from './entities/advance-loss.entity';
import { CreateAdvanceLossDto, GetAdvanceLossDto } from './dto';
import {
  ADVANCE_LOSS_ERRORS,
  ADVANCE_LOSS_RESPONSES,
  AdvanceLossSortableFields,
} from './constants/advance-payment.constants';
import {
  FinancialApprovalStatus,
  PartyType,
} from 'src/modules/common/financials/financial.constants';
import {
  checkSiteCreateAccess,
  resolveReadableSiteFilter,
} from 'src/modules/common/financials/site-access.helper';
import { formatInr, roundInr } from 'src/modules/common/financials/amount-format.helper';
import { formatUser } from 'src/modules/common/financials/user-format.helper';
import {
  advanceClosableBreakdown,
  applyAdvanceClosure,
  assertAdvanceApproved,
  assertAdvanceClosable,
  lockAdvanceForClosure,
} from 'src/modules/common/financials/advance-closure.helper';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import { RejectDto } from 'src/modules/purchase-orders/dto/approval.dto';
import { buildListOrder } from 'src/modules/common/financials/list-order.helper';

const LOSS_RELATIONS = [
  'advancePayment',
  'po',
  'site',
  'site.company',
  'vendor',
  'contractor',
  'createdByUser',
  'approvalByUser',
];

/**
 * Advance loss: closes the part of an advance that no invoice and no refund will take — on a vendor
 * advance the money will not come back (project cost); on a contractor advance we keep it
 * ("retained", money in). Waits for approval; only approval moves the advance's balance. (A refund
 * is a bank transfer the other way.)
 */
@Injectable()
export class AdvanceLossService {
  private readonly logger = new Logger(AdvanceLossService.name);

  constructor(
    @InjectRepository(AdvanceLossEntity)
    private readonly lossRepository: Repository<AdvanceLossEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** Same rule as recording the advance: the site's PM, or an office role. */
  private async assertSiteAccess(siteId: string, userId: string, activeRole?: string) {
    const { allowed, reason } = await checkSiteCreateAccess(this.dataSource, userId, siteId, {
      requirePm: true,
      activeRole,
    });
    if (!allowed) {
      throw new ForbiddenException(reason ?? 'Not allowed to record a loss for this site');
    }
  }

  private async lockLoss(id: string, em: EntityManager): Promise<AdvanceLossEntity> {
    const loss = await em
      .getRepository(AdvanceLossEntity)
      .createQueryBuilder('l')
      .setLock('pessimistic_write')
      .where('l.id = :id', { id })
      .andWhere('l."deletedAt" IS NULL')
      .getOne();
    if (!loss) throw new NotFoundException(ADVANCE_LOSS_ERRORS.NOT_FOUND);
    return loss;
  }

  // ─────────────────────────── commands ───────────────────────────

  async create(dto: CreateAdvanceLossDto, createdBy: string, activeRole?: string) {
    const remarks = dto.remarks?.trim();
    if (!remarks) throw new BadRequestException(ADVANCE_LOSS_ERRORS.REMARKS_REQUIRED);
    const amount = roundInr(Number(dto.amount));

    return await this.dataSource.transaction(async (em) => {
      const advance = await lockAdvanceForClosure(em, dto.advancePaymentId);
      assertAdvanceApproved(advance);
      await this.assertSiteAccess(advance.siteId, createdBy, activeRole);

      const pending = await em.getRepository(AdvanceLossEntity).findOne({
        where: {
          advancePaymentId: advance.id,
          approvalStatus: FinancialApprovalStatus.PENDING,
          deletedAt: IsNull(),
        },
      });
      if (pending) {
        throw new BadRequestException(
          ADVANCE_LOSS_ERRORS.PENDING_EXISTS.replace(
            '{advanceNumber}',
            advance.advanceNumber ?? '',
          ).replace('{amount}', formatInr(Number(pending.amount))),
        );
      }

      const breakdown = await advanceClosableBreakdown(em, advance, { countPendingLoss: true });
      assertAdvanceClosable(advance, breakdown, amount);

      const repo = em.getRepository(AdvanceLossEntity);
      const created = await repo.save(
        repo.create({
          advancePaymentId: advance.id,
          poId: advance.poId,
          siteId: advance.siteId,
          partyType: advance.partyType,
          vendorId: advance.vendorId,
          contractorId: advance.contractorId,
          lossDate: new Date(dto.lossDate),
          amount,
          fileKey: dto.fileKey ?? null,
          fileName: dto.fileName ?? null,
          remarks,
          approvalStatus: FinancialApprovalStatus.PENDING,
          createdBy,
        }),
      );
      return {
        message:
          advance.partyType === PartyType.SALE
            ? ADVANCE_LOSS_RESPONSES.CREATED_RETAINED
            : ADVANCE_LOSS_RESPONSES.CREATED,
        id: created.id,
      };
    });
  }

  async approve(id: string, approvedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const loss = await this.lockLoss(id, em);
      if (loss.approvalStatus === FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(ADVANCE_LOSS_ERRORS.ALREADY_APPROVED);
      }
      if (loss.approvalStatus === FinancialApprovalStatus.REJECTED) {
        throw new BadRequestException(ADVANCE_LOSS_ERRORS.ALREADY_REJECTED);
      }

      // Checked again: invoices or a refund may have closed the balance since it was recorded.
      const advance = await lockAdvanceForClosure(em, loss.advancePaymentId);
      const amount = Number(loss.amount);
      const breakdown = await advanceClosableBreakdown(em, advance, {
        countPendingLoss: true,
        excludeLossId: loss.id,
      });
      assertAdvanceClosable(advance, breakdown, amount);

      await applyAdvanceClosure(em, advance, amount);
      await em.getRepository(AdvanceLossEntity).update(
        { id },
        {
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: approvedBy,
          approvalAt: new Date(),
          rejectionReason: null,
          updatedBy: approvedBy,
        },
      );

      this.logger.log(
        `Loss ${id} (${amount}) on advance ${advance.advanceNumber} approved by ${approvedBy}`,
      );
      return { message: ADVANCE_LOSS_RESPONSES.APPROVED };
    });
  }

  /**
   * Rejects a pending loss, or reverses an approved one (booked by mistake): the amount goes back
   * into the advance's open balance.
   */
  async reject(id: string, dto: RejectDto, rejectedBy: string) {
    if (!dto?.reason?.trim()) {
      throw new BadRequestException(ADVANCE_LOSS_ERRORS.REJECT_REASON_REQUIRED);
    }
    return await this.dataSource.transaction(async (em) => {
      const loss = await this.lockLoss(id, em);
      if (loss.approvalStatus === FinancialApprovalStatus.REJECTED) {
        throw new BadRequestException(ADVANCE_LOSS_ERRORS.ALREADY_REJECTED);
      }

      if (loss.approvalStatus === FinancialApprovalStatus.APPROVED) {
        const advance = await lockAdvanceForClosure(em, loss.advancePaymentId);
        await applyAdvanceClosure(em, advance, -Number(loss.amount));
      }

      await em.getRepository(AdvanceLossEntity).update(
        { id },
        {
          approvalStatus: FinancialApprovalStatus.REJECTED,
          approvalBy: rejectedBy,
          approvalAt: new Date(),
          rejectionReason: dto.reason.trim(),
          updatedBy: rejectedBy,
        },
      );
      return { message: ADVANCE_LOSS_RESPONSES.REJECTED };
    });
  }

  /** Pending or rejected only — an approved loss has moved the balance; reject it first. */
  async remove(id: string, deletedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const loss = await this.lockLoss(id, em);
      if (loss.approvalStatus === FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(ADVANCE_LOSS_ERRORS.DELETE_ONLY_PENDING);
      }
      const repo = em.getRepository(AdvanceLossEntity);
      await repo.update({ id }, { deletedBy });
      await repo.softDelete({ id });
      return { message: ADVANCE_LOSS_RESPONSES.DELETED };
    });
  }

  // ─────────────────────────── queries ───────────────────────────

  async findAll(query: GetAdvanceLossDto, userId: string, activeRole?: string) {
    const {
      siteId,
      companyId,
      partyType,
      vendorId,
      contractorId,
      advancePaymentId,
      poNumber,
      approvalStatus,
      dateFrom,
      dateTo,
      search,
      sortField,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    const where: FindOptionsWhere<AdvanceLossEntity> = { deletedAt: IsNull() };
    const siteIds = await resolveReadableSiteFilter(this.dataSource, userId, activeRole, siteId);
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) where.siteId = In(siteIds);
    if (companyId?.length) where.site = { companyId: In(companyId) };
    if (partyType) where.partyType = partyType;
    if (vendorId?.length) where.vendorId = In(vendorId);
    if (contractorId?.length) where.contractorId = In(contractorId);
    if (advancePaymentId) where.advancePaymentId = advancePaymentId;
    if (poNumber) where.po = { poNumber: ILike(`%${poNumber}%`) };
    if (approvalStatus?.length) where.approvalStatus = In(approvalStatus);
    if (dateFrom && dateTo) where.lossDate = Between(dateFrom, dateTo) as never;
    else if (dateFrom) where.lossDate = MoreThanOrEqual(dateFrom) as never;
    else if (dateTo) where.lossDate = LessThanOrEqual(dateTo) as never;

    const wheres = search
      ? [
          { ...where, advancePayment: { advanceNumber: ILike(`%${search}%`) } },
          // Keep the workspace PO filter (if any) while also matching the search on the PO number.
          {
            ...where,
            po: {
              poNumber: poNumber
                ? And(ILike(`%${poNumber}%`), ILike(`%${search}%`))
                : ILike(`%${search}%`),
            },
          },
        ]
      : [where];

    const orderField = Object.values(AdvanceLossSortableFields).includes(
      sortField as AdvanceLossSortableFields,
    )
      ? (sortField as string)
      : AdvanceLossSortableFields.CREATED_AT;

    const [records, totalRecords] = await this.lossRepository.findAndCount({
      where: wheres as never,
      order: buildListOrder(orderField, sortOrder),
      skip: (page - 1) * pageSize,
      take: pageSize,
      relations: LOSS_RELATIONS,
    });

    return { records: records.map((l) => this.mapRecord(l)), totalRecords };
  }

  async findOne(id: string) {
    const loss = await this.lossRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: LOSS_RELATIONS,
    });
    if (!loss) throw new NotFoundException(ADVANCE_LOSS_ERRORS.NOT_FOUND);
    return this.mapRecord(loss);
  }

  private mapRecord(l: AdvanceLossEntity) {
    const party = (p?: { id: string; name: string; city?: string | null; state?: string | null }) =>
      p ? { id: p.id, name: p.name, city: p.city ?? null, state: p.state ?? null } : null;
    return {
      id: l.id,
      advancePaymentId: l.advancePaymentId,
      poId: l.poId,
      siteId: l.siteId,
      // PURCHASE = vendor advance loss, SALE = contractor advance retained.
      partyType: l.partyType,
      vendorId: l.vendorId,
      contractorId: l.contractorId,
      lossDate: l.lossDate,
      amount: Number(l.amount),
      fileKey: l.fileKey,
      fileName: l.fileName,
      remarks: l.remarks,
      approvalStatus: l.approvalStatus,
      approvalAt: l.approvalAt,
      rejectionReason: l.rejectionReason,
      createdBy: l.createdBy ?? null,
      createdAt: l.createdAt,
      createdByUser: formatUser(l.createdByUser),
      approvalByUser: formatUser(l.approvalByUser),
      advance: l.advancePayment
        ? {
            id: l.advancePayment.id,
            advanceNumber: l.advancePayment.advanceNumber,
            advanceDate: l.advancePayment.advanceDate,
            amount: Number(l.advancePayment.amount),
          }
        : null,
      po: l.po ? { id: l.po.id, poNumber: l.po.poNumber, poDate: l.po.poDate } : null,
      site: party(l.site),
      company: party(l.site?.company),
      vendor: party(l.vendor),
      contractor: party(l.contractor),
    };
  }
}
