import { BadRequestException } from '@nestjs/common';
import { UserService } from './user.service';
import { USERS_ERRORS, USERS_RESPONSES, UserStatus } from './constants/user.constants';

jest.mock('env-configs', () => ({ Environments: { FE_BASE_URL: 'http://localhost' } }), {
  virtual: true,
});
jest.mock('../notifications/notification.service', () => ({ NotificationService: class {} }));
jest.mock('../common/email/email.service', () => ({ EmailService: class {} }));
jest.mock('../common/whatsapp/whatsapp.service', () => ({ WhatsAppService: class {} }));
jest.mock('../common/file-upload/files.service', () => ({ FilesService: class {} }));
jest.mock('../salary-structures/salary-structure.service', () => ({
  SalaryStructureService: class {},
}));
jest.mock('../leave-balances/leave-accrual.service', () => ({ LeaveAccrualService: class {} }));

const ID = '0b6c5c1e-1111-4111-8111-111111111111';

describe('UserService leaving and rejoining', () => {
  let service: UserService;
  let user: Record<string, unknown>;
  let openDraft: boolean;
  let exitDay: string | null;
  let userRepository: any;
  let leaveAccrualService: any;
  let managerUpdate: jest.Mock;
  let managerQuery: jest.Mock;

  beforeEach(() => {
    openDraft = false;
    exitDay = '2026-12-21';
    user = {
      id: ID,
      isSystemUser: false,
      status: UserStatus.ARCHIVED,
      lastWorkingDate: '2026-12-21',
    };
    userRepository = {
      // Like the entity: isSystemUser is only matched in where, never loaded.
      findOne: jest
        .fn()
        .mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
          where.isSystemUser && !user.isSystemUser ? null : user,
        ),
      update: jest.fn(),
      delete: jest.fn(),
    };
    leaveAccrualService = { grantJoiningAdvance: jest.fn() };
    managerUpdate = jest.fn();
    managerQuery = jest.fn();
    const dataSource = {
      transaction: (run: (manager: unknown) => unknown) =>
        run({ getRepository: () => ({ update: managerUpdate }), query: managerQuery }),
      query: jest
        .fn()
        .mockImplementation(async (sql: string) =>
          sql.includes(`"lastDay"`) ? [{ lastDay: exitDay }] : openDraft ? [{ userId: ID }] : [],
        ),
    };
    const dateTimeService = {
      toDateString: (value: Date) => value.toISOString().slice(0, 10),
      getTodayString: () => '2027-01-05',
    };
    service = new UserService(
      userRepository,
      {
        convertEmptyStringsToNull: (value: unknown) => value,
        getSuccessMessage: () => ({ message: 'deleted' }),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      { findAll: jest.fn().mockResolvedValue([]) } as any,
      {} as any,
      { findAll: jest.fn().mockResolvedValue([]) } as any,
      {} as any,
      leaveAccrualService,
      dateTimeService as any,
      dataSource as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  it('never archives an employee directly: they leave through an exit', async () => {
    user.status = UserStatus.ACTIVE;
    await expect(service.updateEmployee(ID, { status: UserStatus.ARCHIVED })).rejects.toThrow(
      USERS_ERRORS.USER_ARCHIVE_VIA_EXIT,
    );
  });

  it('sends plain Active to rejoin when no full and final is open', async () => {
    await expect(service.updateEmployee(ID, { status: UserStatus.ACTIVE })).rejects.toThrow(
      USERS_ERRORS.USER_USE_REJOIN,
    );
  });

  it('rejoins from a new date: exit kept as history, last day cleared, leave advanced', async () => {
    const result = await service.rejoin(ID, { dateOfJoining: '2027-01-05' }, 'hr-id');

    expect(result.message).toBe(USERS_RESPONSES.REJOINED);
    expect(managerUpdate).toHaveBeenCalledWith(
      { id: ID },
      expect.objectContaining({
        status: UserStatus.ACTIVE,
        dateOfJoining: new Date('2027-01-05'),
        lastWorkingDate: null,
        updatedBy: 'hr-id',
      }),
    );
    const [periodSql, periodParams] = managerQuery.mock.calls[0];
    expect(periodSql).toContain('INSERT INTO employment_periods');
    expect(periodParams).toEqual([ID, null, '2026-12-21', '2027-01-05', 'hr-id']);
    const [sql, params] = managerQuery.mock.calls[1];
    expect(sql).toContain("status = 'REJOINED'");
    expect(JSON.parse(params[1])[0]).toMatchObject({ kind: 'REJOINED', by: 'hr-id' });
    expect(leaveAccrualService.grantJoiningAdvance).toHaveBeenCalledWith(
      ID,
      '2027-01-05',
      '2027-01-05',
      'hr-id',
      expect.anything(),
    );
  });

  it('refuses a joining date on or before the last working day', async () => {
    await expect(service.rejoin(ID, { dateOfJoining: '2026-12-21' }, 'hr-id')).rejects.toThrow(
      BadRequestException,
    );
    expect(managerUpdate).not.toHaveBeenCalled();
  });

  it('uses the last day kept on their exit when the user row has none', async () => {
    user.lastWorkingDate = null;
    exitDay = '2026-12-10';
    await expect(service.rejoin(ID, { dateOfJoining: '2026-11-01' }, 'hr-id')).rejects.toThrow(
      'after their last working day (2026-12-10)',
    );
    expect(managerUpdate).not.toHaveBeenCalled();
  });

  it('with no last day anywhere, needs a date after the earlier joining date', async () => {
    user.lastWorkingDate = null;
    user.dateOfJoining = '2026-06-01';
    exitDay = null;
    await expect(service.rejoin(ID, { dateOfJoining: '2026-05-01' }, 'hr-id')).rejects.toThrow(
      'after their earlier joining date (2026-06-01)',
    );
    expect(managerUpdate).not.toHaveBeenCalled();
  });

  it('with a draft still open only makes them active, so the draft goes on', async () => {
    openDraft = true;
    const result = await service.rejoin(ID, { dateOfJoining: '2027-01-05' }, 'hr-id');

    expect(result.message).toBe(USERS_RESPONSES.ACTIVE_SETTLEMENT_OPEN);
    expect(userRepository.update).toHaveBeenCalledWith(
      { id: ID },
      { status: UserStatus.ACTIVE, updatedBy: 'hr-id' },
    );
    expect(managerQuery).not.toHaveBeenCalled();
    expect(leaveAccrualService.grantJoiningAdvance).not.toHaveBeenCalled();
  });

  it('refuses a joining date after today', async () => {
    await expect(service.rejoin(ID, { dateOfJoining: '2027-01-06' }, 'hr-id')).rejects.toThrow(
      USERS_ERRORS.REJOIN_IN_FUTURE,
    );
  });

  it('lets a non-employee account be archived and made active directly', async () => {
    user.isSystemUser = true;
    user.status = UserStatus.ACTIVE;
    await expect(
      service.updateEmployee(ID, { status: UserStatus.ARCHIVED }),
    ).resolves.toBeDefined();
    user.status = UserStatus.ARCHIVED;
    await expect(service.updateEmployee(ID, { status: UserStatus.ACTIVE })).resolves.toBeDefined();
  });

  it('deletes an active employee when nothing is allocated or pending', async () => {
    user.status = UserStatus.ACTIVE;
    await service.delete(ID, 'hr-id');
    expect(userRepository.delete).toHaveBeenCalledWith(ID, 'hr-id');
  });

  it('does not delete while a resignation or full and final is running', async () => {
    user.status = UserStatus.ACTIVE;
    openDraft = true;
    await expect(service.delete(ID, 'hr-id')).rejects.toThrow(
      USERS_ERRORS.USER_HAS_OPEN_EXIT_DELETE,
    );
    expect(userRepository.delete).not.toHaveBeenCalled();
  });

  it('still asks a non-employee account to be archived before it is deleted', async () => {
    user.isSystemUser = true;
    user.status = UserStatus.ACTIVE;
    await expect(service.delete(ID, 'hr-id')).rejects.toThrow(
      USERS_ERRORS.USER_NOT_ARCHIVED_TO_DELETE,
    );
  });

  it('refuses an employee who is already active', async () => {
    user.status = UserStatus.ACTIVE;
    await expect(service.rejoin(ID, { dateOfJoining: '2027-01-05' }, 'hr-id')).rejects.toThrow(
      USERS_ERRORS.USER_ALREADY_ACTIVE,
    );
  });
});
