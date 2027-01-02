import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  DataSource,
  IsNull,
  ILike,
  In,
  Between,
  MoreThanOrEqual,
  LessThanOrEqual,
  Equal,
} from 'typeorm';
import { EntityManager } from 'typeorm';
import { withListSearch } from 'src/modules/common/financials/list-search.helper';
import { JmcRepository } from './jmc.repository';
import { JmcEntity } from './entities/jmc.entity';
import { JmcItemEntity } from './entities/jmc-item.entity';
import { JmcPdfService } from './jmc-pdf.service';
import {
  CreateJmcDto,
  UpdateJmcDto,
  GetJmcDto,
  UploadJmcDto,
  JmcItemDto,
  JmcItemSuggestionDto,
} from './dto';
import {
  ApproveDto,
  RejectDto,
  UnlockRequestDto,
} from 'src/modules/purchase-orders/dto/approval.dto';
import { JMC_ERRORS, JMC_RESPONSES, NO_JMC_LABEL } from './constants/jmc.constants';
import { checkJmcHasChildrenQuery, findDuplicateJmcNumberQuery } from './queries/jmc.queries';
import { formatUser } from 'src/modules/common/financials/user-format.helper';
import {
  checkSiteCreateAccess,
  resolveReadableSiteFilter,
} from 'src/modules/common/financials/site-access.helper';
import { PurchaseOrderEntity } from 'src/modules/purchase-orders/entities/purchase-order.entity';
import { PoType } from 'src/modules/purchase-orders/constants/purchase-order.constants';
import {
  FinancialApprovalStatus,
  FINANCIAL_ERRORS,
  PartyType,
  getFinancialYear,
} from 'src/modules/common/financials/financial.constants';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import { partyNameSql } from 'src/modules/common/financials/party-name.helper';
import { buildListOrder } from 'src/modules/common/financials/list-order.helper';

