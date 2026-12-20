import { transferIsRefundSql } from 'src/modules/common/financials/advance-closure.helper';
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  FindManyOptions,
  FindOneOptions,
  FindOptionsWhere,
  Repository,
} from 'typeorm';
import { AdvancePaymentEntity } from './entities/advance-payment.entity';
import { AdvanceSettlementEntity } from './entities/advance-settlement.entity';

@Injectable()
export class AdvancePaymentRepository {
  constructor(
    @InjectRepository(AdvancePaymentEntity)
    private readonly repository: Repository<AdvancePaymentEntity>,
  ) {}

  private repo(em?: EntityManager): Repository<AdvancePaymentEntity> {
    return em ? em.getRepository(AdvancePaymentEntity) : this.repository;
  }

  async create(data: Partial<AdvancePaymentEntity>, em?: EntityManager) {
    try {
      return await this.repo(em).save(this.repo(em).create(data));
    } catch (error) {
      throw new InternalServerErrorException(error);
    }
  }

  async findOne(options: FindOneOptions<AdvancePaymentEntity>, em?: EntityManager) {
    return await this.repo(em).findOne(options);
  }

  async findAll(options: FindManyOptions<AdvancePaymentEntity>, em?: EntityManager) {
    return await this.repo(em).find(options);
  }

  async count(options: FindManyOptions<AdvancePaymentEntity>, em?: EntityManager) {
    return await this.repo(em).count(options);
  }

  async update(
    where: FindOptionsWhere<AdvancePaymentEntity>,
    data: Partial<AdvancePaymentEntity>,
    em?: EntityManager,
  ) {
    await this.repo(em).update(where, data);
  }

  async softDelete(where: FindOptionsWhere<AdvancePaymentEntity>, em?: EntityManager) {
    await this.repo(em).softDelete(where);
  }

  /**
   * Row-locked read, used before any decision that depends on `settledAmount` or the PO headroom.
   * Two concurrent approvals of different advances on the same PO would otherwise each read a
   * stale total and both pass a check that only one should.
   */
  async findOneForUpdate(id: string, em: EntityManager): Promise<AdvancePaymentEntity | null> {
    return await em
      .getRepository(AdvancePaymentEntity)
      .createQueryBuilder('ap')
      .setLock('pessimistic_write')
      .where('ap.id = :id', { id })
      .andWhere('ap."deletedAt" IS NULL')
      .getOne();
  }

  /**
   * Balance (amount − settledAmount) of APPROVED advances on a PO — the figure the PO-headroom
   * check consumes. PENDING and REJECTED rows are ignored: a pending advance has committed nothing.
   * The settled part is already inside the invoices it was settled into, so counting the full
   * amount would count it twice.
   */
  async sumUnsettledApprovedByPo(
    poId: string,
    em?: EntityManager,
    excludeId?: string,
  ): Promise<number> {
    const qb = this.repo(em)
      .createQueryBuilder('ap')
      .select('COALESCE(SUM(ap.amount - ap."settledAmount"), 0)', 'total')
      .where('ap."poId" = :poId', { poId })
      .andWhere('ap."deletedAt" IS NULL')
      .andWhere(`ap."approvalStatus" = 'APPROVED'`);

    if (excludeId) {
      qb.andWhere('ap.id != :excludeId', { excludeId });
    }

    const row = await qb.getRawOne<{ total: string }>();
    return Number(row?.total ?? 0);
  }

  /**
   * Money actually transferred to the vendor for an advance: bank transfers on its (live, not
   * rejected) advance book payments. Only this much of an advance can be settled — settling an
   * amount still waiting for a bank transfer would reduce the invoice for money the vendor has not
   * received.
   */
  async sumPaidByAdvance(advancePaymentId: string, em?: EntityManager): Promise<number> {
    const rows: { total: string }[] = await (em ?? this.repo().manager).query(
      `SELECT COALESCE(SUM(bt."transferAmount"), 0) AS total
         FROM bank_transfers bt
         JOIN book_payments bp ON bp.id = bt."bookPaymentId"
        WHERE bp."advancePaymentId" = $1
          AND bp."deletedAt" IS NULL
          AND bp."approvalStatus" <> 'REJECTED'
          AND bt."deletedAt" IS NULL
          AND bt."approvalStatus" <> 'REJECTED'`,
      [advancePaymentId],
    );
    return Number(rows[0]?.total ?? 0);
  }

  /** `sumPaidByAdvance` for many advances in one query; advances with nothing paid are absent. */
  async sumPaidByAdvanceIds(
    advanceIds: string[],
    em?: EntityManager,
  ): Promise<Map<string, number>> {
    if (advanceIds.length === 0) return new Map();
    const rows: { advancePaymentId: string; total: string }[] = await (
      em ?? this.repo().manager
    ).query(
      `SELECT bp."advancePaymentId", COALESCE(SUM(bt."transferAmount"), 0) AS total
         FROM bank_transfers bt
         JOIN book_payments bp ON bp.id = bt."bookPaymentId"
        WHERE bp."advancePaymentId" = ANY($1::uuid[])
          AND bp."deletedAt" IS NULL
          AND bp."approvalStatus" <> 'REJECTED'
          AND bt."deletedAt" IS NULL
          AND bt."approvalStatus" <> 'REJECTED'
        GROUP BY bp."advancePaymentId"`,
      [advanceIds],
    );
    return new Map(rows.map((r) => [r.advancePaymentId, Number(r.total)]));
  }

