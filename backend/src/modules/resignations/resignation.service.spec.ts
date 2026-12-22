// Loaded first: the entities import each other, and this order resolves the cycle.
import { UserEntity } from '../users/entities/user.entity';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { DateTimeService } from 'src/utils/datetime/datetime.service';
import { FinalSettlementEntity } from '../final-settlements/entities/final-settlement.entity';
import { ResignationEntity } from './entities/resignation.entity';
import { ResignationService } from './resignation.service';
import { ExitType, ResignationStatus, ShortNoticeAction } from './constants/resignation.constants';
import {
  addMonths,
  isCalendarDay,
  defaultNoticeTerms,
  offerNoticeTerms,
  shortNoticeDays,
} from './resignation.rules';
import { validateNoticePolicy } from './notice-policy';

jest.mock('env-configs', () => ({ Environments: {} }), { virtual: true });

const EMPLOYEE = { id: 'emp-1', firstName: 'Asha', lastName: 'Verma', status: 'ACTIVE' };
const SUBMITTED = {
  id: 'res-1',
  userId: 'emp-1',
  status: ResignationStatus.SUBMITTED,
  note: 'Moving home',
  submittedOn: '2026-12-01',
  requestedLastDate: '2026-12-31',
  noticeDays: 30,
  issueNumber: 1,
  events: [],
};

const NOTICE_POLICY = { noticeDays: 30, probationMonths: 6, probationNoticeDays: 15 };

const setup = (
  resignation: object = SUBMITTED,
  user: object = EMPLOYEE,
  settlement: object | null = null,
) => {
  const resignations = {
    findOne: jest.fn().mockResolvedValue(resignation),
    update: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((value) => value),
    save: jest.fn((value) => Promise.resolve({ ...value, id: 'res-1' })),
  };
  const users = { findOne: jest.fn().mockResolvedValue(user), update: jest.fn() };
  const repositories = new Map<unknown, object>([
    [ResignationEntity, resignations],
    [UserEntity, users],
    [FinalSettlementEntity, { findOne: jest.fn().mockResolvedValue(settlement) }],
  ]);
  const drafts = {
    syncWithResignation: jest.fn().mockResolvedValue(null),
    cancelDraftOf: jest.fn(),
    ownOf: jest.fn().mockResolvedValue(null),
  };
  const manager = {
    getRepository: (entity: unknown) =>
      repositories.get(entity) ?? { findOne: jest.fn().mockResolvedValue(null) },
  };
  const notify = jest.fn();
  const service = new ResignationService(
    resignations as any,
    { ...manager, manager, transaction: (run: any) => run(manager) } as any,
    { formatDay: (day: string) => day } as any,
    { getConfigValue: jest.fn().mockResolvedValue(NOTICE_POLICY) } as any,
    drafts as any,
    { notify } as any,
    { usersWithPermission: jest.fn().mockResolvedValue(['hr-1', 'emp-1']) } as any,
    { getTodayString: () => '2026-12-10', toDateString: new DateTimeService().toDateString } as any,
    {} as any,
  );
  return { service, resignations, users, notify, drafts };
};

describe('resignation rules', () => {
  it('counts unserved notice days', () => {
    expect(shortNoticeDays('2026-12-01', '2026-12-31', 30)).toBe(0);
    expect(shortNoticeDays('2026-12-01', '2026-12-21', 30)).toBe(10);
    expect(shortNoticeDays('2026-12-01', '2027-02-01', 30)).toBe(0);
  });

  it('uses the probation notice only during probation', () => {
    const offer = {
      isProbation: true,
      probationMonths: 6,
      probationNoticeDays: 7,
      noticePeriodDays: 60,
      joiningDate: '2026-08-01',
    };
    expect(offerNoticeTerms(offer, '2026-12-10').days).toBe(7);
    expect(offerNoticeTerms(offer, '2027-02-01').days).toBe(60);
  });

  it('uses the configured notice when there is no offer', () => {
    const policy = { noticeDays: 45, probationMonths: 6, probationNoticeDays: 10 };
    expect(defaultNoticeTerms(policy, 'Probation').days).toBe(10);
    expect(defaultNoticeTerms(policy, 'FULL_TIME').days).toBe(45);
    expect(defaultNoticeTerms(policy, null).days).toBe(45);
  });

  it('refuses a broken notice configuration', () => {
    expect(
      validateNoticePolicy({ noticeDays: 30, probationMonths: 6, probationNoticeDays: 0 }),
    ).toEqual([]);
    expect(validateNoticePolicy(null)).toHaveLength(3);
    expect(
      validateNoticePolicy({ noticeDays: '30', probationMonths: 0, probationNoticeDays: 15 }),
    ).toHaveLength(2);
  });

  it('handles month ends and impossible dates', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(isCalendarDay('2026-02-31')).toBe(false);
    expect(isCalendarDay('2028-02-29')).toBe(true);
  });
});