/** DD/MM/YYYY — the form dropdown labels use, so two entries on one PO are told apart by date. */
function formatDayMonthYear(value: Date | string | null): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(
    2,
    '0',
  )}/${d.getFullYear()}`;
}

@Injectable()
export class JmcService {
  constructor(
    private readonly jmcRepository: JmcRepository,
    private readonly dataSource: DataSource,
    private readonly jmcPdfService: JmcPdfService,
  ) {}

  /**
   * A No-JMC entry: a record that stands in for a JMC that will never exist, so a Supply Item
   * invoice has a parent. Material supply has nothing to measure and certify, so there is no
   * number, no date of the user's choosing and no signed copy to attach.
   *
   * Created already APPROVED and locked — invoice approval refuses an unapproved parent, and there
   * is nothing on it for a person to approve. Nothing about it is ever edited, so it is written
   * once here and only ever read or deleted afterwards.
   */
  private async createNoJmcEntry(dto: CreateJmcDto, po: PurchaseOrderEntity, createdBy: string) {
    if (dto.items?.length) throw new BadRequestException(JMC_ERRORS.NO_JMC_WITH_ITEMS);
    if (po.partyType !== PartyType.PURCHASE) {
      throw new BadRequestException(JMC_ERRORS.NO_JMC_PO_NOT_PURCHASE);
    }
    if (po.approvalStatus !== FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(JMC_ERRORS.NO_JMC_PO_NOT_APPROVED);
    }
    if (po.poType !== PoType.SUPPLY_ITEM) {
      throw new BadRequestException(
        JMC_ERRORS.NO_JMC_PO_NOT_SUPPLY_ITEM.replace(
          '{poType}',
          po.poType ? String(po.poType).replace(/_/g, ' ').toLowerCase() : 'not set',
        ),
      );
    }

    // Deliberately unlimited per PO: a Supply Item PO can be invoiced many times, and each invoice
    // needs its own parent (1 JMC = 1 invoice). Consumed entries drop out of the dropdown by
    // themselves, so they do not accumulate in front of the user.
    const created = await this.jmcRepository.create({
      poId: po.id,
      siteId: po.siteId,
      partyType: po.partyType,
      contractorId: po.contractorId,
      vendorId: po.vendorId,
      jmcNumber: null,
      jmcDate: new Date(),
      fileKey: null,
      fileName: null,
      isNoJmc: true,
      approvalStatus: FinancialApprovalStatus.APPROVED,
      approvalBy: createdBy,
      approvalAt: new Date(),
      isLocked: true,
      remarks: dto.remarks ?? null,
      createdBy,
    } as Partial<JmcEntity>);

    return {
      message: JMC_RESPONSES.NO_JMC_CREATED,
      id: created.id,
      jmcNumber: null,
      isNoJmc: true,
    };
  }

  async create(dto: CreateJmcDto, createdBy: string, activeRole?: string) {
    const po = await this.dataSource
      .getRepository(PurchaseOrderEntity)
      .findOne({ where: { id: dto.poId, deletedAt: IsNull() } });
    if (!po) throw new NotFoundException(JMC_ERRORS.PO_NOT_FOUND);

    // Site-scoped: allocated team/PM, or office roles (SUPER_ADMIN/ADMIN/…).
    const access = await checkSiteCreateAccess(this.dataSource, createdBy, po.siteId, {
      activeRole,
    });
    if (!access.allowed) throw new ForbiddenException(access.reason ?? undefined);

    // No-JMC shares this route's PO lookup and access check, then diverges completely — it has no
    // number to allocate, no uniqueness to enforce and no items.
    if (dto.noJmc === true) return await this.createNoJmcEntry(dto, po, createdBy);

    const items = dto.items ?? [];
    const isSale = po.partyType === PartyType.SALE;
    // Line items (system-generated flow) are SALE-only.
    if (items.length && !isSale) {
      throw new BadRequestException(JMC_ERRORS.ITEMS_ONLY_FOR_SALE);
    }

    return await this.dataSource.transaction(async (em) => {
      // jmcNumber: auto-generate when omitted (SALE flow); use provided value otherwise.
      const jmcNumber = dto.jmcNumber?.trim() || (await this.generateJmcNumber(em));

      await this.assertUniqueJmcNumber(jmcNumber, po.id, null, em);

      const isSystemGenerated = isSale && items.length > 0;

      const created = await this.jmcRepository.create(
        {
          poId: po.id,
          siteId: po.siteId,
          partyType: po.partyType,
          contractorId: po.contractorId,
          vendorId: po.vendorId,
          jmcNumber,
          jmcDate: new Date(dto.jmcDate),
          fileKey: dto.fileKey ?? null,
          fileName: dto.fileName ?? null,
          isSystemGenerated,
          remarks: dto.remarks,
          approvalStatus: FinancialApprovalStatus.PENDING,
          isLocked: false,
          createdBy,
        },
        em,
      );

      if (items.length) {
        await this.saveItems(em, created.id, items, createdBy);
        await this.upsertItemMasters(em, items, createdBy);
      }

      return { message: JMC_RESPONSES.CREATED, id: created.id, jmcNumber };
    });
  }

  async findAll(query: GetJmcDto, userId: string, activeRole?: string) {
    const {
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
      sortField = DefaultPaginationValues.SORT_FIELD,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    // No-JMC entries are listed alongside ordinary JMCs — the user raised them deliberately and
    // expects to find them here. They stay out of billing counts and document-status, where they
    // are not documents at all.
    const where: any = { deletedAt: IsNull() };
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
    if (dateFrom && dateTo) where.jmcDate = Between(dateFrom, dateTo);
    else if (dateFrom) where.jmcDate = MoreThanOrEqual(dateFrom);
    else if (dateTo) where.jmcDate = LessThanOrEqual(dateTo);
    if (poNumber) where.po = { poNumber: ILike(`%${poNumber}%`) };
    // The list's own search: JMC number or its PO number.
    const listWhere = withListSearch(where, search, [['jmcNumber'], ['po', 'poNumber']]);

    const [records, totalRecords] = await Promise.all([
      this.jmcRepository.findAll({
        where: listWhere,
        order: buildListOrder(sortField, sortOrder),
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: [
          'po',
          'site',
          'site.company',
          'contractor',
          'vendor',
          'items',
          'createdByUser',
          'updatedByUser',
          'approvalByUser',
          'unlockRequestedByUser',
        ],
      }),
      this.jmcRepository.count({ where: listWhere }),
    ]);

    return {
      records: records.map((jmc) => ({
        ...jmc,
        // A No-JMC entry has no number by design, so the list shows the words instead of a blank
        // cell. `isNoJmc` stays on the row for anything that needs to tell the two apart.
        jmcNumber: jmc.isNoJmc ? NO_JMC_LABEL : jmc.jmcNumber,
        items: (jmc.items ?? []).slice().sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
        hasUpload: !!jmc.fileKey,
        createdByUser: formatUser(jmc.createdByUser),
        updatedByUser: formatUser(jmc.updatedByUser),
        approvalByUser: formatUser(jmc.approvalByUser),
        unlockRequestedByUser: formatUser(jmc.unlockRequestedByUser),
      })),
      totalRecords,
    };
  }

  async findById(id: string) {
    const jmc = await this.jmcRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: [
        'po',
        'site',
        'site.company',
        'contractor',
        'vendor',
        'items',
        'createdByUser',
        'updatedByUser',
        'approvalByUser',
        'unlockRequestedByUser',
      ],
    });
    if (!jmc) throw new NotFoundException(JMC_ERRORS.NOT_FOUND);
    const items = (jmc.items ?? []).slice().sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    return {
      ...jmc,
      items,
      hasUpload: !!jmc.fileKey,
      createdByUser: formatUser(jmc.createdByUser),
      updatedByUser: formatUser(jmc.updatedByUser),
      approvalByUser: formatUser(jmc.approvalByUser),
      unlockRequestedByUser: formatUser(jmc.unlockRequestedByUser),
    };
  }

  async update(id: string, dto: UpdateJmcDto, updatedBy: string) {
    const jmc = await this.findActiveById(id);
    this.assertEditable(jmc);

    // Checked only when the number really changes (ignoring case and spaces), so an old JMC that
    // shares its number with another can still be edited.
    if (dto.jmcNumber !== undefined) dto.jmcNumber = dto.jmcNumber.trim();
    if (
      dto.jmcNumber &&
      this.normalizeJmcNumber(dto.jmcNumber) !== this.normalizeJmcNumber(jmc.jmcNumber)
    ) {
      await this.assertUniqueJmcNumber(dto.jmcNumber, jmc.poId, id);
    }

    // `items` is a relation, not a column — split it out from the scalar update.
    const { items, ...rest } = dto;

    if (items !== undefined && items.length && jmc.partyType !== PartyType.SALE) {
      throw new BadRequestException(JMC_ERRORS.ITEMS_ONLY_FOR_SALE);
    }

    await this.dataSource.transaction(async (em) => {
      await this.jmcRepository.update(
        { id },
        {
          ...rest,
          jmcDate: rest.jmcDate ? new Date(rest.jmcDate) : undefined,
          updatedBy,
        } as Partial<JmcEntity>,
        em,
      );

      // Replace-strategy for line items when the array is supplied.
      if (items !== undefined) {
        await em.getRepository(JmcItemEntity).delete({ jmcId: id });
        if (items.length) {
          await this.saveItems(em, id, items, updatedBy);
          await this.upsertItemMasters(em, items, updatedBy);
        }
        await this.jmcRepository.update(
          { id },
          { isSystemGenerated: jmc.partyType === PartyType.SALE && items.length > 0 },
          em,
        );
      }
    });
    return { message: JMC_RESPONSES.UPDATED };
  }

  /** Attach the signed JMC copy to an existing record — no PO/contractor/date/number re-entry. */
  async uploadSignedCopy(id: string, dto: UploadJmcDto, updatedBy: string) {
    const jmc = await this.findActiveById(id);
    this.assertEditable(jmc);
    await this.jmcRepository.update(
      { id },
      { fileKey: dto.fileKey, fileName: dto.fileName, updatedBy },
    );
    return { message: JMC_RESPONSES.UPLOADED };
  }

  /** Global item-name typeahead (name only). */
  async getItemSuggestions(query: JmcItemSuggestionDto) {
    const limit = query.limit ?? 20;
    const params: any[] = [];
    let where = `"deletedAt" IS NULL`;
    if (query.search) {
      params.push(`%${query.search}%`);
      where += ` AND name ILIKE $${params.length}`;
    }
    params.push(limit);
    const rows = await this.dataSource.query(
      `SELECT name FROM jmc_item_masters WHERE ${where} ORDER BY name ASC LIMIT $${params.length}`,
      params,
    );
    return { records: rows.map((r: any) => r.name) };
  }

  /** Generate (always fresh, never cached) the system-generated JMC PDF; return a download URL. */
  async generatePdf(id: string) {
    const jmc = await this.jmcRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: ['po', 'site', 'site.company', 'contractor', 'items'],
    });
    if (!jmc) throw new NotFoundException(JMC_ERRORS.NOT_FOUND);
    if (jmc.partyType !== PartyType.SALE || !jmc.isSystemGenerated) {
      throw new BadRequestException(JMC_ERRORS.PDF_ONLY_SYSTEM_GENERATED);
    }
    const key = await this.jmcPdfService.generate(jmc as JmcEntity & { items: JmcItemEntity[] });
    return await this.jmcPdfService.getDownloadUrl(key);
  }

  async remove(id: string, deletedBy: string) {
    const jmc = await this.findActiveById(id);
    // A No-JMC entry is approved and locked from birth, so the editable check would make a
    // mistaken one permanent — and with no cap per PO, mistakes would pile up in the dropdown.
    // The child check below is the real guard: once an invoice hangs off it, it stays.
    if (!jmc.isNoJmc) this.assertEditable(jmc);

    const childCheck = await this.dataSource.query(checkJmcHasChildrenQuery, [id]);
    if (childCheck.length > 0) {
      throw new BadRequestException(JMC_ERRORS.CANNOT_DELETE_HAS_CHILDREN);
    }

    await this.jmcRepository.update({ id }, { deletedBy });
    await this.jmcRepository.softDelete({ id });
    return { message: JMC_RESPONSES.DELETED };
  }

  // Approval workflow

  async approve(id: string, dto: ApproveDto, approvedBy: string) {
    const jmc = await this.findActiveById(id);
    if (jmc.isNoJmc) throw new BadRequestException(JMC_ERRORS.NO_JMC_NOT_EDITABLE);
    if (jmc.approvalStatus === FinancialApprovalStatus.APPROVED) {
      throw new ConflictException(FINANCIAL_ERRORS.ALREADY_APPROVED);
    }
    // Rejection is terminal — a rejected doc is locked and cannot be resurrected.
    if (jmc.approvalStatus === FinancialApprovalStatus.REJECTED) {
      throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_APPROVE_REJECTED);
    }

    // Bottom-up chain: PO must be APPROVED before JMC can be approved
    const po = await this.dataSource
      .getRepository(PurchaseOrderEntity)
      .findOne({ where: { id: jmc.poId, deletedAt: IsNull() } });
    if (!po || po.approvalStatus !== FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(JMC_ERRORS.PO_NOT_APPROVED_FOR_APPROVAL);
    }

    // A real JMC needs the signed copy before it can be approved. No-JMC entries never reach
    // here — they are approved at birth and refused above.
    if (!jmc.fileKey) {
      throw new BadRequestException(JMC_ERRORS.UPLOAD_REQUIRED_FOR_APPROVAL);
    }

    await this.jmcRepository.update(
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
    return { message: JMC_RESPONSES.APPROVED };
  }

  async reject(id: string, dto: RejectDto, rejectedBy: string) {
    const jmc = await this.findActiveById(id);
    if (jmc.isNoJmc) throw new BadRequestException(JMC_ERRORS.NO_JMC_NOT_EDITABLE);
    if (jmc.approvalStatus === FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_REJECT_APPROVED);
    }
    if (jmc.approvalStatus === FinancialApprovalStatus.REJECTED) {
      throw new ConflictException(FINANCIAL_ERRORS.ALREADY_REJECTED);
    }
    await this.jmcRepository.update(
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
    return { message: JMC_RESPONSES.REJECTED };
  }

  async rejectUnlock(id: string, rejectedBy: string) {
    const jmc = await this.findActiveById(id);
    if (!jmc.unlockRequestedAt) {
      throw new BadRequestException(FINANCIAL_ERRORS.UNLOCK_REJECT_NO_REQUEST);
    }
    await this.jmcRepository.update(
      { id },
      {
        unlockRequestedAt: null,
        unlockRequestedBy: null,
        unlockReason: null,
        updatedBy: rejectedBy,
      },
    );
    return { message: JMC_RESPONSES.UNLOCK_REJECTED };
  }

  async requestUnlock(id: string, dto: UnlockRequestDto, requestedBy: string) {
    const jmc = await this.findActiveById(id);
    // A No-JMC entry is approved and locked from birth, so it would otherwise sail through the
    // check below and sit in the admin's unlock queue — with nothing on it to unlock.
    if (jmc.isNoJmc) throw new BadRequestException(JMC_ERRORS.NO_JMC_NOT_EDITABLE);
    if (!jmc.isLocked || jmc.approvalStatus !== FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(JMC_ERRORS.ONLY_APPROVED_LOCKED_CAN_REQUEST_UNLOCK);
    }
    await this.jmcRepository.update(
      { id },
      {
        unlockRequestedAt: new Date(),
        unlockRequestedBy: requestedBy,
        unlockReason: dto.reason,
        updatedBy: requestedBy,
      },
    );
    return { message: JMC_RESPONSES.UNLOCK_REQUESTED };
  }

  async grantUnlock(id: string, grantedBy: string) {
    const jmc = await this.findActiveById(id);
    if (!jmc.unlockRequestedAt) {
      throw new BadRequestException(FINANCIAL_ERRORS.UNLOCK_NOT_REQUESTED);
    }
    await this.jmcRepository.update(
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
    return { message: JMC_RESPONSES.UNLOCK_GRANTED };
  }

  // Helpers

  private async findActiveById(id: string): Promise<JmcEntity> {
    const jmc = await this.jmcRepository.findOne({ where: { id, deletedAt: IsNull() } });
    if (!jmc) throw new NotFoundException(JMC_ERRORS.NOT_FOUND);
    return jmc;
  }

  private assertEditable(jmc: JmcEntity): void {
    // A No-JMC entry is born APPROVED and locked, so the checks below would already stop this —
    // but with a message about approval or locking that explains nothing. There is no document on
    // it to edit, upload or approve in the first place.
    if (jmc.isNoJmc) {
      throw new BadRequestException(JMC_ERRORS.NO_JMC_NOT_EDITABLE);
    }
    if (jmc.approvalStatus !== FinancialApprovalStatus.PENDING) {
      throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_DELETE_NOT_PENDING);
    }
    if (jmc.isLocked) {
      throw new BadRequestException(FINANCIAL_ERRORS.CANNOT_EDIT_LOCKED);
    }
  }

  /**
   * Auto JMC number `JMC/{FY}/{seq}`, sequence resets per financial year. MAX(seq)+1 is computed
   * over ALL rows incl. soft-deleted (matched by the FY prefix) to avoid colliding with a
   * soft-deleted number — same guard as payment-sheet numbering.
   */
  /** A JMC number may appear once per PO. See `findDuplicateJmcNumberQuery`. */
  private async assertUniqueJmcNumber(
    jmcNumber: string,
    poId: string,
    excludeId: string | null = null,
    em?: EntityManager,
  ): Promise<void> {
    const rows: unknown[] = await (em ?? this.dataSource).query(findDuplicateJmcNumberQuery, [
      jmcNumber,
      poId,
      excludeId,
    ]);
    if (rows.length) {
      throw new ConflictException(
        JMC_ERRORS.JMC_NUMBER_EXISTS.replace('{jmcNumber}', jmcNumber.trim()),
      );
    }
  }

  private normalizeJmcNumber(jmcNumber: string | null | undefined): string {
    return (jmcNumber ?? '').trim().toUpperCase();
  }

  private async generateJmcNumber(em: EntityManager): Promise<string> {
    const fy = getFinancialYear(new Date());
    const prefix = `JMC/${fy}/`;
    const rows = await em.query(
      `SELECT COALESCE(MAX(CAST(substring("jmcNumber" from '(\\d+)$') AS INTEGER)), 0) AS maxseq
       FROM jmcs WHERE "jmcNumber" LIKE $1`,
      [`${prefix}%`],
    );
    const seq = String(Number(rows?.[0]?.maxseq ?? 0) + 1).padStart(4, '0');
    return `${prefix}${seq}`;
  }

  private async saveItems(
    em: EntityManager,
    jmcId: string,
    items: JmcItemDto[],
    userId: string,
  ): Promise<void> {
    const repo = em.getRepository(JmcItemEntity);
    const rows = items.map((it, idx) =>
      repo.create({
        jmcId,
        itemName: it.itemName.trim(),
        unit: it.unit.trim(),
        quantity: it.quantity.trim(),
        sortOrder: idx,
        createdBy: userId,
      }),
    );
    await repo.save(rows);
  }

  /** Upsert item names into the global suggestion master (case-insensitive dedupe). */
  private async upsertItemMasters(
    em: EntityManager,
    items: JmcItemDto[],
    userId: string,
  ): Promise<void> {
    const names = [...new Set(items.map((i) => i.itemName.trim()).filter(Boolean))];
    for (const name of names) {
      await em.query(
        `INSERT INTO jmc_item_masters (name, "createdBy") VALUES ($1, $2)
         ON CONFLICT (LOWER(name)) DO NOTHING`,
        [name, userId ?? null],
      );
    }
  }

  /**
   * Dropdown endpoint — returns JMCs for a site+partyType with eligibility
   * flags so the frontend can disable ineligible items.
   *
   * forDocument = "report"  → used when creating a Report
   * forDocument = "invoice" → used when creating an Invoice
   *
   * Report eligibility:
   *   APPROVED AND no existing Report for this JMC.
   *
   * Invoice eligibility:
   *   APPROVED AND no existing Invoice AND
   *   (PURCHASE → Report must exist first).
   */
  /**
   * JMCs to pick from when creating a report or an invoice.
   *
   * `poId` is optional; given one, the list narrows to that PO. No-JMC entries appear here like any
   * other row — real records with real ids — but only when picking a parent for an invoice. A
   * report is the very thing they stand in for, so they are never offered for one.
   */
  async getDropdown(
    siteId: string,
    partyType: string,
    forDocument: 'report' | 'invoice',
    poId?: string,
  ) {
    const rows = await this.dataSource.query(
      `
      SELECT
        j.id,
        j."jmcNumber",
        j."jmcDate",
        j."partyType",
        j."approvalStatus",
        j."poId",
        COALESCE(${partyNameSql('c')}, ${partyNameSql('v')}) AS "partyName",
        -- sub-checks
        (SELECT COUNT(*)::int FROM site_reports sr WHERE sr."jmcId" = j.id AND sr."deletedAt" IS NULL) AS "reportCount",
        (SELECT COUNT(*)::int FROM site_invoices   si WHERE si."jmcId" = j.id AND si."deletedAt" IS NULL) AS "invoiceCount",
        -- eligibility computed per forDocument
        -- PENDING JMCs are now eligible (creation allowed); only REJECTED is blocked
        j."isNoJmc",
        CASE
          WHEN j."approvalStatus" = 'REJECTED' THEN false
          WHEN $3 = 'report'  AND (SELECT COUNT(*) FROM site_reports  sr WHERE sr."jmcId" = j.id AND sr."deletedAt" IS NULL) > 0 THEN false
          WHEN $3 = 'invoice' AND (SELECT COUNT(*) FROM site_invoices  si WHERE si."jmcId" = j.id AND si."deletedAt" IS NULL) > 0 THEN false
          WHEN $3 = 'invoice' AND j."partyType" = 'PURCHASE' AND j."isNoJmc" = false
               AND (SELECT COUNT(*) FROM site_reports sr WHERE sr."jmcId" = j.id AND sr."deletedAt" IS NULL) = 0
            THEN false
          ELSE true
        END AS eligible,
        CASE
          WHEN j."approvalStatus" = 'REJECTED' THEN 'JMC was rejected'
          WHEN $3 = 'report'  AND (SELECT COUNT(*) FROM site_reports  sr WHERE sr."jmcId" = j.id AND sr."deletedAt" IS NULL) > 0
            THEN 'Report already exists for this JMC'
          WHEN $3 = 'invoice' AND (SELECT COUNT(*) FROM site_invoices  si WHERE si."jmcId" = j.id AND si."deletedAt" IS NULL) > 0
            THEN 'Invoice already exists for this JMC'
          WHEN $3 = 'invoice' AND j."partyType" = 'PURCHASE' AND j."isNoJmc" = false
               AND (SELECT COUNT(*) FROM site_reports sr WHERE sr."jmcId" = j.id AND sr."deletedAt" IS NULL) = 0
            THEN 'Report must be created first (PURCHASE side)'
          WHEN j."approvalStatus" = 'PENDING' THEN 'JMC not yet approved — document can be created but invoice cannot be approved until JMC is approved'
          ELSE NULL
        END AS reason
      FROM jmcs j
      LEFT JOIN contractors c ON c.id = j."contractorId" AND c."deletedAt" IS NULL
      LEFT JOIN vendors     v ON v.id = j."vendorId"     AND v."deletedAt" IS NULL
      WHERE j."siteId"    = $1
        AND j."partyType" = $2
        AND j."deletedAt" IS NULL
        -- A No-JMC entry exists only to carry an invoice: offer it when picking a parent for one,
        -- never when picking a parent for a report (a report is exactly what it stands in for).
        AND (j."isNoJmc" = false OR $3 = 'invoice')
        AND ($4::uuid IS NULL OR j."poId" = $4::uuid)
      ORDER BY j."createdAt" DESC
      `,
      [siteId, partyType, forDocument, poId ?? null],
    );

    const records = rows.map((r: any) => ({
      id: r.id,
      // A No-JMC entry has no number to lead with, so it is named by what it is, plus the date it
      // was raised — that is what separates two of them on the same PO.
      label: r.isNoJmc
        ? `${NO_JMC_LABEL} — ${r.partyName ?? 'Unknown'} — ${formatDayMonthYear(r.jmcDate)}`
        : `${r.jmcNumber} — ${r.partyName ?? 'Unknown'}`,
      eligible: r.eligible,
      reason: r.reason ?? null,
      meta: {
        jmcNumber: r.jmcNumber,
        jmcDate: r.jmcDate,
        partyType: r.partyType,
        partyName: r.partyName,
        approvalStatus: r.approvalStatus,
        hasReport: Number(r.reportCount) > 0,
        hasInvoice: Number(r.invoiceCount) > 0,
        isNoJmc: r.isNoJmc,
      },
    }));

    return { records };
  }
}