  /**
   * How each advance's balance was closed besides invoices, oldest first: refunds (bank transfers
   * received from the vendor, final once saved) and losses (any status, so the advance shows its
   * whole history).
   */
  async findClosuresByAdvanceIds(
    advanceIds: string[],
    em?: EntityManager,
  ): Promise<
    Array<{
      id: string;
      advancePaymentId: string;
      type: string;
      date: string;
      amount: string;
      utrNumber: string | null;
      approvalStatus: string;
      rejectionReason: string | null;
      remarks: string | null;
    }>
  > {
    if (advanceIds.length === 0) return [];
    return await (em ?? this.repo().manager).query(
      `SELECT * FROM (
          SELECT bt.id, bt."advancePaymentId", 'REFUND' AS type,
                 to_char(bt."transferDate", 'YYYY-MM-DD') AS date, bt."transferAmount" AS amount,
                 bt."utrNumber", bt."approvalStatus", NULL::text AS "rejectionReason", bt.remarks,
                 bt."createdAt"
            FROM bank_transfers bt
           WHERE bt."advancePaymentId" = ANY($1::uuid[])
             AND bt."deletedAt" IS NULL
             AND ${transferIsRefundSql('bt')}
          UNION ALL
          SELECT l.id, l."advancePaymentId", 'LOSS' AS type,
                 to_char(l."lossDate", 'YYYY-MM-DD') AS date, l.amount,
                 NULL::varchar AS "utrNumber", l."approvalStatus", l."rejectionReason", l.remarks,
                 l."createdAt"
            FROM advance_losses l
           WHERE l."advancePaymentId" = ANY($1::uuid[])
             AND l."deletedAt" IS NULL
        ) c
        ORDER BY c.date ASC, c."createdAt" ASC`,
      [advanceIds],
    );
  }

  /**
   * What approved invoices on a PO still owe — net payable less advances settled and payments
   * booked. An advance can be settled against this, so it is room an advance may use.
   */
  async sumOpenInvoiceDueByPo(poId: string, em?: EntityManager): Promise<number> {
    const rows: { total: string }[] = await (em ?? this.repo().manager).query(
      `SELECT COALESCE(SUM(GREATEST(
                CASE WHEN i."isGstHold"
                     THEN i."taxableAmount" - COALESCE(i."tdsAmount", 0)
                     ELSE i."taxableAmount" + COALESCE(i."gstAmount", 0) - COALESCE(i."tdsAmount", 0)
                END
                - COALESCE(i."advanceSettledAmount", 0) - COALESCE(i."bookedTotal", 0), 0)), 0) AS total
         FROM site_invoices i
        WHERE i."poId" = $1
          AND i."partyType" = 'PURCHASE'
          AND i."approvalStatus" = 'APPROVED'
          AND i."deletedAt" IS NULL`,
      [poId],
    );
    return Number(rows[0]?.total ?? 0);
  }

  /**
   * Records that `amount` of `advancePaymentId` was consumed by `invoiceId`, and moves the
   * advance's own running total in the same step so the two can never disagree.
   *
   * `settledAmount` is incremented with a SQL expression rather than a read-modify-write: the
   * caller already holds a row lock from findSettlableByPo, but expressing it this way means a
   * stale in-memory copy cannot overwrite a concurrent change either.
   */
  async recordSettlement(
    params: { advancePaymentId: string; invoiceId: string; amount: number; createdBy: string },
    em: EntityManager,
  ): Promise<void> {
    const { advancePaymentId, invoiceId, amount, createdBy } = params;

    // `UQ_ADVANCE_SETTLEMENT_PAIR` keeps one row per (advance, invoice). Manual settlement can
    // legitimately touch the same pair more than once — ₹60,000 today, ₹40,000 next week — so the
    // row accumulates instead of a second insert failing on the constraint. The row therefore
    // means "total settled between these two", which is also what reversing it undoes.
    await em.query(
      `INSERT INTO advance_settlements ("advancePaymentId", "invoiceId", amount, "createdBy")
       VALUES ($1, $2, $3, $4)
       ON CONFLICT ("advancePaymentId", "invoiceId")
       DO UPDATE SET amount = advance_settlements.amount + EXCLUDED.amount`,
      [advancePaymentId, invoiceId, amount, createdBy],
    );

    await em
      .getRepository(AdvancePaymentEntity)
      .update({ id: advancePaymentId }, { settledAmount: () => `"settledAmount" + ${amount}` });
  }

