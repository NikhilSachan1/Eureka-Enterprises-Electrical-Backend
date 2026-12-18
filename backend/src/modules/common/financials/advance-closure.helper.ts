import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AdvancePaymentEntity } from 'src/modules/advance-payments/entities/advance-payment.entity';
import { ADVANCE_CLOSURE_ERRORS } from 'src/modules/advance-payments/constants/advance-payment.constants';
import { FinancialApprovalStatus } from './financial.constants';
import { formatInr, roundInr } from './amount-format.helper';

/**
 * Closing an advance's open balance: by a refund (a bank transfer received from the vendor) or a
 * loss (`advance_losses`). Both go through these helpers, so the ceiling and the bookkeeping on
 * the advance are the same whichever way it is closed.
 */

/** Bank transfer direction, relative to us: money out or money in. */
export enum BankTransferDirection {
  PAID = 'PAID',
  RECEIVED = 'RECEIVED',
}

/**
 * SQL: the transfer moves money the usual way for its side — paid to a vendor, received from a
 * contractor — so it settles the account. Everything that adds up "paid" / "received" uses this.
 */
export const transferSettlesSql = (alias = 'bt'): string =>
  `${alias}."direction" = CASE WHEN ${alias}."partyType" = 'SALE' THEN 'RECEIVED' ELSE 'PAID' END`;

/** SQL: the opposite way — a refund (money back from a vendor). */
export const transferIsRefundSql = (alias = 'bt'): string => `NOT (${transferSettlesSql(alias)})`;

/** The parts of an advance that decide how much of it can still be closed. */
export interface AdvanceClosableBreakdown {
  paid: number;
  settledByInvoices: number;
  recovered: number;
  pendingLoss: number;
  available: number;
}

/** Locks the advance row for the rest of the transaction. */
export async function lockAdvanceForClosure(
  em: EntityManager,
  advancePaymentId: string,
): Promise<AdvancePaymentEntity> {
  const advance = await em
    .getRepository(AdvancePaymentEntity)
    .createQueryBuilder('ap')
    .setLock('pessimistic_write')
    .where('ap.id = :id', { id: advancePaymentId })
    .andWhere('ap."deletedAt" IS NULL')
    .getOne();
  if (!advance) throw new NotFoundException(ADVANCE_CLOSURE_ERRORS.ADVANCE_NOT_FOUND);
  return advance;
}

export function assertAdvanceApproved(advance: AdvancePaymentEntity): void {
  if (advance.approvalStatus !== FinancialApprovalStatus.APPROVED) {
    throw new BadRequestException(
      ADVANCE_CLOSURE_ERRORS.ADVANCE_NOT_APPROVED.replace(
        '{status}',
        String(advance.approvalStatus).toLowerCase(),
      ),
    );
  }
}

/**
 * Only money that reached the vendor can be closed, so the ceiling is the paid part of the advance
 * (capped at its amount) less what invoices adjusted and what was already refunded / lost.
 * `countPendingLoss` also holds back losses still waiting for approval (when recording something
 * new); `excludeLossId` leaves out the loss being approved.
 */
export async function advanceClosableBreakdown(
  em: EntityManager,
  advance: AdvancePaymentEntity,
  opts: { countPendingLoss: boolean; excludeLossId?: string },
): Promise<AdvanceClosableBreakdown> {
  const [paidRow]: { total: string }[] = await em.query(
    `SELECT COALESCE(SUM(bt."transferAmount"), 0) AS total
       FROM bank_transfers bt
       JOIN book_payments bp ON bp.id = bt."bookPaymentId"
      WHERE bp."advancePaymentId" = $1
        AND bp."deletedAt" IS NULL AND bp."approvalStatus" <> 'REJECTED'
        AND bt."deletedAt" IS NULL AND bt."approvalStatus" <> 'REJECTED'`,
    [advance.id],
  );
  const paid = Number(paidRow?.total ?? 0);

  let pendingLoss = 0;
  if (opts.countPendingLoss) {
    const [pendingRow]: { total: string }[] = await em.query(
      `SELECT COALESCE(SUM(l.amount), 0) AS total
         FROM advance_losses l
        WHERE l."advancePaymentId" = $1 AND l."deletedAt" IS NULL
          AND l."approvalStatus" = 'PENDING'
          AND ($2::uuid IS NULL OR l.id <> $2::uuid)`,
      [advance.id, opts.excludeLossId ?? null],
    );
    pendingLoss = Number(pendingRow?.total ?? 0);
  }

  const settledTotal = Number(advance.settledAmount ?? 0);
  const recovered = Number(advance.recoveredAmount ?? 0);
  return {
    paid,
    settledByInvoices: roundInr(settledTotal - recovered),
    recovered,
    pendingLoss,
    available: roundInr(Math.min(Number(advance.amount), paid) - settledTotal - pendingLoss),
  };
}

/** Throws a message that spells the ceiling out when `amount` does not fit. */
export function assertAdvanceClosable(
  advance: AdvancePaymentEntity,
  breakdown: AdvanceClosableBreakdown,
  amount: number,
): void {
  const fill = (message: string): string =>
    message
      .replace('{advanceNumber}', advance.advanceNumber)
      .replace('{paid}', formatInr(breakdown.paid))
      .replace('{settled}', formatInr(breakdown.settledByInvoices))
      .replace('{recovered}', formatInr(breakdown.recovered))
      .replace('{pending}', formatInr(breakdown.pendingLoss))
      .replace(/\{available\}/g, formatInr(Math.max(0, breakdown.available)));

  if (!(amount > 0)) {
    throw new BadRequestException(ADVANCE_CLOSURE_ERRORS.AMOUNT_MUST_BE_POSITIVE);
  }
  if (breakdown.available <= 0) {
    throw new BadRequestException(fill(ADVANCE_CLOSURE_ERRORS.NOTHING_TO_CLOSE));
  }
  if (roundInr(amount) > breakdown.available) {
    throw new BadRequestException(
      fill(ADVANCE_CLOSURE_ERRORS.EXCEEDS_CLOSABLE).replace('{requested}', formatInr(amount)),
    );
  }
}

/**
 * Books a refund / loss on its advance (`delta` > 0) or takes it back out (`delta` < 0): both
 * `settledAmount` (so every "balance = amount − settledAmount" stays right) and `recoveredAmount`.
 */
export async function applyAdvanceClosure(
  em: EntityManager,
  advance: AdvancePaymentEntity,
  delta: number,
): Promise<void> {
  if (delta < 0 && roundInr(Number(advance.recoveredAmount ?? 0) + delta) < 0) {
    throw new BadRequestException(ADVANCE_CLOSURE_ERRORS.CANNOT_REVERSE);
  }
  await em.query(
    `UPDATE advance_payments
        SET "settledAmount" = "settledAmount" + $2,
            "recoveredAmount" = "recoveredAmount" + $2,
            "updatedAt" = NOW()
      WHERE id = $1`,
    [advance.id, roundInr(delta)],
  );
}