describe('ResignationService', () => {
  it('submits with the default notice and tells HR, not the employee', async () => {
    const { service, resignations, notify } = setup();
    await service.submit('emp-1', {
      reason: 'PERSONAL' as any,
      note: 'Moving home',
      requestedLastDate: '2027-01-09',
    });
    expect(resignations.save).toHaveBeenCalledWith(
      expect.objectContaining({ submittedOn: '2026-12-10', noticeDays: 30 }),
    );
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userIds: ['hr-1'] }));
  });

  it('refuses a last day after the notice period', async () => {
    const { service, resignations } = setup();
    await expect(
      service.submit('emp-1', {
        reason: 'PERSONAL' as any,
        note: 'x',
        requestedLastDate: '2027-01-10',
      }),
    ).rejects.toThrow('2027-01-09');
    expect(resignations.save).not.toHaveBeenCalled();
  });

  it('does not let someone who is already leaving resign', async () => {
    const { service } = setup(SUBMITTED, { ...EMPLOYEE, lastWorkingDate: '2026-12-20' });
    await expect(
      service.submit('emp-1', {
        reason: 'PERSONAL' as any,
        note: 'x',
        requestedLastDate: '2027-01-09',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('accepts: the last working day goes to the employee record', async () => {
    const { service, resignations, users } = setup();
    await service.accept(
      'res-1',
      {
        lastWorkingDate: '2026-12-21',
        noticeDays: 30,
        shortNoticeAction: ShortNoticeAction.WAIVE,
      },
      'hr-1',
    );
    expect(resignations.update).toHaveBeenCalledWith(
      { id: 'res-1' },
      expect.objectContaining({
        status: ResignationStatus.ACCEPTED,
        shortNoticeAction: ShortNoticeAction.WAIVE,
      }),
    );
    expect(users.update).toHaveBeenCalledWith(
      { id: 'emp-1' },
      expect.objectContaining({ lastWorkingDate: new Date(2026, 11, 21) }),
    );
  });

  it('needs a decision on unserved notice, and drops it when nothing is unserved', async () => {
    const { service, resignations } = setup();
    await expect(
      service.accept('res-1', { lastWorkingDate: '2026-12-21', noticeDays: 30 }, 'hr-1'),
    ).rejects.toThrow(BadRequestException);
    await service.accept(
      'res-1',
      {
        lastWorkingDate: '2026-12-31',
        noticeDays: 30,
        shortNoticeAction: ShortNoticeAction.RECOVER,
      },
      'hr-1',
    );
    expect(resignations.update.mock.calls[0][1].shortNoticeAction).toBeNull();
  });

  it('blocks deciding your own resignation, or one that is already decided', async () => {
    const terms = { lastWorkingDate: '2026-12-31', noticeDays: 30 };
    await expect(setup().service.accept('res-1', terms, 'emp-1')).rejects.toThrow(
      ForbiddenException,
    );
    const withdrawn = setup({ ...SUBMITTED, status: ResignationStatus.WITHDRAWN });
    await expect(withdrawn.service.accept('res-1', terms, 'hr-1')).rejects.toThrow(
      ConflictException,
    );
  });

  it('re-issues the letter when the terms change', async () => {
    const { service, resignations } = setup({
      ...SUBMITTED,
      status: ResignationStatus.ACCEPTED,
      letterKey: 'old.pdf',
    });
    await service.change(
      'res-1',
      { lastWorkingDate: '2027-01-05', noticeDays: 30, note: 'Handover' },
      'hr-1',
    );
    expect(resignations.update).toHaveBeenCalledWith(
      { id: 'res-1' },
      expect.objectContaining({ issueNumber: 2, letterKey: null }),
    );
  });

  it('cancelling clears the last working day', async () => {
    const accepted = { ...SUBMITTED, status: ResignationStatus.ACCEPTED };
    const { service, users } = setup(accepted);
    await service.cancel('res-1', { reason: 'Stays' }, 'hr-1');
    expect(users.update).toHaveBeenCalledWith(
      { id: 'emp-1' },
      expect.objectContaining({ lastWorkingDate: null }),
    );
  });

  it('cancels the settlement draft with the resignation', async () => {
    const accepted = { ...SUBMITTED, status: ResignationStatus.ACCEPTED };
    const { service, drafts } = setup(accepted, EMPLOYEE, { status: 'DRAFT' });
    await service.cancel('res-1', { reason: 'Stays' }, 'hr-1');
    expect(drafts.cancelDraftOf).toHaveBeenCalledWith(expect.anything(), 'emp-1', 'hr-1', 'Stays');
  });

  it('cannot be changed or cancelled once the settlement is approved', async () => {
    const accepted = { ...SUBMITTED, status: ResignationStatus.ACCEPTED };
    const { service, users } = setup(accepted, EMPLOYEE, { status: 'CLOSED' });
    await expect(service.cancel('res-1', { reason: 'Stays' }, 'hr-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(users.update).not.toHaveBeenCalled();
  });

  it('accepts even when the draft cannot be made, and says why', async () => {
    const { service, drafts } = setup();
    drafts.syncWithResignation.mockResolvedValue('No salary structure.');
    const saved = await service.accept(
      'res-1',
      { lastWorkingDate: '2026-12-31', noticeDays: 30 },
      'hr-1',
    );
    expect(saved.warning).toContain('No salary structure.');
  });

  it('changes a termination without notice days or notifications', async () => {
    const termination = {
      ...SUBMITTED,
      type: ExitType.TERMINATION,
      status: ResignationStatus.ACCEPTED,
    };
    const { service, resignations, notify, drafts } = setup(termination);
    await service.change(
      'res-1',
      { lastWorkingDate: '2026-11-25', noticeDays: 30, note: 'Earlier' },
      'hr-1',
    );
    expect(resignations.update).toHaveBeenCalledWith(
      { id: 'res-1' },
      expect.objectContaining({ lastWorkingDate: '2026-11-25', noticeDays: 0 }),
    );
    expect(notify).not.toHaveBeenCalled();
    expect(drafts.syncWithResignation).toHaveBeenCalledWith('emp-1', 'hr-1');
  });

  it('records a resignation for an employee, with the notice end as the default last day', async () => {
    const { service, resignations, notify, drafts } = setup();
    const dto = {
      userId: 'emp-1',
      reason: 'PERSONAL' as any,
      note: 'Signed letter',
      submittedOn: '2026-12-05',
    };
    await service.record(dto, 'hr-1');
    expect(resignations.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ResignationStatus.SUBMITTED,
        submittedOn: '2026-12-05',
        requestedLastDate: '2027-01-04',
        createdBy: 'hr-1',
      }),
    );
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userIds: ['emp-1'] }));
    expect(drafts.syncWithResignation).not.toHaveBeenCalled();
    await expect(service.record({ ...dto, submittedOn: '2026-12-11' }, 'hr-1')).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.record(dto, 'emp-1')).rejects.toThrow(ForbiddenException);
  });

  it('terminates: a record accepted from the start, the last day and a draft', async () => {
    const { service, resignations, users, notify, drafts } = setup();
    const dto = { userId: 'emp-1', lastWorkingDate: '2026-12-10', reason: 'Misconduct' };
    expect((await service.terminate(dto, 'hr-1')).warning).toBeNull();
    expect(resignations.save).toHaveBeenCalledWith(
      expect.objectContaining({
        type: ExitType.TERMINATION,
        status: ResignationStatus.ACCEPTED,
        note: 'Misconduct',
      }),
    );
    expect(users.update).toHaveBeenCalled();
    expect(drafts.syncWithResignation).toHaveBeenCalledWith('emp-1', 'hr-1');
    expect(notify).not.toHaveBeenCalled();
  });

  it('records no second exit', async () => {
    const { service } = setup(SUBMITTED, { ...EMPLOYEE, lastWorkingDate: '2026-12-20' });
    await expect(
      service.terminate(
        { userId: 'emp-1', lastWorkingDate: '2026-12-10', reason: 'Misconduct' },
        'hr-1',
      ),
    ).rejects.toThrow(ConflictException);
  });
});