  /**
   * Undoes every settlement an invoice caused, restoring each advance's balance.
   *
   * Returns how much was given back, so the caller can log or assert on it. The advances are
   * row-locked first: an unlock and a concurrent approval on the same PO would otherwise race on
   * `settledAmount`.
   */
  async reverseSettlementsForInvoice(invoiceId: string, em: EntityManager): Promise<number> {
    const rows = await em.getRepository(AdvanceSettlementEntity).find({ where: { invoiceId } });

    if (rows.length === 0) {
      return 0;
    }

    await em
      .getRepository(AdvancePaymentEntity)
      .createQueryBuilder('ap')
      .setLock('pessimistic_write')
      .where('ap.id IN (:...ids)', { ids: rows.map((r) => r.advancePaymentId) })
      .getMany();

    for (const row of rows) {
      await em
        .getRepository(AdvancePaymentEntity)
        .update(
          { id: row.advancePaymentId },
          { settledAmount: () => `GREATEST("settledAmount" - ${Number(row.amount)}, 0)` },
        );
    }

    await em.getRepository(AdvanceSettlementEntity).delete({ invoiceId });

    return rows.reduce((sum, r) => sum + Number(r.amount), 0);
  }

  /**
   * The settlement history for a set of advances — which invoice took how much, and when.
   *
   * Batched by id list so a list endpoint costs one query rather than one per row. Ordered oldest
   * first so the caller sees the same sequence settlement actually consumed them in.
   */
  async findSettlementsByAdvanceIds(
    advanceIds: string[],
    em?: EntityManager,
  ): Promise<
    Array<{
      id: string;
      advancePaymentId: string;
      invoiceId: string;
      invoiceNumber: string | null;
      invoiceDate: Date | null;
      amount: string;
      settledAt: Date;
    }>
  > {
    if (advanceIds.length === 0) return [];

    return await (em ?? this.repository.manager).query(
      `SELECT s.id, s."advancePaymentId", s."invoiceId", i."invoiceNumber", i."invoiceDate",
              s.amount, s."settledAt"
         FROM advance_settlements s
         LEFT JOIN site_invoices i ON i.id = s."invoiceId"
        WHERE s."advancePaymentId" = ANY($1::uuid[])
        ORDER BY s."settledAt" ASC`,
      [advanceIds],
    );
  }

  /**
   * Undoes exactly one settlement, restoring that advance's balance. Returns the amount released,
   * or 0 when the row does not exist or does not belong to the given invoice.
   *
   * Scoped by invoice as well as id so a settlement can never be reversed through the wrong
   * invoice's endpoint.
   */
  async reverseSettlement(
    settlementId: string,
    invoiceId: string,
    em: EntityManager,
  ): Promise<number> {
    const row = await em
      .getRepository(AdvanceSettlementEntity)
      .findOne({ where: { id: settlementId, invoiceId } });
    if (!row) return 0;

    // Lock the advance before moving its running total, matching recordSettlement.
    await em
      .getRepository(AdvancePaymentEntity)
      .createQueryBuilder('ap')
      .setLock('pessimistic_write')
      .where('ap.id = :id', { id: row.advancePaymentId })
      .getOne();

    const amount = Number(row.amount);
    await em
      .getRepository(AdvancePaymentEntity)
      .update(
        { id: row.advancePaymentId },
        { settledAmount: () => `GREATEST("settledAmount" - ${amount}, 0)` },
      );
    await em.getRepository(AdvanceSettlementEntity).delete({ id: settlementId });

    return amount;
  }

  /** The mirror of the above: which advances covered a set of invoices, and by how much. */
  async findSettlementsByInvoiceIds(
    invoiceIds: string[],
    em?: EntityManager,
  ): Promise<
    Array<{
      id: string;
      invoiceId: string;
      advancePaymentId: string;
      advanceNumber: string | null;
      advanceDate: Date | null;
      amount: string;
      settledAt: Date;
    }>
  > {
    if (invoiceIds.length === 0) return [];

    return await (em ?? this.repository.manager).query(
      `SELECT s.id, s."invoiceId", s."advancePaymentId", a."advanceNumber", a."advanceDate",
              s.amount, s."settledAt"
         FROM advance_settlements s
         LEFT JOIN advance_payments a ON a.id = s."advancePaymentId"
        WHERE s."invoiceId" = ANY($1::uuid[])
        ORDER BY s."settledAt" ASC`,
      [invoiceIds],
    );
  }

  /** Advances on a PO with balance left, oldest first — the FIFO order settlement consumes in. */
  async findSettlableByPo(poId: string, em: EntityManager): Promise<AdvancePaymentEntity[]> {
    return await em
      .getRepository(AdvancePaymentEntity)
      .createQueryBuilder('ap')
      .setLock('pessimistic_write')
      .where('ap."poId" = :poId', { poId })
      .andWhere('ap."deletedAt" IS NULL')
      .andWhere(`ap."approvalStatus" = 'APPROVED'`)
      .andWhere('ap.amount > ap."settledAmount"')
      .orderBy('ap."advanceDate"', 'ASC')
      .addOrderBy('ap."createdAt"', 'ASC')
      .getMany();
  }
}
