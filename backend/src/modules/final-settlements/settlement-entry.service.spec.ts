// Loaded first: the entities import each other, and this order resolves the cycle.
import '../users/entities/user.entity';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  ApprovalStatus,
  TransactionType,
} from '../expense-tracker/constants/expense-tracker.constants';
import { SettlementEntryService } from './settlement-entry.service';
import {
  FinalSettlementEventKind,
  FinalSettlementStatus,
} from './constants/final-settlement.constants';

jest.mock('env-configs', () => ({ Environments: {} }), { virtual: true });

const DECISION = {
  entryId: 'exp-1',
  transactionId: 'fs-1',
  description: '10 days of earned leave',
  amount: 5000,
  transactionType: TransactionType.DEBIT,
  approvalStatus: ApprovalStatus.REJECTED,
  reason: 'Wrong days',
  actorId: 'hr-1',
};

const setup = (settlement: object | null, paidOut: object[] = []) => {
  const update = jest.fn();
  const builder: any = { getOne: jest.fn().mockResolvedValue(settlement) };
  builder.setLock = () => builder;
  builder.where = () => builder;
  const em: any = {
    getRepository: () => ({ createQueryBuilder: () => builder, update }),
    query: jest.fn().mockResolvedValue(paidOut),
  };
  const post = jest.fn();
  return { em, update, post, service: new SettlementEntryService({ post } as any) };
};
const DRAFT = { id: 'fs-1', userId: 'emp-1', status: FinalSettlementStatus.DRAFT, events: [] };

describe('SettlementEntryService', () => {
  it('gives the leave back and notes it when a leave entry is rejected', async () => {
    const { service, em, post, update } = setup(DRAFT, [
      { leaveCategory: 'earned', financialYear: '2026-2027', days: '10' },
    ]);
    await service.onDecision(em, DECISION);
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'emp-1', leaveCategory: 'earned', days: 10 }),
      em,
    );
    expect(update.mock.calls[0][1].events).toEqual([
      expect.objectContaining({
        kind: FinalSettlementEventKind.ENTRY_REJECTED,
        by: 'hr-1',
        note: '10 days of earned leave\nWrong days',
        netAmount: 5000,
      }),
    ]);
  });

  it('leaves entries of no settlement alone', async () => {
    const { service, em, post, update } = setup(null);
    await service.onDecision(em, DECISION);
    expect(post).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['a closed settlement', { status: FinalSettlementStatus.CLOSED }, {}, ConflictException],
    ['approving again', {}, { approvalStatus: ApprovalStatus.APPROVED }, ConflictException],
    ['your own settlement', {}, { actorId: 'emp-1' }, ForbiddenException],
  ])('refuses %s', async (_, settlement, decision, error) => {
    const { service, em, post, update } = setup({ ...DRAFT, ...settlement });
    await expect(service.onDecision(em, { ...DECISION, ...decision })).rejects.toBeInstanceOf(
      error,
    );
    expect(post).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
