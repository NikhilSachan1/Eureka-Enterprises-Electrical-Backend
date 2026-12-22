import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  ApprovalStatus,
  TransactionType,
} from '../expense-tracker/constants/expense-tracker.constants';
import {
  LEAVE_LEDGER_REASONS,
  LeaveLedgerEntryType,
} from '../leave-balances/constants/leave-ledger.constants';
import { LeaveLedgerService } from '../leave-balances/leave-ledger.service';
import { FinalSettlementEntity } from './entities/final-settlement.entity';
import {
  FINAL_SETTLEMENT_ERRORS,
  FinalSettlementEventKind,
  FinalSettlementStatus,
} from './constants/final-settlement.constants';
import { buildPaidOutLeaveQuery } from './queries/final-settlement.queries';
import { PaidOutLeave, SettlementEntryDecision } from './final-settlement.types';

/**
 * Keeps a settlement right when one of its entries is decided on the expense or fuel page.
 * Rejecting takes the entry back: leave paid with it returns to the balance, and the settlement
 * shows the amount as open again. A rejected entry is not approved again, it is added again.
 */
@Injectable()
export class SettlementEntryService {
  constructor(private readonly leaveLedgerService: LeaveLedgerService) {}

  /** Runs in the transaction that saves the decision. Entries of no settlement are left alone. */
  async onDecision(em: EntityManager, decision: SettlementEntryDecision): Promise<void> {
    const { transactionId, actorId, amount, transactionType } = decision;
    const settlement = await this.settlementOf(em, transactionId);
    if (!settlement) return;
    if (settlement.userId === actorId) {
      throw new ForbiddenException(FINAL_SETTLEMENT_ERRORS.OWN_SETTLEMENT);
    }
    if (settlement.status !== FinalSettlementStatus.DRAFT) {
      throw new ConflictException(FINAL_SETTLEMENT_ERRORS.ENTRY_LOCKED);
    }
    if (decision.approvalStatus !== ApprovalStatus.REJECTED) {
      throw new ConflictException(FINAL_SETTLEMENT_ERRORS.ENTRY_REJECTED);
    }

    await this.giveLeaveBack(em, settlement, decision);
    await em.getRepository(FinalSettlementEntity).update(
      { id: settlement.id },
      {
        updatedBy: actorId,
        events: [
          ...(settlement.events ?? []),
          {
            kind: FinalSettlementEventKind.ENTRY_REJECTED,
            at: new Date(),
            by: actorId,
            note: [decision.description, decision.reason].filter(Boolean).join('\n') || null,
            netAmount: Number(amount) * (transactionType === TransactionType.DEBIT ? 1 : -1),
          },
        ],
      },
    );
  }

  /** `transactionId` is free text on other entries, so it is compared as text. */
  private async settlementOf(
    em: EntityManager,
    transactionId: string | null,
  ): Promise<FinalSettlementEntity | null> {
    if (!transactionId) return null;
    return await em
      .getRepository(FinalSettlementEntity)
      .createQueryBuilder('settlement')
      .setLock('pessimistic_write')
      .where('settlement.id::text = :transactionId', { transactionId })
      .getOne();
  }

  private async giveLeaveBack(
    em: EntityManager,
    settlement: FinalSettlementEntity,
    { entryId, actorId }: SettlementEntryDecision,
  ): Promise<void> {
    const { query, params } = buildPaidOutLeaveQuery(settlement.id, entryId);
    const paidOut = (await em.query(query, params)) as PaidOutLeave[];
    for (const { leaveCategory, financialYear, days } of paidOut) {
      await this.leaveLedgerService.post(
        {
          userId: settlement.userId,
          leaveCategory,
          financialYear,
          entryType: LeaveLedgerEntryType.EXIT_ENCASHMENT,
          days: Number(days),
          reason: LEAVE_LEDGER_REASONS.EXIT_ENCASHMENT_REJECTED,
          metadata: { finalSettlementId: settlement.id, expenseId: entryId },
          createdBy: actorId,
        },
        em,
      );
    }
  }
}
