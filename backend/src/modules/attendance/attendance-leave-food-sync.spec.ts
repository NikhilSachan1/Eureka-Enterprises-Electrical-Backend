import { AttendanceService } from './attendance.service';
import { ApprovalStatus, AttendanceStatus } from './constants/attendance.constants';

jest.mock('env-configs', () => ({ Environments: {} }), { virtual: true });
jest.mock('../../utils/base-entity/base-entity', () => ({ BaseEntity: class {} }));

/**
 * A leave decision rewrites the attendance row outside the approval flow, so
 * syncFoodAllowanceForLeaveDecision must credit or reverse the food allowance itself.
 */
describe('AttendanceService.syncFoodAllowanceForLeaveDecision', () => {
  const day = new Date(2026, 9, 24);

  const build = (row: Partial<Record<string, unknown>> | null, credited: boolean) => {
    const service = Object.create(AttendanceService.prototype) as any;
    service.findOne = jest.fn().mockResolvedValue(row);
    service.hasCreditedFoodAllowance = jest.fn().mockResolvedValue(credited);
    service.creditFoodExpenseForAttendance = jest.fn().mockResolvedValue(undefined);
    service.reverseFoodExpenseByLedger = jest.fn().mockResolvedValue(0);
    service.recordFoodCreditFailure = jest.fn().mockResolvedValue(undefined);
    service.logger = { error: jest.fn() };
    return service;
  };

  const run = (service: any) =>
    service.syncFoodAllowanceForLeaveDecision({
      userId: 'u1',
      attendanceDate: day,
      actionBy: 'admin',
    });

  it('credits the day when a leave is rejected as present', async () => {
    const snapshot = { assignedEngineer: { id: 'e1' } };
    const service = build(
      {
        attendanceDate: day,
        status: AttendanceStatus.PRESENT,
        approvalStatus: ApprovalStatus.APPROVED,
        assignmentSnapshot: snapshot,
      },
      false,
    );
    await run(service);
    expect(service.creditFoodExpenseForAttendance).toHaveBeenCalledWith(
      'u1',
      day,
      'admin',
      snapshot,
    );
    expect(service.reverseFoodExpenseByLedger).not.toHaveBeenCalled();
  });

  it('does not credit twice when the present day already has its allowance', async () => {
    const service = build(
      {
        attendanceDate: day,
        status: AttendanceStatus.PRESENT,
        approvalStatus: ApprovalStatus.APPROVED,
      },
      true,
    );
    await run(service);
    expect(service.creditFoodExpenseForAttendance).not.toHaveBeenCalled();
    expect(service.reverseFoodExpenseByLedger).not.toHaveBeenCalled();
  });

  it('reverses the allowance when a leave is approved over a credited present day', async () => {
    const service = build(
      {
        attendanceDate: day,
        status: AttendanceStatus.LEAVE,
        approvalStatus: ApprovalStatus.APPROVED,
      },
      true,
    );
    await run(service);
    expect(service.reverseFoodExpenseByLedger).toHaveBeenCalledWith('u1', day, 'admin');
    expect(service.creditFoodExpenseForAttendance).not.toHaveBeenCalled();
  });

  it('leaves a non-working day with no allowance alone', async () => {
    const service = build(
      {
        attendanceDate: day,
        status: AttendanceStatus.ABSENT,
        approvalStatus: ApprovalStatus.APPROVED,
      },
      false,
    );
    await run(service);
    expect(service.creditFoodExpenseForAttendance).not.toHaveBeenCalled();
    expect(service.reverseFoodExpenseByLedger).not.toHaveBeenCalled();
  });

  it('records a failure instead of throwing', async () => {
    const service = build(
      {
        attendanceDate: day,
        status: AttendanceStatus.PRESENT,
        approvalStatus: ApprovalStatus.APPROVED,
      },
      false,
    );
    service.creditFoodExpenseForAttendance.mockRejectedValue(new Error('boom'));
    await expect(run(service)).resolves.toBeUndefined();
    expect(service.recordFoodCreditFailure).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'LEAVE_DECISION', userId: 'u1' }),
    );
  });
});
