import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { allocatedSiteForDayQuery } from './queries/attendance-site.queries';
import { buildConfigVersionOnDateQuery } from '../config-settings/queries/config-version.queries';
import { assertPayrollMonthsOpen } from '../payroll/payroll-lock';
import { heldVehicleForDayQuery } from './queries/attendance-vehicle.queries';
import {
  DataSource,
  EntityManager,
  FindOptionsWhere,
  FindOneOptions,
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
} from 'typeorm';
import { AttendanceRepository } from './attendance.repository';
import { LeaveDecisionFoodSync } from './attendance.types';
import {
  AttendanceActionDto,
  RegularizeAttendanceDto,
  ForceAttendanceDto,
  AttendanceQueryDto,
  AttendanceListResponseDto,
  AttendanceRecordDto,
  AttendanceStatsDto,
  AttendanceBulkApprovalDto,
  AttendanceApprovalDto,
} from './dto';
import {
  ATTENDANCE_ERRORS,
  ATTENDANCE_RESPONSES,
  ATTENDANCE_EMAIL_CONSTANTS,
  AttendanceStatus,
  AttendanceType,
  ApprovalStatus,
  AttendanceAction,
  DEFAULT_APPROVAL_COMMENT,
  ShiftStatus,
  AttendanceEntityFields,
  FOOD_EXPENSE_CONSTANTS,
  LEAVE_REGULARIZATION_CONSTANTS,
} from './constants/attendance.constants';
import { ConfigurationService } from '../configurations/configuration.service';
import {
  CONFIGURATION_KEYS,
  CONFIGURATION_MODULES,
} from '../../utils/master-constants/master-constants';
import { ConfigSettingService } from '../config-settings/config-setting.service';
import { AttendanceEntity } from './entities/attendance.entity';
import { UtilityService } from '../../utils/utility/utility.service';
import { buildAttendanceListQuery, buildAttendanceStatsQuery } from './queries/attendance-queries';
import { AttendanceHistoryDto } from './dto/attendance-history.dto';
import { DataSuccessOperationType, SortOrder } from 'src/utils/utility/constants/utility.constants';
import { DateTimeService } from 'src/utils/datetime';
import { EmailService } from '../common/email/email.service';
import { WhatsAppService } from '../common/whatsapp/whatsapp.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationEvents } from '../notifications/notification.events';
import { UserService } from '../users/user.service';
import { SalaryStructureService } from '../salary-structures/salary-structure.service';
import { ExpenseTrackerService } from '../expense-tracker/expense-tracker.service';
import { LeaveApplicationsService } from '../leave-applications/leave-applications.service';
import { LeaveBalancesService } from '../leave-balances/leave-balances.service';
import { LeaveLedgerService } from '../leave-balances/leave-ledger.service';
import { LEAVE_REVERSAL_CAUSES } from '../leave-balances/constants/leave-ledger.constants';
import {
  LeaveApplicationType,
  ApprovalStatus as LeaveApprovalStatus,
  LeaveType,
} from '../leave-applications/constants/leave-application.constants';
import { Environments } from 'env-configs';
import {
  EMAIL_SUBJECT,
  EMAIL_TEMPLATE,
  EMAIL_REDIRECT_ROUTES,
} from '../common/email/constants/email.constants';
import { Roles } from '../roles/constants/role.constants';
import { TransactionType } from '../expense-tracker/constants/expense-tracker.constants';
import { AuditLogService } from '../audit-logs/audit-log.service';
import { EntityAuditAction } from '../audit-logs/entities/entity-audit-log.entity';
import {
  DriverAssignmentService,
  DriverAssignmentContext,
} from '../driver-assignments/driver-assignment.service';
import { SYSTEM_USER_ID } from '../users/constants/user.constants';

type AssignmentEngineer = NonNullable<
  NonNullable<AttendanceEntity['assignmentSnapshot']>['assignedEngineer']
>;

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    private readonly attendanceRepository: AttendanceRepository,
    private readonly configurationService: ConfigurationService,
    private readonly configSettingService: ConfigSettingService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly utilityService: UtilityService,
    private readonly dateTimeService: DateTimeService,
    private readonly emailService: EmailService,
    private readonly whatsAppService: WhatsAppService,
    private readonly userService: UserService,
    @Inject(forwardRef(() => SalaryStructureService))
    private readonly salaryStructureService: SalaryStructureService,
    @Inject(forwardRef(() => ExpenseTrackerService))
    private readonly expenseTrackerService: ExpenseTrackerService,
    @Inject(forwardRef(() => LeaveApplicationsService))
    private readonly leaveApplicationsService: LeaveApplicationsService,
    @Inject(forwardRef(() => LeaveBalancesService))
    private readonly leaveBalancesService: LeaveBalancesService,
    @Inject(forwardRef(() => LeaveLedgerService))
    private readonly leaveLedgerService: LeaveLedgerService,
    private readonly auditLogService: AuditLogService,
    private readonly driverAssignmentService: DriverAssignmentService,
    private readonly notificationService: NotificationService,
  ) {}

  /**
   * Persist a silently-swallowed food-credit failure to entity_audit_logs so it is
   * checkable in the DB (the credit failure never rolls back attendance). Best-effort:
   * this must never throw — a logging failure cannot break attendance.
   */
  private async recordFoodCreditFailure(params: {
    entityId: string;
    userId: string;
    attendanceDate: Date | string;
    source:
      | 'APPROVAL'
      | 'FORCE_STATUS_CHANGE'
      | 'REGULARIZATION'
      | 'PAIRING_CHANGE'
      | 'LEAVE_DECISION';
    changedBy?: string;
    error: unknown;
  }): Promise<void> {
    try {
      const err = params.error as { message?: string; stack?: string };
      await this.auditLogService.createEntityLog({
        entityName: 'AttendanceFoodAllowance',
        entityId: params.entityId,
        action: EntityAuditAction.SIDE_EFFECT_FAILURE,
        newValues: {
          failure: 'FOOD_CREDIT',
          source: params.source,
          userId: params.userId,
          attendanceDate:
            params.attendanceDate instanceof Date
              ? params.attendanceDate.toISOString()
              : String(params.attendanceDate),
          errorMessage: err?.message ?? String(params.error),
          errorStack: err?.stack ?? null,
        },
        changedBy: params.changedBy,
      });
    } catch (e) {
      this.logger.error(
        `Failed to persist food-credit failure audit entry: ${(e as Error)?.message}`,
      );
    }
  }

  async create(attendance: Partial<AttendanceEntity>, entityManager?: EntityManager) {
    try {
      return await this.attendanceRepository.create(attendance, entityManager);
    } catch (error) {
      throw error;
    }
  }

  async handleAttendanceAction(userId: string, attendanceActionDto: AttendanceActionDto) {
    const { action, entrySourceType, attendanceType, notes, timezone } = attendanceActionDto;
    const todayDate = this.dateTimeService.getStartOfToday(timezone);
    const assignmentSnapshot = await this.sanitizeAssignmentSnapshot(
      userId,
      attendanceActionDto.assignmentSnapshot,
      todayDate,
    );
    const currentTimeUTC = new Date();
    const { configSettingId, shiftConfigs } = await this.getShiftConfigs();
    let affectedDrivers: string[] = [];

    const result = await this.dataSource.transaction(async (entityManager) => {
      const existingAttendance = await this.attendanceRepository.findOne(
        {
          where: {
            userId,
            attendanceDate: todayDate,
            isActive: true,
          },
        },
        entityManager,
      );

      // The engineer states which drivers are with him as part of his own check-in, which is what
      // guarantees he was present when he claimed them — the claim IS the check-in.
      if (action === AttendanceAction.CHECK_IN) {
        affectedDrivers = await this.syncDriverClaims(
          userId,
          todayDate,
          attendanceActionDto.assignmentSnapshot?.assignedDrivers,
          entityManager,
        );
      }

      switch (action) {
        case AttendanceAction.CHECK_IN:
          return await this.handleCheckIn(
            userId,
            existingAttendance,
            todayDate,
            currentTimeUTC,
            entrySourceType,
            attendanceType,
            notes,
            configSettingId,
            shiftConfigs,
            entityManager,
            assignmentSnapshot,
          );
        case AttendanceAction.CHECK_OUT:
          return await this.handleCheckOut(
            userId,
            existingAttendance,
            currentTimeUTC,
            shiftConfigs,
            notes,
            entityManager,
          );
        default:
          throw new BadRequestException(ATTENDANCE_ERRORS.INVALID_ACTION);
      }
    });

    // After the transaction, so the engineer's own row already counts as worked — the pairing does
    // not resolve until it does.
    await this.reRouteDrivers(affectedDrivers, todayDate, userId);

    // No notification for marking your own attendance (notification requirements v7).

    return result;
  }

  private async handleCheckIn(
    userId: string,
    existingAttendance: AttendanceEntity,
    todayDate: Date,
    currentTime: Date,
    entrySourceType: string,
    attendanceType: AttendanceType,
    notes: string,
    configSettingId: string,
    shiftConfigs: any,
    entityManager: any,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ) {
    await this.validateShiftTiming(shiftConfigs, currentTime);

    if (existingAttendance) {
      // Block check-in on leave days
      if (
        existingAttendance.status === AttendanceStatus.LEAVE ||
        existingAttendance.status === AttendanceStatus.LEAVE_WITHOUT_PAY
      ) {
        throw new BadRequestException(ATTENDANCE_ERRORS.CHECK_IN_NOT_ALLOWED_ON_LEAVE);
      }

      const hasCheckedIn =
        existingAttendance.checkInTime && existingAttendance.status === AttendanceStatus.CHECKED_IN;

      if (!shiftConfigs.multiplePunchesInOneDay && hasCheckedIn) {
        throw new BadRequestException(ATTENDANCE_ERRORS.ALREADY_CHECKED_IN);
      }

      if (shiftConfigs.multiplePunchesInOneDay && hasCheckedIn) {
        throw new BadRequestException(ATTENDANCE_ERRORS.MUST_CHECK_OUT_FIRST);
      }

      if (existingAttendance.approvalStatus === ApprovalStatus.REJECTED) {
        throw new BadRequestException(ATTENDANCE_ERRORS.ATTENDANCE_REJECTED);
      }

      // UPDATE existing record if status is NOT_CHECKED_IN_YET, ABSENT, or HOLIDAY
      if (
        existingAttendance.status === AttendanceStatus.NOT_CHECKED_IN_YET ||
        existingAttendance.status === AttendanceStatus.ABSENT ||
        existingAttendance.status === AttendanceStatus.HOLIDAY
      ) {
        await this.attendanceRepository.update(
          { id: existingAttendance.id },
          {
            checkInTime: currentTime,
            status: AttendanceStatus.CHECKED_IN,
            entrySourceType,
            attendanceType,
            approvalStatus: ApprovalStatus.PENDING,
            notes,
            shiftConfigId: configSettingId,
            updatedBy: userId,
            assignmentSnapshot:
              assignmentSnapshot !== undefined
                ? assignmentSnapshot
                : existingAttendance.assignmentSnapshot,
          },
          entityManager,
        );

        return {
          message: ATTENDANCE_RESPONSES.CHECK_IN_SUCCESS,
          checkInTime: currentTime,
        };
      }

      if (shiftConfigs.multiplePunchesInOneDay) {
        await this.attendanceRepository.update(
          { userId, attendanceDate: todayDate, isActive: true },
          { isActive: false, updatedBy: userId },
          entityManager,
        );
      }
    }

    await this.create(
      {
        userId,
        attendanceDate: todayDate,
        checkInTime: currentTime,
        status: AttendanceStatus.CHECKED_IN,
        entrySourceType,
        attendanceType,
        approvalStatus: ApprovalStatus.PENDING,
        notes,
        shiftConfigId: configSettingId,
        isActive: true,
        createdBy: userId,
        assignmentSnapshot: assignmentSnapshot || undefined,
      },
      entityManager,
    );

    return {
      message: ATTENDANCE_RESPONSES.CHECK_IN_SUCCESS,
      checkInTime: currentTime,
    };
  }

  private async handleCheckOut(
    userId: string,
    existingAttendance: AttendanceEntity,
    currentTime: Date,
    shiftConfigs: any,
    notes: string,
    entityManager: any,
  ) {
    await this.validateShiftTiming(shiftConfigs, currentTime);

    if (!shiftConfigs.manualCheckOut) {
      throw new BadRequestException(ATTENDANCE_ERRORS.MANUAL_CHECK_OUT_NOT_ALLOWED);
    }

    if (
      !existingAttendance?.checkInTime ||
      existingAttendance.status !== AttendanceStatus.CHECKED_IN ||
      existingAttendance.checkOutTime ||
      existingAttendance.approvalStatus === ApprovalStatus.REJECTED
    ) {
      const errorMsg = !existingAttendance?.checkInTime
        ? ATTENDANCE_ERRORS.NOT_CHECKED_IN
        : existingAttendance.checkOutTime
        ? ATTENDANCE_ERRORS.ALREADY_CHECKED_OUT
        : ATTENDANCE_ERRORS.ATTENDANCE_REJECTED;

      throw new BadRequestException(errorMsg);
    }

    const needsApprovalOnCheckout =
      existingAttendance.approvalStatus === ApprovalStatus.PENDING ||
      existingAttendance.approvalStatus === ApprovalStatus.NOT_APPLICABLE;

    await this.attendanceRepository.update(
      { id: existingAttendance.id },
      {
        checkOutTime: currentTime,
        status: needsApprovalOnCheckout
          ? AttendanceStatus.APPROVAL_PENDING
          : existingAttendance.status,
        approvalStatus: needsApprovalOnCheckout
          ? ApprovalStatus.PENDING
          : existingAttendance.approvalStatus,
        notes: notes
          ? `${existingAttendance.notes || ''} / ${notes}`.trim()
          : existingAttendance.notes,
        updatedBy: userId,
      },
      entityManager,
    );

    const workDurationSeconds =
      (currentTime.getTime() - new Date(existingAttendance.checkInTime).getTime()) / 1000;

    return {
      message: ATTENDANCE_RESPONSES.CHECK_OUT_SUCCESS,
      checkOutTime: currentTime,
      workDuration: workDurationSeconds,
    };
  }

  private async getShiftConfigs() {
    const {
      configSettings: [{ id: configSettingId, value: shiftConfigs }],
    } = await this.configurationService.findOneOrFail({
      where: {
        module: CONFIGURATION_MODULES.ATTENDANCE,
        key: CONFIGURATION_KEYS.SHIFT_CONFIGS,
      },
      relations: { configSettings: true },
      select: { configSettings: { id: true, value: true } },
    });
    return { configSettingId, shiftConfigs };
  }

  /** Configured shift end for a given attendance date, as UTC. */
  private async getShiftEndTimeForDate(attendanceDate: Date): Promise<Date> {
    const { shiftConfigs } = await this.getShiftConfigs();
    return this.utilityService.convertLocalTimeToUTCOnDate(
      attendanceDate,
      shiftConfigs.endTime,
      shiftConfigs.timezone,
    );
  }

  /** Same calendar config as leave applications (`leaveConfigId` on leave_applications). */
  private async getLeaveCalendarLeaveConfigId(): Promise<string> {
    const leaveCalendarSetting = await this.configurationService.findOneOrFail({
      where: { module: CONFIGURATION_MODULES.LEAVE, key: CONFIGURATION_KEYS.CALENDAR_SETTINGS },
    });
    const configSetting = await this.configSettingService.findOneOrFail({
      where: { configId: leaveCalendarSetting.id, isActive: true },
    });
    return configSetting.id;
  }

  private getHourMinuteInTimezone(date: Date, timezone: string): number {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    // Some V8 versions return "24" for midnight with hour12:false — normalise to 0
    const hours = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10) % 24;
    const minutes = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
    return hours * 100 + minutes;
  }

  private async validateShiftTiming(shiftTimings: any, currentTime: Date) {
    const shiftTimezone = shiftTimings.timezone || 'UTC';
    const currentHourMinute = this.getHourMinuteInTimezone(currentTime, shiftTimezone);
    const [startHour, startMinute] = shiftTimings.startTime.split(':').map(Number);
    const [endHour, endMinute] = shiftTimings.endTime.split(':').map(Number);
    const shiftStart = startHour * 100 + startMinute;
    const shiftEnd = endHour * 100 + endMinute;

    if (currentHourMinute < shiftStart || currentHourMinute >= shiftEnd) {
      throw new BadRequestException(
        ATTENDANCE_ERRORS.INVALID_SHIFT_TIMING.replace('{start}', shiftTimings.startTime).replace(
          '{end}',
          shiftTimings.endTime,
        ),
      );
    }
  }

  async regularizeAttendance(
    attendanceId: string,
    regularizeAttendanceDto: RegularizeAttendanceDto & { timezone: string; actorId?: string },
  ) {
    //TODO: Remove redunant code and make it more readable
    const {
      checkInTime,
      checkOutTime,
      notes,
      status,
      userId,
      timezone,
      entrySourceType,
      attendanceType,
      leaveCategory,
    } = regularizeAttendanceDto;
    // Who did the regularizing — the admin/HR calling the API, not the employee whose day it is.
    // Falls back to the employee only for a caller that does not pass one.
    const actorId = regularizeAttendanceDto.actorId ?? userId;
    const existingAttendance = await this.findOneOrFail({
      where: {
        userId,
        id: attendanceId,
        isActive: true,
      },
    });
    // Re-submitting the same status is normally a no-op and rejected — unless the caller is
    // correcting the assignment snapshot (wrong site/vehicle/engineer), which is a real edit
    // that does not change the status.
    await assertPayrollMonthsOpen(this.dataSource, userId, [existingAttendance.attendanceDate]);
    const isSnapshotCorrection = regularizeAttendanceDto.assignmentSnapshot !== undefined;
    if (existingAttendance.status === status && !isSnapshotCorrection) {
      throw new BadRequestException(
        ATTENDANCE_ERRORS.ALREADY_REGULARIZED.replace('{status}', status),
      );
    }

    // The engineer inside the snapshot decides who receives the day's food allowance, so a
    // client-supplied snapshot goes through the same driver-only guard as check-in and force.
    const previousSnapshot = existingAttendance.assignmentSnapshot;
    // Sanitised even when the client sent no snapshot. A driver has nothing of his own to submit,
    // so the old `isSnapshotCorrection ? sanitize : keep-as-is` meant regularizing a driver never
    // re-derived his engineer — his snapshot stayed exactly as empty as the cron left it. Passing
    // the previous snapshot through is idempotent: sanitize strips assignedEngineer/assignedDrivers
    // and re-derives them from the pairing, so a non-driver simply keeps what he had.
    const resolvedSnapshot = await this.sanitizeAssignmentSnapshot(
      userId,
      isSnapshotCorrection ? regularizeAttendanceDto.assignmentSnapshot : previousSnapshot,
      existingAttendance.attendanceDate,
    );

    // Every row written below carries the target status, so the working/non-working decision can
    // be made once here rather than at each of the branches.
    const snapshotToApply = this.snapshotForStatus(status as AttendanceStatus, resolvedSnapshot);
    let affectedDrivers: string[] = [];
    const { shiftConfigs } = await this.getShiftConfigs();
    await this.isRegularizationAllowed({
      attendanceDate: existingAttendance.attendanceDate,
      timezone,
    });

    if (checkInTime && checkOutTime) {
      const checkInTimeUTC = this.utilityService.convertLocalTimeToUTC(checkInTime, timezone);
      const checkOutTimeUTC = this.utilityService.convertLocalTimeToUTC(checkOutTime, timezone);

      await this.validateTimeWithinShift(shiftConfigs, checkInTimeUTC, 'Check-in');
      await this.validateTimeWithinShift(shiftConfigs, checkOutTimeUTC, 'Check-out');

      if (checkOutTimeUTC <= checkInTimeUTC) {
        throw new BadRequestException(ATTENDANCE_ERRORS.INVALID_CHECK_OUT_TIME);
      }
    }

    const result = await this.dataSource.transaction(async (entityManager) => {
      // Regularize is the correction path for pairings too: an engineer who forgot a driver, named
      // the wrong one, or needs to drop one submits the corrected list here and syncClaims works
      // out which to claim and which to release.
      const changed = await this.syncDriverClaims(
        userId,
        existingAttendance.attendanceDate,
        regularizeAttendanceDto.assignmentSnapshot?.assignedDrivers,
        entityManager,
      );

      // Regularizing his own day to absent, leave or holiday means he had nobody with him, so the
      // pairings are given up outright — leaving them would block whoever the driver really was
      // with from claiming him.
      const isNonWorkingDay = AttendanceService.NON_WORKING_STATUSES.includes(
        status as AttendanceStatus,
      );
      // The other direction: if THIS person is somebody's driver that day, a non-working status
      // contradicts the engineer's record, so it is refused rather than silently unlinked.
      if (isNonWorkingDay) {
        await this.handleOwnPairingForNonWorkingDay(
          userId,
          existingAttendance.attendanceDate,
          status,
          userId,
          'throw',
          entityManager,
        );
      }

      const freed = isNonWorkingDay
        ? await this.releaseHeldPairings(
            userId,
            existingAttendance.attendanceDate,
            userId,
            entityManager,
          )
        : await this.driversHeldBy(userId, existingAttendance.attendanceDate);

      affectedDrivers = [...new Set([...changed, ...freed])];

      // Times are only required for present; absent / leave / holiday may come without them, and
      // converting an undefined time threw (500) before any of those branches could run.
      const checkInTimeUTC = checkInTime
        ? this.utilityService.convertLocalTimeToUTC(checkInTime, timezone || shiftConfigs.timezone)
        : null;
      const checkOutTimeUTC = checkOutTime
        ? this.utilityService.convertLocalTimeToUTC(checkOutTime, timezone || shiftConfigs.timezone)
        : null;
      switch (status) {
        case AttendanceStatus.PRESENT:
          if (existingAttendance.status === AttendanceStatus.ABSENT) {
            //crediting food expense here
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
              entityManager,
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              checkInTime: checkInTimeUTC,
              checkOutTime: checkOutTimeUTC,
              status: AttendanceStatus.PRESENT,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          if (existingAttendance.status === AttendanceStatus.APPROVAL_PENDING) {
            //crediting food expense here
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
              entityManager,
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              checkInTime: checkInTimeUTC,
              checkOutTime: checkOutTimeUTC,
              status: AttendanceStatus.PRESENT,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          if (existingAttendance.status === AttendanceStatus.LEAVE) {
            // Revert leave, credit back leave balance, and mark present
            await this.revertLeaveAndMarkPresent(
              userId,
              existingAttendance.attendanceDate,
              attendanceId,
              checkInTimeUTC,
              checkOutTimeUTC,
              notes,
              attendanceType,
              entrySourceType,
              existingAttendance.shiftConfigId,
              entityManager,
              actorId,
            );
          }
          if (existingAttendance.status === AttendanceStatus.HOLIDAY) {
            //Credited food expense and bonus leave will be credited with payroll generation
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              checkInTime: checkInTimeUTC,
              checkOutTime: checkOutTimeUTC,
              status: AttendanceStatus.PRESENT,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          if (existingAttendance.status === AttendanceStatus.CHECKED_IN) {
            //crediting food expense is done here
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              checkInTime: checkInTimeUTC,
              status: AttendanceStatus.PRESENT,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              regularizedBy: actorId,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          break;
        case AttendanceStatus.ABSENT:
          if (existingAttendance.status === AttendanceStatus.PRESENT) {
            //reverted food expense here
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              status: AttendanceStatus.ABSENT,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          if (existingAttendance.status === AttendanceStatus.APPROVAL_PENDING) {
            //nothing to be done here.
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              status: AttendanceStatus.ABSENT,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          if (existingAttendance.status === AttendanceStatus.LEAVE) {
            // Credit back leave and mark as absent
            await this.revertLeaveAndMarkAbsent(
              userId,
              existingAttendance.attendanceDate,
              attendanceId,
              notes,
              attendanceType,
              entrySourceType,
              existingAttendance.shiftConfigId,
              entityManager,
              actorId,
            );
          }
          if (existingAttendance.status === AttendanceStatus.HOLIDAY) {
            //Holiday to absent is not allowed for regularization
            throw new BadRequestException(
              ATTENDANCE_ERRORS.HOLIDAY_NOT_ALLOWED_AS_ABSENT_REGULARIZE,
            );
          }
          if (existingAttendance.status === AttendanceStatus.CHECKED_IN) {
            //Nothing to be done here for checked in to absent regularization
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              status: AttendanceStatus.ABSENT,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          break;
        case AttendanceStatus.LEAVE:
          if (
            [
              AttendanceStatus.PRESENT,
              AttendanceStatus.ABSENT,
              AttendanceStatus.APPROVAL_PENDING,
              AttendanceStatus.CHECKED_IN,
            ].includes(existingAttendance.status as AttendanceStatus)
          ) {
            // Force leave - debit leave balance and mark as leave
            await this.forceLeaveAndDebitBalance(
              userId,
              new Date(existingAttendance.attendanceDate),
              attendanceId,
              existingAttendance.status as AttendanceStatus,
              leaveCategory,
              notes,
              attendanceType,
              entrySourceType,
              existingAttendance.shiftConfigId,
              entityManager,
              actorId,
            );
          }
          if (existingAttendance.status === AttendanceStatus.HOLIDAY) {
            // Holiday to leave is not allowed for regularization
            throw new BadRequestException(
              ATTENDANCE_ERRORS.HOLIDAY_NOT_ALLOWED_AS_LEAVE_REGULARIZE,
            );
          }
          break;
        case AttendanceStatus.HOLIDAY: {
          const isHoliday = await this.isDateInHolidayCalendar(existingAttendance.attendanceDate);
          if (!isHoliday) {
            const dateStr = new Date(existingAttendance.attendanceDate).toISOString().split('T')[0];
            throw new BadRequestException(
              ATTENDANCE_ERRORS.HOLIDAY_NOT_IN_CALENDAR.replace('{date}', dateStr),
            );
          }
          if (existingAttendance.status === AttendanceStatus.PRESENT) {
            //Reverted food expense here.

            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              status: AttendanceStatus.HOLIDAY,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          if (existingAttendance.status === AttendanceStatus.ABSENT) {
            //nothing to be done here
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );

            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              status: AttendanceStatus.HOLIDAY,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          if (existingAttendance.status === AttendanceStatus.LEAVE) {
            // Credited back leave and mark as holiday
            await this.revertLeaveAndMarkHoliday(
              userId,
              existingAttendance.attendanceDate,
              attendanceId,
              notes,
              attendanceType,
              entrySourceType,
              existingAttendance.shiftConfigId,
              entityManager,
              actorId,
            );
          }
          if (existingAttendance.status === AttendanceStatus.APPROVAL_PENDING) {
            //nothing to be done here for approval pending to holiday regularization
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );
            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              status: AttendanceStatus.HOLIDAY,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          if (existingAttendance.status === AttendanceStatus.CHECKED_IN) {
            //nothing to be done here for checked in to holiday regularization
            await this.attendanceRepository.update(
              { id: attendanceId },
              {
                isActive: false,
                updatedBy: actorId,
              },
            );
            await this.attendanceRepository.create({
              userId,
              attendanceDate: existingAttendance.attendanceDate,
              status: AttendanceStatus.HOLIDAY,
              notes,
              attendanceType,
              entrySourceType,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalBy: actorId,
              approvalAt: new Date(),
              approvalComment: DEFAULT_APPROVAL_COMMENT[status.toUpperCase()],
              regularizedBy: actorId,
              shiftConfigId: existingAttendance.shiftConfigId,
              assignmentSnapshot: snapshotToApply,
              isActive: true,
              createdBy: actorId,
              updatedBy: actorId,
            });
          }
          break;
        }
        default:
          throw new BadRequestException(ATTENDANCE_ERRORS.INVALID_STATUS);
      }

      // Each branch above keys off a *change* of status, so a snapshot-only correction (status
      // unchanged) matches none of them and would write nothing. Apply it to the live row here.
      if (isSnapshotCorrection && existingAttendance.status === status) {
        await this.attendanceRepository.update(
          { id: existingAttendance.id },
          { assignmentSnapshot: snapshotToApply, notes, updatedBy: actorId },
          entityManager,
        );
      }

      // Handle food expense crediting/reversal for the status change and/or a re-pointed engineer
      await this.handleFoodExpenseForRegularization({
        userId,
        attendanceDate: existingAttendance.attendanceDate,
        previousStatus: existingAttendance.status as AttendanceStatus,
        newStatus: status as AttendanceStatus,
        actionBy: actorId,
        previousSnapshot,
        newSnapshot: snapshotToApply,
      });

      // Send regularization notification to the employee
      await this.sendRegularizationNotification(
        userId,
        actorId,
        existingAttendance.attendanceDate,
        existingAttendance.status,
        status,
        checkInTimeUTC,
        checkOutTimeUTC,
        notes,
      );

      return {
        message: ATTENDANCE_RESPONSES.ATTENDANCE_REGULARIZED,
        attendanceId,
      };
    });

    // Deliberately AFTER the transaction, matching check-in and force attendance.
    //
    // It used to run inside it, on the reasoning that the status change had already been written.
    // But reRouteDriverAllowance reads and writes through `this.attendanceRepository` /
    // `this.dataSource` without the entityManager, so it runs on a different connection and could
    // not see the uncommitted status. Regularizing an engineer from absent to present therefore
    // left him looking absent to the re-route, the pairing did not resolve, and every driver he
    // had just claimed kept an empty snapshot with his allowance stranded.
    await this.reRouteDrivers(affectedDrivers, existingAttendance.attendanceDate, userId);

    return result;
  }

  private async validateTimeWithinShift(shiftConfigs: any, timeToValidate: Date, timeType: string) {
    const shiftTimezone = shiftConfigs.timezone || 'UTC';
    const timeHourMinute = this.getHourMinuteInTimezone(timeToValidate, shiftTimezone);
    const [startHour, startMinute] = shiftConfigs.startTime.split(':').map(Number);
    const [endHour, endMinute] = shiftConfigs.endTime.split(':').map(Number);
    const shiftStart = startHour * 100 + startMinute;
    const shiftEnd = endHour * 100 + endMinute;

    if (timeHourMinute < shiftStart || timeHourMinute > shiftEnd) {
      throw new BadRequestException(
        ATTENDANCE_ERRORS.INVALID_TIME.replace('{start}', shiftConfigs.startTime)
          .replace('{end}', shiftConfigs.endTime)
          .replace('{timeType}', timeType),
      );
    }
  }

  private async isRegularizationAllowed({
    attendanceDate,
    timezone,
  }: {
    attendanceDate: Date | string;
    timezone?: string;
  }) {
    const {
      configSettings: [{ id: configSettingId, value: regularizationConfigs }],
    } = await this.configurationService.findOneOrFail({
      where: {
        module: CONFIGURATION_MODULES.ATTENDANCE,
        key: CONFIGURATION_KEYS.REGULARIZATION_CONFIGS,
      },
      relations: { configSettings: true },
      select: { configSettings: { id: true, value: true } },
    });

    if (!regularizationConfigs.isRegularizationAllowed) {
      throw new BadRequestException(ATTENDANCE_ERRORS.REGULARIZATION_NOT_ALLOWED);
    }

    // Use timezone-aware date comparison
    const attendanceDateStr =
      typeof attendanceDate === 'string'
        ? attendanceDate.split('T')[0]
        : this.dateTimeService.toDateString(new Date(attendanceDate));

    if (this.dateTimeService.isFutureDate(attendanceDateStr, timezone)) {
      throw new BadRequestException(ATTENDANCE_ERRORS.FUTURE_DATE_REGULARIZATION_NOT_ALLOWED);
    }

    if (this.dateTimeService.isPastDate(attendanceDateStr, timezone)) {
      return { configSettingId, regularizationConfigs };
    }

    // Commented for now as we are allowing regularization during shift hours
    // if (attendanceDateOnly.getTime() === todayDate.getTime()) {
    //   const currentTime = new Date();
    //   const currentHourMinute = currentTime.getUTCHours() * 100 + currentTime.getUTCMinutes();
    //   const [endHour, endMinute] = shiftConfigs.endTime.split(':').map(Number);
    //   const shiftEnd = endHour * 100 + endMinute;

    //   if (currentHourMinute <= shiftEnd) {
    //     throw new BadRequestException(ATTENDANCE_ERRORS.REGULARIZATION_NOT_ALLOWED_DURING_SHIFT);
    //   }
    // }

    return { configSettingId, regularizationConfigs };
  }

  async findOne(options: FindOneOptions<AttendanceEntity>): Promise<AttendanceEntity> {
    try {
      return await this.attendanceRepository.findOne(options);
    } catch (error) {
      throw error;
    }
  }

  async findOneOrFail(options: FindOneOptions<AttendanceEntity>): Promise<AttendanceEntity> {
    try {
      const attendance = await this.attendanceRepository.findOne(options);

      if (!attendance) {
        throw new NotFoundException(ATTENDANCE_ERRORS.NOT_FOUND);
      }

      return attendance;
    } catch (error) {
      throw error;
    }
  }

  async update(
    identifierConditions: FindOptionsWhere<AttendanceEntity>,
    updateData: Partial<AttendanceEntity>,
    entityManager?: EntityManager,
  ) {
    try {
      await this.findOneOrFail({ where: identifierConditions });
      await this.attendanceRepository.update(identifierConditions, updateData, entityManager);
      return this.utilityService.getSuccessMessage(
        AttendanceEntityFields.ID,
        DataSuccessOperationType.UPDATE,
      );
    } catch (error) {
      throw error;
    }
  }

  async handleBulkForceAttendance(
    createdBy: string,
    bulkForceAttendanceDto: ForceAttendanceDto & { timezone: string },
  ): Promise<{ message: string }> {
    try {
      // This is the only force-attendance entry point — the route always sends `userIds`, even for
      // one person — so a driver list is dropped only when the batch really is a batch.
      //
      // With several userIds one snapshot is applied to all of them, and a driver list in it cannot
      // be meaningful: the same driver cannot be with several engineers on the same day, and the
      // partial-unique index on driver_day_assignments would reject the second claim and abort the
      // whole batch. With a single userId it is exactly as meaningful as it is on regularize, so it
      // is passed straight through.
      const isBatch = bulkForceAttendanceDto.userIds.length > 1;
      const { assignedDrivers: _ignoredForBulk, ...snapshotWithoutDrivers } =
        bulkForceAttendanceDto.assignmentSnapshot ?? {};
      if (isBatch && _ignoredForBulk !== undefined) {
        this.logger.warn(
          `[driver-pairing] assignedDrivers ignored on bulk force attendance for ${bulkForceAttendanceDto.userIds.length} users — claim drivers by forcing one user at a time, or via regularize`,
        );
      }

      for (const userId of bulkForceAttendanceDto.userIds) {
        await this.handleSingleForceAttendance(createdBy, {
          ...bulkForceAttendanceDto,
          assignmentSnapshot:
            isBatch && bulkForceAttendanceDto.assignmentSnapshot
              ? (snapshotWithoutDrivers as ForceAttendanceDto['assignmentSnapshot'])
              : bulkForceAttendanceDto.assignmentSnapshot,
          userId,
        });
      }
      return {
        message: ATTENDANCE_RESPONSES.FORCE_ATTENDANCE_SUCCESS,
      };
    } catch (error) {
      throw error;
    }
  }

  async handleSingleForceAttendance(
    createdBy: string,
    forceAttendanceDto: ForceAttendanceDto & { userId: string; timezone: string },
  ) {
    try {
      const {
        userId,
        attendanceDate,
        checkInTime,
        checkOutTime,
        reason,
        notes,
        timezone,
        entrySourceType,
        attendanceType,
        status,
        leaveCategory,
      } = forceAttendanceDto;

      // Sanitised per user, not per request: a bulk force-attendance sends one
      // snapshot for every userId in the batch, so the engineer must be judged
      // against this user's role rather than the batch as a whole.
      const assignmentSnapshot = await this.sanitizeAssignmentSnapshot(
        userId,
        forceAttendanceDto.assignmentSnapshot,
        attendanceDate,
      );

      // Use timezone-aware date comparison
      const attendanceDateStr =
        typeof attendanceDate === 'string'
          ? attendanceDate.split('T')[0]
          : this.dateTimeService.toDateString(new Date(attendanceDate));
      await assertPayrollMonthsOpen(this.dataSource, userId, [attendanceDateStr]);

      // Use real UTC time for shift validation (shift configs are stored in UTC)
      const currentTimeUTC = new Date();
      const targetDateOnly = this.dateTimeService.toDate(attendanceDateStr);

      // Validate date is not in future (using user's timezone)
      if (this.dateTimeService.isFutureDate(attendanceDateStr, timezone)) {
        throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_FUTURE_DATE_NOT_ALLOWED);
      }

      // Validate date is not before the employee's joining date
      const targetUser = await this.userService.findOne({ id: userId });
      if (targetUser?.dateOfJoining) {
        const joiningDateStr = this.dateTimeService.toDateString(
          new Date(targetUser.dateOfJoining),
        );
        if (attendanceDateStr < joiningDateStr) {
          throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_BEFORE_JOINING_DATE);
        }
      }

      const { configSettingId, shiftConfigs } = await this.getShiftConfigs();
      const isPreviousDay = this.dateTimeService.isPastDate(attendanceDateStr, timezone);
      const isSameDay = this.dateTimeService.isToday(attendanceDateStr, timezone);

      let affectedDrivers: string[] = [];

      const forceResult = await this.dataSource.transaction(async (entityManager) => {
        // Force attendance is a correction path like regularize, so it has to maintain pairings
        // too. Without this an admin forcing an engineer's day with `assignedDrivers` created no
        // pairing at all, leaving every one of those drivers with an empty snapshot and their
        // allowance stranded with them.
        //
        // `assignedDrivers` is read off the DTO, not off `assignmentSnapshot` above:
        // sanitizeAssignmentSnapshot strips the key, because it is an instruction rather than
        // stored data.
        const changed = await this.syncDriverClaims(
          userId,
          targetDateOnly,
          forceAttendanceDto.assignmentSnapshot?.assignedDrivers,
          entityManager,
        );

        // Forcing someone to absent / leave / holiday means nobody was with them, so their
        // pairings are given up — otherwise the driver stays blocked from being claimed by
        // whoever he really was with.
        const isNonWorkingDay = AttendanceService.NON_WORKING_STATUSES.includes(
          status as AttendanceStatus,
        );
        // Same refusal as regularize: forcing someone to a non-working day while an engineer has
        // them claimed as a driver is a contradiction the admin has to resolve explicitly.
        if (isNonWorkingDay) {
          await this.handleOwnPairingForNonWorkingDay(
            userId,
            targetDateOnly,
            status,
            createdBy,
            'throw',
            entityManager,
          );
        }

        const freed = isNonWorkingDay
          ? await this.releaseHeldPairings(userId, targetDateOnly, createdBy, entityManager)
          : await this.driversHeldBy(userId, targetDateOnly);

        affectedDrivers = [...new Set([...changed, ...freed])];

        const existingAttendance = await this.attendanceRepository.findOne(
          {
            where: {
              userId,
              attendanceDate: targetDateOnly,
              isActive: true,
            },
          },
          entityManager,
        );

        if (existingAttendance) {
          throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_ALREADY_EXISTS);
        }

        // If force attendance is PRESENT, cancel any existing approved leave for that date
        if (status === AttendanceStatus.PRESENT) {
          await this.cancelLeaveForForceAttendance(
            userId,
            targetDateOnly,
            createdBy,
            entityManager,
          );
        }

        // LEAVE: debit paid balance + leave application; LEAVE_WITHOUT_PAY: leave application only (no balance debit)
        if (status === AttendanceStatus.LEAVE || status === AttendanceStatus.LEAVE_WITHOUT_PAY) {
          return await this.handleForceLeaveOnAttendance(
            userId,
            createdBy,
            targetDateOnly,
            leaveCategory,
            status,
            reason,
            notes,
            entrySourceType,
            attendanceType,
            configSettingId,
            entityManager,
          );
        }

        if (isSameDay) {
          return await this.handleSameDayForceAttendance(
            userId,
            createdBy,
            targetDateOnly,
            currentTimeUTC,
            checkInTime,
            checkOutTime,
            reason,
            status,
            notes,
            shiftConfigs,
            configSettingId,
            entrySourceType,
            attendanceType,
            timezone,
            entityManager,
            assignmentSnapshot,
          );
        } else if (isPreviousDay) {
          return await this.handlePreviousDayForceAttendance(
            userId,
            createdBy,
            targetDateOnly,
            checkInTime,
            checkOutTime,
            reason,
            status,
            notes,
            configSettingId,
            entrySourceType,
            attendanceType,
            timezone,
            entityManager,
            assignmentSnapshot,
          );
        }
      });

      // Outside the transaction, like the check-in and regularize paths: the pairing only resolves
      // once this person's own day is committed and counts as worked.
      await this.reRouteDrivers(affectedDrivers, targetDateOnly, createdBy);

      // Fire-and-forget notification for non-LEAVE force attendance (LEAVE has its own notification)
      if (status !== AttendanceStatus.LEAVE && status !== AttendanceStatus.LEAVE_WITHOUT_PAY) {
        this.sendForceAttendanceNotification(userId, createdBy, targetDateOnly, status);
      }

      return forceResult;
    } catch (error) {
      throw error;
    }
  }

  private async handleSameDayForceAttendance(
    userId: string,
    createdBy: string,
    targetDate: Date,
    currentTime: Date,
    checkInTime: string,
    checkOutTime: string,
    reason: string,
    status: AttendanceStatus,
    notes: string,
    shiftConfigs: any,
    configSettingId: string,
    entrySourceType: string,
    attendanceType: AttendanceType,
    timezone: string,
    entityManager: any,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ) {
    const shiftStatus = await this.getShiftStatus(shiftConfigs, currentTime);

    switch (shiftStatus) {
      case ShiftStatus.BEFORE_SHIFT:
        throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_BEFORE_SHIFT_NOT_ALLOWED);

      case ShiftStatus.DURING_SHIFT:
        return await this.handleDuringShiftForceAttendance(
          userId,
          createdBy,
          targetDate,
          currentTime,
          checkInTime,
          reason,
          status,
          notes,
          shiftConfigs,
          configSettingId,
          entrySourceType,
          attendanceType,
          timezone,
          entityManager,
          assignmentSnapshot,
        );

      case ShiftStatus.AFTER_SHIFT:
        return await this.handleAfterShiftForceAttendance(
          userId,
          createdBy,
          targetDate,
          currentTime,
          checkInTime,
          checkOutTime,
          reason,
          status,
          notes,
          shiftConfigs,
          configSettingId,
          entrySourceType,
          attendanceType,
          timezone,
          entityManager,
          assignmentSnapshot,
        );

      default:
        throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_INVALID_STATUS);
    }
  }

  private async getShiftStatus(shiftConfigs: any, currentTime: Date): Promise<ShiftStatus> {
    const shiftTimezone = shiftConfigs.timezone || 'UTC';
    const currentHourMinute = this.getHourMinuteInTimezone(currentTime, shiftTimezone);
    const [startHour, startMinute] = shiftConfigs.startTime.split(':').map(Number);
    const [endHour, endMinute] = shiftConfigs.endTime.split(':').map(Number);
    const shiftStart = startHour * 100 + startMinute;
    const shiftEnd = endHour * 100 + endMinute;

    if (currentHourMinute < shiftStart) {
      return ShiftStatus.BEFORE_SHIFT;
    } else if (currentHourMinute >= shiftStart && currentHourMinute <= shiftEnd) {
      return ShiftStatus.DURING_SHIFT;
    } else {
      return ShiftStatus.AFTER_SHIFT;
    }
  }

  private async handleDuringShiftForceAttendance(
    userId: string,
    createdBy: string,
    targetDate: Date,
    currentTime: Date,
    checkInTime: string,
    reason: string,
    status: AttendanceStatus,
    notes: string,
    shiftConfigs: any,
    configSettingId: string,
    entrySourceType: string,
    attendanceType: AttendanceType,
    timezone: string,
    entityManager: any,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ) {
    if (!checkInTime) {
      throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_CHECK_IN_TIME_REQUIRED);
    }

    const checkInTimeUTC = this.utilityService.convertLocalTimeToUTC(
      checkInTime,
      timezone || shiftConfigs.timezone,
    );
    await this.validateTimeWithinShift(shiftConfigs, checkInTimeUTC, 'Check-in');

    await this.attendanceRepository.create(
      {
        userId,
        attendanceDate: targetDate,
        checkInTime: checkInTimeUTC,
        status,
        entrySourceType,
        attendanceType,
        approvalStatus: ApprovalStatus.PENDING,
        notes: reason ? `${notes} | Reason: ${reason}` : notes,
        shiftConfigId: configSettingId,
        isActive: true,
        createdBy,
        assignmentSnapshot: assignmentSnapshot || undefined,
      },
      entityManager,
    );

    return {
      message: ATTENDANCE_RESPONSES.FORCE_ATTENDANCE_SUCCESS,
      checkInTime: checkInTimeUTC,
    };
  }

  private async handleAfterShiftForceAttendance(
    userId: string,
    createdBy: string,
    targetDate: Date,
    currentTime: Date,
    checkInTime: string,
    checkOutTime: string,
    reason: string,
    status: AttendanceStatus,
    notes: string,
    shiftConfigs: any,
    configSettingId: string,
    entrySourceType: string,
    attendanceType: AttendanceType,
    timezone: string,
    entityManager: any,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ) {
    // After shift - both check-in and check-out are required
    if (!checkInTime || !checkOutTime) {
      throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_AFTER_SHIFT_BOTH_REQUIRED);
    }

    const checkInTimeUTC = this.utilityService.convertLocalTimeToUTC(
      checkInTime,
      timezone || shiftConfigs.timezone,
    );
    const checkOutTimeUTC = this.utilityService.convertLocalTimeToUTC(
      checkOutTime,
      timezone || shiftConfigs.timezone,
    );

    // Validate check-out is after check-in
    if (checkOutTimeUTC <= checkInTimeUTC) {
      throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_CHECK_OUT_BEFORE_CHECK_IN);
    }

    await this.validateTimeWithinShift(shiftConfigs, checkInTimeUTC, 'Check-in');
    await this.validateTimeWithinShift(shiftConfigs, checkOutTimeUTC, 'Check-out');

    await this.attendanceRepository.create(
      {
        userId,
        attendanceDate: targetDate,
        checkInTime: checkInTimeUTC,
        checkOutTime: checkOutTimeUTC,
        status,
        entrySourceType,
        attendanceType,
        approvalStatus: ApprovalStatus.APPROVED,
        notes,
        shiftConfigId: configSettingId,
        isActive: true,
        createdBy,
        approvalBy: createdBy,
        approvalAt: currentTime,
        approvalComment: reason || DEFAULT_APPROVAL_COMMENT.FORCED,
        assignmentSnapshot: assignmentSnapshot || undefined,
      },
      entityManager,
    );

    // Credit food expense for force attendance with APPROVED status and PRESENT status
    if (status === AttendanceStatus.PRESENT) {
      await this.handleFoodExpenseForStatusChange(
        userId,
        targetDate,
        AttendanceStatus.NOT_CHECKED_IN_YET,
        status,
        createdBy,
        assignmentSnapshot,
      );
    }

    const workDurationSeconds = (checkOutTimeUTC.getTime() - checkInTimeUTC.getTime()) / 1000;

    return {
      message: ATTENDANCE_RESPONSES.FORCE_ATTENDANCE_SUCCESS,
      checkInTime: checkInTimeUTC,
      checkOutTime: checkOutTimeUTC,
      workDuration: workDurationSeconds,
    };
  }

  private async handlePreviousDayForceAttendance(
    userId: string,
    createdBy: string,
    targetDate: Date,
    checkInTime: string,
    checkOutTime: string,
    reason: string,
    status: AttendanceStatus,
    notes: string,
    configSettingId: string,
    entrySourceType: string,
    attendanceType: AttendanceType,
    timezone: string,
    entityManager: any,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ) {
    if (!checkInTime || !checkOutTime) {
      throw new BadRequestException(
        ATTENDANCE_ERRORS.FORCE_ATTENDANCE_BOTH_CHECK_IN_AND_CHECK_OUT_REQUIRED,
      );
    }

    const checkInTimeUTC = this.utilityService.convertLocalTimeToUTC(checkInTime, timezone);
    const checkOutTimeUTC = this.utilityService.convertLocalTimeToUTC(checkOutTime, timezone);

    // Validate check-out is after check-in
    if (checkOutTimeUTC <= checkInTimeUTC) {
      throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_ATTENDANCE_CHECK_OUT_BEFORE_CHECK_IN);
    }

    const { shiftConfigs } = await this.getShiftConfigs();
    await this.validateTimeWithinShift(shiftConfigs, checkInTimeUTC, 'Check-in');
    await this.validateTimeWithinShift(shiftConfigs, checkOutTimeUTC, 'Check-out');

    const currentTime = new Date();

    await this.create(
      {
        userId,
        attendanceDate: targetDate,
        checkInTime: checkInTimeUTC,
        checkOutTime: checkOutTimeUTC,
        status,
        entrySourceType,
        attendanceType,
        approvalStatus: ApprovalStatus.APPROVED, // Force attendance is pre-approved
        notes,
        shiftConfigId: configSettingId,
        isActive: true,
        createdBy,
        approvalBy: createdBy,
        approvalAt: currentTime,
        approvalComment: reason || DEFAULT_APPROVAL_COMMENT.FORCED,
        assignmentSnapshot: assignmentSnapshot || undefined,
      },
      entityManager,
    );

    // Credit food expense for force attendance with APPROVED status and PRESENT status
    if (status === AttendanceStatus.PRESENT) {
      await this.handleFoodExpenseForStatusChange(
        userId,
        targetDate,
        AttendanceStatus.NOT_CHECKED_IN_YET,
        status,
        createdBy,
        assignmentSnapshot,
      );
    }

    const workDurationSeconds = (checkOutTimeUTC.getTime() - checkInTimeUTC.getTime()) / 1000;

    return {
      message: ATTENDANCE_RESPONSES.FORCE_ATTENDANCE_SUCCESS,
      checkInTime: checkInTimeUTC,
      checkOutTime: checkOutTimeUTC,
      workDuration: workDurationSeconds,
    };
  }

  async getAttendanceRecords(queryDto: AttendanceQueryDto): Promise<AttendanceListResponseDto> {
    const { ...filters } = queryDto;

    const { query, countQuery, params, countParams } = buildAttendanceListQuery(filters);
    const { query: statsQuery, params: statsParams } = buildAttendanceStatsQuery(filters);

    const [records, [{ total }], stats] = await Promise.all([
      this.attendanceRepository.executeRawQuery(query, params),
      this.attendanceRepository.executeRawQuery(countQuery, countParams),
      this.attendanceRepository.executeRawQuery(statsQuery, statsParams),
    ]);

    return {
      stats: this.transformStatsResult(stats),
      records: records.map((record: any) => this.transformRawRecord(record)),
      totalRecords: parseInt(total),
    };
  }

  private transformRawRecord(record: any): AttendanceRecordDto {
    return {
      id: record.attendanceId,
      user: record.userId
        ? {
            id: record.userId,
            firstName: record.firstName,
            lastName: record.lastName,
            email: record.email,
            employeeId: record.employeeId,
          }
        : null,
      createdBy: record.createdBy
        ? {
            id: record.createdBy,
            firstName: record.createdByFirstName,
            lastName: record.createdByLastName,
            email: record.createdByEmail,
            employeeId: record.createdByEmployeeId,
          }
        : null,
      approvalBy: record.approvalBy
        ? {
            id: record.approvalBy,
            firstName: record.approvalByFirstName,
            lastName: record.approvalByLastName,
            email: record.approvalByEmail,
            employeeId: record.approvalByEmployeeId,
          }
        : null,
      // Format attendanceDate to return only date without timestamp
      attendanceDate: record.attendanceDate
        ? new Date(record.attendanceDate).toISOString().split('T')[0]
        : record.attendanceDate,
      checkInTime: record.checkInTime,
      checkOutTime: record.checkOutTime,
      status: record.status,
      approvalStatus: record.approvalStatus,
      attendanceType: record.attendanceType,
      workDuration: this.calculateWorkDuration(record.checkInTime, record.checkOutTime),
      notes: record.notes,
      assignmentSnapshot: this.publicSnapshot(record.assignmentSnapshot),
      // Resolved for this date, not read from the snapshot: correcting an allocation or a
      // handover has to land on every day it covers without anyone re-editing attendance.
      site: record.allocatedSite ?? null,
      vehicle: record.heldVehicle ?? null,
      // Empty for anyone who is not an engineer holding drivers that day, which is most rows.
      assignedDrivers: record.assignedDrivers ?? [],
    };
  }

  /**
   * The snapshot as callers should see it.
   *
   * `company` and `contractors` are dropped: they are no longer part of the request, and the site
   * they belonged to is now resolved from the allocation instead. `site` is dropped for the same
   * reason — a stored one would disagree with the resolved one the moment an allocation is fixed,
   * and the whole point of resolving is that a correction lands everywhere at once.
   *
   * `vehicle` goes the same way. The driver used to pick a registration number in the app, so
   * attendance recorded what somebody typed rather than what the office had handed them, and a
   * wrong pick stayed wrong. The handover is already recorded; it is read from there instead.
   *
   * Old rows keep their stored values; nothing is rewritten. They are simply not read any more.
   */
  private publicSnapshot(
    snapshot: AttendanceEntity['assignmentSnapshot'] | null | undefined,
  ): AttendanceEntity['assignmentSnapshot'] | undefined {
    if (!snapshot) return undefined;
    const rest = { ...(snapshot as Record<string, unknown>) };
    delete rest.site;
    delete rest.company;
    delete rest.contractors;
    delete rest.vehicle;
    return rest as AttendanceEntity['assignmentSnapshot'];
  }

  /**
   * The site this employee was allocated to on this day, or null.
   *
   * Null is a real answer, not a failure: attendance may be marked on a day with no allocation,
   * and that day simply has no project against it.
   */
  private async resolveSiteForDay(userId: string, date: Date | string) {
    const [row] = await this.dataSource.query(allocatedSiteForDayQuery, [userId, date]);
    return row ?? null;
  }

  /**
   * The vehicle this employee was holding on this day, or null.
   *
   * Null is the normal answer — most employees never hold one. Replayed from the handover events,
   * so a day before the vehicle changed hands still shows the driver who actually had it.
   */
  private async resolveVehicleForDay(userId: string, date: Date | string) {
    const [row] = await this.dataSource.query(heldVehicleForDayQuery, [userId, date]);
    return row ?? null;
  }

  private calculateWorkDuration(checkIn?: Date, checkOut?: Date): number {
    if (!checkIn) return 0;

    // If no checkout time, use current time to calculate ongoing work duration
    const endTime = checkOut || new Date();

    const diffMs = endTime.getTime() - checkIn.getTime();
    return Math.floor(diffMs / 1000);
  }

  private transformStatsResult(statsResult: any[]): AttendanceStatsDto {
    const attendance: Record<string, number> = {};
    const approval: Record<string, number> = {};

    Object.values(AttendanceStatus).forEach((status) => {
      attendance[status] = 0;
    });
    Object.values(ApprovalStatus).forEach((status) => {
      approval[status] = 0;
    });

    let totalCount = 0;

    statsResult.forEach(
      ({
        count,
        status,
        approvalStatus,
      }: {
        count: string;
        status: AttendanceStatus;
        approvalStatus: ApprovalStatus;
      }) => {
        totalCount += parseInt(count);

        if (status) {
          attendance[status] = (attendance[status] || 0) + parseInt(count);
        }

        if (approvalStatus) {
          approval[approvalStatus] = (approval[approvalStatus] || 0) + parseInt(count);
        }
      },
    );

    attendance.total = totalCount;
    approval.total = totalCount;

    return { attendance, approval };
  }

  async getAttendanceHistory(attendanceHistoryDto: AttendanceHistoryDto) {
    try {
      const { date, userId } = attendanceHistoryDto;

      const user = await this.userService.findOne({ id: userId });
      if (!user) {
        throw new NotFoundException(ATTENDANCE_ERRORS.USER_NOT_FOUND);
      }

      const attendance = await this.attendanceRepository.findAll({
        where: {
          userId,
          attendanceDate: new Date(date),
        },
        relations: ['user', 'approvalByUser', 'createdByUser', 'updatedByUser'],
        order: { createdAt: SortOrder.DESC },
        select: {
          user: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            employeeId: true,
          },
          approvalByUser: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            employeeId: true,
          },
          createdByUser: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            employeeId: true,
          },
          updatedByUser: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            employeeId: true,
          },
        },
      });

      const driverMap = await this.driverAssignmentService.loadDriversFor(
        attendance.records.map((record) => ({
          engineerId: record.userId,
          workDate: record.attendanceDate,
        })),
      );

      // Every row here is the same user on the same date, so both are looked up once.
      const [site, vehicle] = attendance.records.length
        ? await Promise.all([
            this.resolveSiteForDay(userId, attendance.records[0].attendanceDate),
            this.resolveVehicleForDay(userId, attendance.records[0].attendanceDate),
          ])
        : [null, null];

      return attendance.records.map((record) => {
        return {
          ...record,
          site,
          vehicle,
          // Spreading the record would otherwise hand back the raw snapshot, stale site and all.
          assignmentSnapshot: this.publicSnapshot(record.assignmentSnapshot),
          assignedDrivers:
            driverMap.get(
              this.driverAssignmentService.driverMapKey(record.userId, record.attendanceDate),
            ) ?? [],
          // User with standard fields (id, firstName, lastName, email, employeeId)
          user: record.user
            ? {
                id: record.user.id,
                firstName: record.user.firstName,
                lastName: record.user.lastName,
                email: record.user.email,
                employeeId: record.user.employeeId,
              }
            : undefined,
          approvalByUser: record.approvalByUser
            ? {
                id: record.approvalByUser.id,
                firstName: record.approvalByUser.firstName,
                lastName: record.approvalByUser.lastName,
                email: record.approvalByUser.email,
                employeeId: record.approvalByUser.employeeId,
              }
            : undefined,
          regularizedByUser: record.regularizedByUser
            ? {
                id: record.regularizedByUser.id,
                firstName: record.regularizedByUser.firstName,
                lastName: record.regularizedByUser.lastName,
                email: record.regularizedByUser.email,
                employeeId: record.regularizedByUser.employeeId,
              }
            : undefined,
          createdByUser: record.createdByUser
            ? {
                id: record.createdByUser.id,
                firstName: record.createdByUser.firstName,
                lastName: record.createdByUser.lastName,
                email: record.createdByUser.email,
                employeeId: record.createdByUser.employeeId,
              }
            : undefined,
          updatedByUser: record.updatedByUser
            ? {
                id: record.updatedByUser.id,
                firstName: record.updatedByUser.firstName,
                lastName: record.updatedByUser.lastName,
                email: record.updatedByUser.email,
                employeeId: record.updatedByUser.employeeId,
              }
            : undefined,
          workDuration: this.calculateWorkDuration(record.checkInTime, record.checkOutTime),
        };
      });
    } catch (error) {
      throw error;
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async getEmployeeCurrentAttendanceStatus(userId: string, timezone?: string) {
    // Defense in depth: a falsy userId would make TypeORM drop the where filter
    // and return an arbitrary company-wide record. Never allow an unfiltered query.
    if (!userId) {
      throw new BadRequestException(ATTENDANCE_ERRORS.USER_ID_REQUIRED);
    }
    try {
      // Get today's date in the user's timezone (YYYY-MM-DD format)
      const today = new Date();
      const todayDateString = today.toLocaleDateString('en-CA', {
        timeZone: timezone || 'UTC',
      });
      const todayDate = new Date(todayDateString);

      const attendance = await this.attendanceRepository.findOne({
        where: {
          userId,
          attendanceDate: todayDate,
          isActive: true,
        },
        relations: ['user'],
        select: {
          user: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            employeeId: true,
          },
        },
      });

      // No attendance record for today - fetch current assignments and user info
      if (!attendance) {
        const [site, vehicleData, userData, engineer] = await Promise.all([
          this.resolveSiteForDay(userId, todayDateString),
          this.resolveVehicleForDay(userId, todayDateString),
          this.getUserBasicInfo(userId),
          this.siteEngineerForDay(userId, todayDateString),
        ]);

        return {
          id: null,
          attendanceDate: todayDateString,
          checkInTime: null,
          checkOutTime: null,
          status: null,
          approvalStatus: null,
          workDuration: 0,
          user: userData,
          // From the allocation for this date. Null is a real answer: attendance may be marked on
          // a day with no allocation, and that day simply has no project against it.
          site,
          vehicle: vehicleData,
          assignedEngineer: await this.resolveVisibleEngineer(userId, engineer),
          assignedDrivers: await this.loadDriversForDay(userId, todayDate),
          message: 'No attendance record found for today',
        };
      }

      // Use stored snapshot if available, otherwise fetch current assignments
      const snapshot = attendance.assignmentSnapshot;
      // Neither the site nor the vehicle is read off the snapshot — see publicSnapshot(). Both are
      // resolved for the day, so a corrected allocation or handover lands here too.
      const [site, vehicle] = await Promise.all([
        this.resolveSiteForDay(userId, attendance.attendanceDate),
        this.resolveVehicleForDay(userId, attendance.attendanceDate),
      ]);
      let assignedEngineer = snapshot?.assignedEngineer || null;

      // No snapshot means the row was created by the midnight cron rather than by a check-in, so
      // nothing was ever chosen.
      if (!snapshot) {
        assignedEngineer = await this.siteEngineerForDay(userId, attendance.attendanceDate);
      }

      assignedEngineer = await this.resolveVisibleEngineer(userId, assignedEngineer);

      return {
        id: attendance.id,
        attendanceDate: attendance.attendanceDate,
        checkInTime: attendance.checkInTime,
        checkOutTime: attendance.checkOutTime,
        status: attendance.status,
        approvalStatus: attendance.approvalStatus,
        workDuration: this.calculateWorkDuration(attendance.checkInTime, attendance.checkOutTime),
        user: {
          id: attendance.user.id,
          firstName: attendance.user.firstName,
          lastName: attendance.user.lastName,
          email: attendance.user.email,
          employeeId: attendance.user.employeeId,
        },
        site,
        vehicle,
        assignedEngineer,
        assignedDrivers: await this.loadDriversForDay(userId, attendance.attendanceDate),
      };
    } catch (error) {
      throw error;
    }
  }

  /**
   * The engineer holding this site on a given day.
   *
   * All that survives of the old getUserCurrentSiteWithDetails: the site now comes from the
   * employee's own allocation, and company and contractors are no longer returned at all. Only the
   * site's engineer is still needed, because a driver's food allowance is routed through him.
   */
  private async siteEngineerForDay(
    userId: string,
    date: Date | string,
  ): Promise<{ id: string; firstName: string; lastName: string; employeeId: string } | null> {
    const site = await this.resolveSiteForDay(userId, date);
    if (!site) return null;

    const [engineer] = await this.dataSource.query(
      `SELECT u.id, u."firstName", u."lastName", u."employeeId"
         FROM site_allocations sa
         INNER JOIN users u ON u.id = sa."userId" AND u."deletedAt" IS NULL
        WHERE sa."siteId" = $1
          AND sa."deletedAt" IS NULL
          AND sa.role = 'Engineer'
          AND sa."allocatedAt" <= $2::date
          AND (sa."deallocatedAt" IS NULL OR sa."deallocatedAt" >= $2::date)
        ORDER BY sa."allocatedAt" DESC
        LIMIT 1`,
      [site.id, date],
    );
    return engineer ?? null;
  }

  private async getUserBasicInfo(userId: string): Promise<{
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    employeeId: string;
  } | null> {
    const userQuery = `
      SELECT 
        id,
        "firstName",
        "lastName",
        email,
        "employeeId"
      FROM users
      WHERE id = $1 AND "deletedAt" IS NULL
      LIMIT 1
    `;

    const userResult = await this.dataSource.query(userQuery, [userId]);

    if (!userResult || userResult.length === 0) {
      return null;
    }

    return {
      id: userResult[0].id,
      firstName: userResult[0].firstName,
      lastName: userResult[0].lastName,
      email: userResult[0].email,
      employeeId: userResult[0].employeeId,
    };
  }

  async handleBulkAttendanceApproval({ approvals, approvalBy }: AttendanceBulkApprovalDto) {
    try {
      const result = [];
      const errors = [];

      for (const approval of approvals) {
        try {
          const attendance = await this.handleSingleAttendanceApproval(
            approval.attendanceId,
            approval,
            approvalBy,
          );
          result.push(attendance);
        } catch (error) {
          errors.push({
            attendanceId: approval.attendanceId,
            error: error.message,
          });
        }
      }
      return {
        message: ATTENDANCE_RESPONSES.ATTENDANCE_APPROVAL_PROCESSED.replace(
          '{length}',
          approvals.length.toString(),
        )
          .replace('{success}', result.length.toString())
          .replace('{error}', errors.length.toString()),
        result,
        errors,
      };
    } catch (error) {
      throw error;
    }
  }

  async handleSingleAttendanceApproval(
    attendanceId: string,
    approvalDto: AttendanceApprovalDto,
    approvalBy: string,
  ) {
    const { approvalStatus, approvalComment } = approvalDto;

    return await this.dataSource.transaction(async (entityManager) => {
      const attendance = await this.attendanceRepository.findOne(
        {
          where: { id: attendanceId, isActive: true },
          relations: ['user'],
        },
        entityManager,
      );

      if (!attendance) {
        throw new NotFoundException(ATTENDANCE_ERRORS.NOT_FOUND);
      }

      if (attendance.approvalStatus === approvalStatus) {
        throw new BadRequestException(
          ATTENDANCE_ERRORS.ATTENDANCE_APPROVAL_ALREADY_PROCESSED.replace(
            '{status}',
            attendance.approvalStatus,
          ),
        );
      }

      // Approval means two different things depending on what the row already says. For a working
      // day it confirms the employee's claimed presence and converts the row to PRESENT. For a
      // non-working day — typically an absence the end-of-day cron recorded at PENDING — nobody
      // claimed anything, so approving only affirms the day as it stands: "yes, he was absent".
      // Without this split there is no way to reach (ABSENT, APPROVED), and the row stays PENDING,
      // where buildAttendanceSummaryForPayrollQuery ignores it and the LOP deduction is never applied.
      const isNonWorkingDay = AttendanceService.NON_WORKING_STATUSES.includes(
        attendance.status as AttendanceStatus,
      );

      // Only guards the present-day conversion below: approving a row with no check-in would
      // otherwise produce a PRESENT day with a null checkInTime and pay for a day never worked.
      // A non-working row keeps its own status, so it has nothing to convert and nothing to guard.
      if (
        approvalStatus === ApprovalStatus.APPROVED &&
        !isNonWorkingDay &&
        !attendance.checkInTime
      ) {
        throw new BadRequestException(ATTENDANCE_ERRORS.CANNOT_APPROVE_WITHOUT_CHECKIN);
      }

      // Store previous approval status for food expense handling
      const previousApprovalStatus = attendance.approvalStatus;

      const currentTime = new Date();
      const updateAttendanceRecord: Partial<AttendanceEntity> = {
        approvalStatus,
        approvalBy: approvalBy,
        approvalAt: currentTime,
        approvalComment,
        updatedBy: approvalBy,
      };

      if (approvalStatus === ApprovalStatus.APPROVED && !isNonWorkingDay) {
        updateAttendanceRecord.status = AttendanceStatus.PRESENT;

        // Approving moves the row off CHECKED_IN, which is the state the end-of-day
        // auto-checkout used to key on. Stamp the shift-end checkout here so a row
        // approved before that cron runs still gets one — manual checkout is
        // disabled by shift config, so nothing else would ever fill it in.
        if (!attendance.checkOutTime) {
          updateAttendanceRecord.checkOutTime = await this.getShiftEndTimeForDate(
            attendance.attendanceDate,
          );
        }
      }

      if (approvalStatus === ApprovalStatus.REJECTED) {
        // Rejecting turns the day absent, so the same contradiction applies as in regularize and
        // force: refuse while an engineer still has this person claimed as his driver. Checked
        // before anything is written so the rejection fails cleanly. In a bulk approval this lands
        // in `errors[]` and the remaining records still process.
        await this.handleOwnPairingForNonWorkingDay(
          attendance.userId,
          attendance.attendanceDate,
          AttendanceStatus.ABSENT,
          approvalBy,
          'throw',
          entityManager,
        );

        updateAttendanceRecord.status = AttendanceStatus.ABSENT;
        // Rejecting also turns the day into a non-working one, so it must lose the assignment for
        // the same reason regularizing to absent does. Safe to clear here: the food reversal below
        // reads the snapshot off the pre-update entity, not off the row.
        updateAttendanceRecord.assignmentSnapshot = this.snapshotForStatus(
          AttendanceStatus.ABSENT,
          attendance.assignmentSnapshot,
        );
      }

      await this.attendanceRepository.update(
        { id: attendanceId },
        updateAttendanceRecord,
        entityManager,
      );

      // Rejecting turns the day into absent, so any drivers this person was holding lose their
      // pairing and their allowance goes back to them.
      if (approvalStatus === ApprovalStatus.REJECTED) {
        const freed = await this.releaseHeldPairings(
          attendance.userId,
          attendance.attendanceDate,
          approvalBy,
          entityManager,
        );
        await this.reRouteDrivers(freed, attendance.attendanceDate, approvalBy);
      }

      // Handle food expense crediting/reversal based on approval status
      await this.handleFoodExpenseForApproval(
        attendance,
        approvalStatus,
        previousApprovalStatus,
        approvalBy,
      );

      // Send approval notification (email + WhatsApp)
      this.sendAttendanceApprovalNotification(
        attendance,
        approvalBy,
        approvalStatus,
        approvalComment,
      );

      return {
        message: ATTENDANCE_RESPONSES.ATTENDANCE_APPROVAL_SUCCESS.replace(
          '{status}',
          approvalStatus,
        ),
        attendanceId,
        // Confirming a non-working day leaves `status` untouched, so fall back to the row's own
        // status rather than reporting `undefined` back to the caller.
        newStatus: updateAttendanceRecord.status ?? attendance.status,
        approvalStatus,
      };
    });
  }

  private async sendAttendanceApprovalNotification(
    attendance: AttendanceEntity,
    approvalById: string,
    approvalStatus: string,
    approvalComment?: string,
  ) {
    try {
      const approver = await this.userService.findOne({ id: approvalById });
      const employee = attendance.user;

      if (!employee) return;

      const isApproved = approvalStatus === ApprovalStatus.APPROVED;
      const checkInTime = attendance.checkInTime ? this.formatTime(attendance.checkInTime) : 'N/A';
      const checkOutTime = attendance.checkOutTime
        ? this.formatTime(attendance.checkOutTime)
        : ATTENDANCE_EMAIL_CONSTANTS.NOT_APPLICABLE;

      // Calculate total hours
      let totalHours = ATTENDANCE_EMAIL_CONSTANTS.NOT_APPLICABLE;
      if (attendance.checkInTime && attendance.checkOutTime) {
        const diffMs =
          new Date(attendance.checkOutTime).getTime() - new Date(attendance.checkInTime).getTime();
        const hours = Math.floor(diffMs / (1000 * 60 * 60));
        const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
        totalHours = `${hours}h ${minutes}m`;
      }

      const dateStr = this.formatDateForEmail(attendance.attendanceDate);
      const approverName = approver
        ? `${approver.firstName} ${approver.lastName}`
        : ATTENDANCE_EMAIL_CONSTANTS.SYSTEM_USER;
      const employeeName = `${employee.firstName} ${employee.lastName}`;

      // Bell + push first: an email failure must not take it down with it.
      void this.notificationService.notify({
        userIds: [employee.id],
        createdBy: approvalById,
        ...NotificationEvents.attendanceDecided({
          attendanceId: attendance.id,
          date: dateStr,
          approved: isApproved,
          byName: approverName,
          remarks: approvalComment,
        }),
      });

      // Send Email notification
      if (employee.email) {
        const subjectKey = isApproved
          ? EMAIL_SUBJECT.ATTENDANCE_APPROVED
          : EMAIL_SUBJECT.ATTENDANCE_REJECTED;

        await this.emailService.sendMail({
          receiverEmails: employee.email,
          subject: subjectKey.replace('{date}', dateStr),
          template: EMAIL_TEMPLATE.ATTENDANCE_APPROVAL,
          emailData: {
            employeeName,
            isApproved,
            attendanceDate: dateStr,
            checkInTime,
            checkOutTime,
            totalHours,
            approverName,
            approvalDate: this.formatDateForEmail(new Date()),
            remarks: approvalComment,
            portalUrl: `${Environments.FE_BASE_URL}${EMAIL_REDIRECT_ROUTES.ATTENDANCE}`,
          },
        });
      }

      // Send WhatsApp notification (if user has opted in)
      const whatsappNumber = employee.whatsappNumber || employee.contactNumber;
      if (employee.whatsappOptIn && whatsappNumber) {
        await this.whatsAppService.sendAttendanceApproval(
          whatsappNumber,
          {
            employeeName,
            date: dateStr,
            approverName,
            remarks: approvalComment,
            isApproved,
          },
          {
            referenceId: attendance.id,
            recipientId: employee.id,
          },
        );
      }
    } catch (error) {
      // Log error but don't fail the approval process
      Logger.error('Failed to send attendance approval notification:', error);
    }
  }

  private formatDateForEmail(date: Date | string): string {
    const d = new Date(date);
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  }

  private formatTime(date: Date | string, timezone = 'Asia/Kolkata'): string {
    const d = new Date(date);
    return d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: timezone,
    });
  }

  async sendRegularizationNotification(
    employeeId: string,
    regularizedById: string,
    attendanceDate: Date | string,
    originalStatus: string,
    newStatus: string,
    checkInTime?: Date,
    checkOutTime?: Date,
    notes?: string,
  ) {
    try {
      const employee = await this.userService.findOne({ id: employeeId });
      const regularizedBy = await this.userService.findOne({ id: regularizedById });

      if (!employee) return;

      const employeeName = `${employee.firstName} ${employee.lastName}`;
      const regularizedByName = regularizedBy
        ? `${regularizedBy.firstName} ${regularizedBy.lastName}`
        : ATTENDANCE_EMAIL_CONSTANTS.SYSTEM_USER;

      const dateStr = this.formatDateForEmail(attendanceDate);
      const checkInTimeStr = checkInTime ? this.formatTime(checkInTime) : null;
      const checkOutTimeStr = checkOutTime ? this.formatTime(checkOutTime) : null;

      // Bell + push first: an email failure must not take it down with it.
      void this.notificationService.notify({
        userIds: [employee.id],
        createdBy: regularizedById,
        ...NotificationEvents.attendanceRegularized({
          date: dateStr,
          from: originalStatus,
          to: newStatus,
          byName: regularizedByName,
        }),
      });

      // Calculate total hours
      let totalHours: string | null = null;
      if (checkInTime && checkOutTime) {
        const diffMs = new Date(checkOutTime).getTime() - new Date(checkInTime).getTime();
        const hours = Math.floor(diffMs / (1000 * 60 * 60));
        const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
        totalHours = `${hours}h ${minutes}m`;
      }

      // Send Email notification
      if (employee.email) {
        await this.emailService.sendMail({
          receiverEmails: employee.email,
          subject: EMAIL_SUBJECT.ATTENDANCE_REGULARIZED.replace('{date}', dateStr),
          template: EMAIL_TEMPLATE.ATTENDANCE_REGULARIZATION,
          emailData: {
            employeeName,
            attendanceDate: dateStr,
            originalStatus: originalStatus.toUpperCase().replace(/_/g, ' '),
            newStatus: newStatus.toUpperCase().replace(/_/g, ' '),
            checkInTime: checkInTimeStr,
            checkOutTime: checkOutTimeStr,
            totalHours,
            regularizedByName,
            regularizedOn: this.formatDateForEmail(new Date()),
            notes,
            portalUrl: `${Environments.FE_BASE_URL}${EMAIL_REDIRECT_ROUTES.ATTENDANCE}`,
          },
        });
      }

      // Send WhatsApp notification (if user has opted in)
      const whatsappNumber = employee.whatsappNumber || employee.contactNumber;
      if (employee.whatsappOptIn && whatsappNumber) {
        await this.whatsAppService.sendAttendanceRegularization(
          whatsappNumber,
          {
            employeeName,
            date: dateStr,
            originalStatus: originalStatus.toUpperCase().replace(/_/g, ' '),
            newStatus: newStatus.toUpperCase().replace(/_/g, ' '),
            regularizedByName,
            notes,
          },
          {
            referenceId: employeeId,
            recipientId: employee.id,
          },
        );
      }
    } catch (error) {
      Logger.error('Failed to send attendance regularization notification:', error);
    }
  }

  /** Bell + push + email to the employee. Never throws — the deletion has already happened. */
  private async sendAttendanceDeletedNotification(
    userId: string,
    deletedById: string,
    attendanceDate: Date,
  ) {
    try {
      if (userId === deletedById) return;
      const deletedBy = await this.userService.findOne({ id: deletedById });
      await this.notificationService.notify({
        userIds: [userId],
        createdBy: deletedById,
        email: true,
        ...NotificationEvents.attendanceDeleted({
          date: this.formatDateForEmail(attendanceDate),
          byName: deletedBy
            ? `${deletedBy.firstName} ${deletedBy.lastName}`
            : ATTENDANCE_EMAIL_CONSTANTS.SYSTEM_USER,
        }),
      });
    } catch (error) {
      Logger.error('Failed to send attendance deleted notification:', error);
    }
  }

  private async sendForceAttendanceNotification(
    userId: string,
    createdById: string,
    attendanceDate: Date,
    status: string,
  ) {
    try {
      const [employee, createdBy] = await Promise.all([
        this.userService.findOne({ id: userId }),
        this.userService.findOne({ id: createdById }),
      ]);
      if (!employee) return;
      const createdByName = createdBy
        ? `${createdBy.firstName} ${createdBy.lastName}`
        : ATTENDANCE_EMAIL_CONSTANTS.SYSTEM_USER;
      void this.notificationService.notify({
        userIds: [employee.id],
        createdBy: createdById,
        email: true,
        ...NotificationEvents.attendanceForceCreated({
          date: this.formatDateForEmail(attendanceDate),
          status,
          byName: createdByName,
        }),
      });
      const whatsappNumber = employee.whatsappNumber || employee.contactNumber;
      if (!employee.whatsappOptIn || !whatsappNumber) return;
      await this.whatsAppService.sendAttendanceForceCreated(
        whatsappNumber,
        {
          employeeName: `${employee.firstName} ${employee.lastName}`,
          date: this.formatDateForEmail(attendanceDate),
          status: status.toUpperCase().replace(/_/g, ' '),
          createdByName,
        },
        { recipientId: employee.id },
      );
    } catch (error) {
      Logger.error('Failed to send force attendance WhatsApp notification:', error);
    }
  }

  async sendAbsentNotification(userId: string, attendanceDate: Date) {
    try {
      const employee = await this.userService.findOne({ id: userId });
      if (!employee) return;
      const absentDate = this.formatDateForEmail(attendanceDate);
      void this.notificationService.notify({
        userIds: [employee.id],
        ...NotificationEvents.attendanceAbsent({ date: absentDate, dateKey: absentDate }),
      });
      const whatsappNumber = employee.whatsappNumber || employee.contactNumber;
      if (!employee.whatsappOptIn || !whatsappNumber) return;
      await this.whatsAppService.sendAttendanceAbsentMarked(
        whatsappNumber,
        {
          employeeName: `${employee.firstName} ${employee.lastName}`,
          date: this.formatDateForEmail(attendanceDate),
        },
        { recipientId: employee.id },
      );
    } catch (error) {
      Logger.error('Failed to send absent WhatsApp notification:', error);
    }
  }

  // ==================== Food Expense Handling ====================

  /**
   * PG `date` columns may hydrate as strings; normalize to a real Date at local start-of-day
   * for calendar math and expense timestamps.
   */
  private normalizeAttendanceCalendarDate(attendanceDate: Date | string): Date {
    if (typeof attendanceDate === 'string') {
      return this.dateTimeService.toDate(attendanceDate.split('T')[0]);
    }
    return new Date(
      attendanceDate.getFullYear(),
      attendanceDate.getMonth(),
      attendanceDate.getDate(),
    );
  }

  private formatLocalYyyyMmDd(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate(),
    ).padStart(2, '0')}`;
  }

  /**
   * Handle food expense crediting/reversal based on attendance approval
   * - On approval: Credit daily food allowance
   * - On rejection: If previously approved, reverse the credit
   */
  private async handleFoodExpenseForApproval(
    attendance: AttendanceEntity,
    newApprovalStatus: string,
    previousApprovalStatus: string,
    approvalBy: string,
  ): Promise<void> {
    try {
      const userId = attendance.userId;
      const attendanceDate = attendance.attendanceDate;
      const snapshot = attendance.assignmentSnapshot;

      if (newApprovalStatus === ApprovalStatus.APPROVED) {
        // Approving a non-working day affirms what the row already says; it does not turn the day
        // into worked time, so no allowance is earned. `attendance` is the pre-update entity, so
        // its status is the one being approved. Without this, confirming an absence would credit
        // the employee a food allowance for the day they missed — snapshot is null on these rows,
        // so creditFoodExpenseForAttendance would treat it as a non-redirected self credit.
        if (
          AttendanceService.NON_WORKING_STATUSES.includes(attendance.status as AttendanceStatus)
        ) {
          return;
        }
        await this.creditFoodExpenseForAttendance(userId, attendanceDate, approvalBy, snapshot);
      } else if (
        newApprovalStatus === ApprovalStatus.REJECTED &&
        previousApprovalStatus === ApprovalStatus.APPROVED
      ) {
        await this.reverseFoodExpenseForAttendance(userId, attendanceDate, approvalBy, snapshot);
      }
    } catch (error) {
      this.logger.error(
        `Failed to handle food expense for attendance ${attendance.id}: ${error.message}`,
      );
      await this.recordFoodCreditFailure({
        entityId: attendance.id,
        userId: attendance.userId,
        attendanceDate: attendance.attendanceDate,
        source: 'APPROVAL',
        changedBy: approvalBy,
        error,
      });
    }
  }

  /**
   * Returns true if the given date is present in the holiday_calendar config for its financial year.
   */
  private async isDateInHolidayCalendar(attendanceDate: Date): Promise<boolean> {
    try {
      const dateStr = new Date(attendanceDate).toISOString().split('T')[0];
      const financialYear = this.utilityService.getFinancialYear(new Date(attendanceDate));

      const config = await this.configurationService.findOne({
        where: {
          module: CONFIGURATION_MODULES.LEAVE,
          key: CONFIGURATION_KEYS.HOLIDAY_CALENDAR,
        },
      });

      if (!config) return false;

      const [configSetting] = await this.dataSource.query(
        `SELECT value FROM config_settings
         WHERE "configId" = $1 AND "contextKey" = $2 AND "isActive" = true AND "deletedAt" IS NULL
         LIMIT 1`,
        [config.id, financialYear],
      );

      if (!configSetting?.value?.holidays) return false;

      return configSetting.value.holidays.some((h: any) => h.date === dateStr);
    } catch {
      return false;
    }
  }

  /**
   * Handle food expense for regularization/force attendance status changes.
   * Passes assignmentSnapshot so driver→engineer redirection works correctly.
   */
  private async handleFoodExpenseForStatusChange(
    userId: string,
    attendanceDate: Date | string,
    previousStatus: AttendanceStatus,
    newStatus: AttendanceStatus,
    actionBy: string,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ): Promise<void> {
    try {
      const wasPresentBefore = previousStatus === AttendanceStatus.PRESENT;
      const isPresentNow = newStatus === AttendanceStatus.PRESENT;

      if (!wasPresentBefore && isPresentNow) {
        await this.creditFoodExpenseForAttendance(
          userId,
          attendanceDate,
          actionBy,
          assignmentSnapshot,
        );
      } else if (wasPresentBefore && !isPresentNow) {
        await this.reverseFoodExpenseForAttendance(
          userId,
          attendanceDate,
          actionBy,
          assignmentSnapshot,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to handle food expense for status change (${previousStatus} -> ${newStatus}): ${error.message}`,
      );
      await this.recordFoodCreditFailure({
        entityId: userId,
        userId,
        attendanceDate,
        source: 'FORCE_STATUS_CHANGE',
        changedBy: actionBy,
        error,
      });
    }
  }

  /**
   * Food-allowance handling for a regularization, which — unlike a plain approval — can change
   * both the status *and* who the day was assigned to.
   *
   * Two rules matter here:
   *  - a reversal must undo what was actually credited, so it reads the ledger rather than
   *    re-deriving a recipient from the (possibly just-edited) snapshot;
   *  - a credit must follow the *new* snapshot, otherwise correcting a wrong engineer would pay
   *    the wrong person all over again.
   *
   * Re-pointing the engineer on a day that is already present therefore reverses the old
   * recipient and credits the new one, rather than silently leaving the money where it was.
   */
  private async handleFoodExpenseForRegularization(params: {
    userId: string;
    attendanceDate: Date | string;
    previousStatus: AttendanceStatus;
    newStatus: AttendanceStatus;
    actionBy: string;
    previousSnapshot?: AttendanceEntity['assignmentSnapshot'];
    newSnapshot?: AttendanceEntity['assignmentSnapshot'];
  }): Promise<void> {
    const {
      userId,
      attendanceDate,
      previousStatus,
      newStatus,
      actionBy,
      previousSnapshot,
      newSnapshot,
    } = params;

    const wasPresent = previousStatus === AttendanceStatus.PRESENT;
    const isPresent = newStatus === AttendanceStatus.PRESENT;
    const engineerChanged =
      (previousSnapshot?.assignedEngineer?.id ?? null) !==
      (newSnapshot?.assignedEngineer?.id ?? null);

    try {
      if (!wasPresent && isPresent) {
        await this.creditFoodExpenseForAttendance(userId, attendanceDate, actionBy, newSnapshot);
        return;
      }

      if (wasPresent && !isPresent) {
        await this.reverseFoodExpenseByLedger(
          userId,
          this.normalizeAttendanceCalendarDate(attendanceDate),
          actionBy,
        );
        return;
      }

      if (wasPresent && isPresent && engineerChanged) {
        await this.reverseFoodExpenseByLedger(
          userId,
          this.normalizeAttendanceCalendarDate(attendanceDate),
          actionBy,
        );
        await this.creditFoodExpenseForAttendance(userId, attendanceDate, actionBy, newSnapshot);
      }
    } catch (error) {
      this.logger.error(
        `Failed to handle food expense for regularization (${previousStatus} -> ${newStatus}): ${
          (error as Error).message
        }`,
      );
      await this.recordFoodCreditFailure({
        entityId: userId,
        userId,
        attendanceDate,
        source: 'REGULARIZATION',
        changedBy: actionBy,
        error,
      });
    }
  }

  /**
   * Resolve the recipient for food expense credit.
   * For drivers: credit to assigned engineer if available, otherwise fallback to driver.
   * For non-drivers: credit to the user themselves.
   */
  private async resolveFoodCreditRecipient(
    userId: string,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ): Promise<string> {
    const isDriver = await this.checkUserHasDriverRole(userId);

    if (!isDriver) return userId;

    const engineerId = assignmentSnapshot?.assignedEngineer?.id;
    if (!engineerId) {
      this.logger.log(`Driver ${userId} has no assigned engineer — food credit goes to driver`);
      return userId;
    }

    // Verify engineer exists in the system
    const engineerExists = await this.dataSource.query(
      `SELECT id FROM users WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [engineerId],
    );

    if (!engineerExists || engineerExists.length === 0) {
      this.logger.warn(
        `Assigned engineer ${engineerId} not found for driver ${userId} — fallback to driver`,
      );
      return userId;
    }

    this.logger.log(`Driver ${userId} food credit redirected to assigned engineer ${engineerId}`);
    return engineerId;
  }

  /**
   * Read-side counterpart to sanitizeAssignmentSnapshot. Rows written before that
   * guard existed still carry an engineer for non-drivers (and blank `{id:""}`
   * objects, which are truthy and so slip past a plain `|| null`), so the same rule
   * is applied on the way out.
   */
  private async resolveVisibleEngineer(
    userId: string,
    engineer?: AssignmentEngineer | null,
  ): Promise<AssignmentEngineer | null> {
    if (!engineer?.id) {
      return null;
    }
    return (await this.checkUserHasDriverRole(userId)) ? engineer : null;
  }

  /**
   * A snapshot records what was stated about that day, so a non-working day must not carry one —
   * otherwise an absent or holiday row keeps showing the engineer it was regularized with.
   *
   * The project and the vehicle are unaffected: both are resolved on read from the allocation and
   * the handover, and an absent driver still has the van the office gave him. What is cleared here
   * is only what someone asserted, not what the office recorded.
   *
   * Deliberately keyed on the non-working statuses rather than "anything except present": rows
   * sitting at CHECKED_OUT, HALF_DAY or APPROVAL_PENDING are still working days, and the
   * month-end auto-approve cron reads their snapshot to route the driver's food allowance to the
   * assigned engineer. Nulling those would silently pay the driver instead.
   */
  private static readonly NON_WORKING_STATUSES: AttendanceStatus[] = [
    AttendanceStatus.ABSENT,
    AttendanceStatus.LEAVE,
    AttendanceStatus.LEAVE_WITHOUT_PAY,
    AttendanceStatus.HOLIDAY,
  ];

  private snapshotForStatus(
    status: AttendanceStatus,
    snapshot: AttendanceEntity['assignmentSnapshot'] | undefined,
  ): AttendanceEntity['assignmentSnapshot'] | undefined {
    return AttendanceService.NON_WORKING_STATUSES.includes(status) ? null : snapshot;
  }

  /**
   * `assignedEngineer` is only meaningful for drivers — it redirects their food
   * credit (see resolveFoodCreditRecipient). Clients have been sending it for every
   * role, and an uninitialised form object (`{id:"", firstName:"", ...}`) passes DTO
   * validation, so both are dropped here rather than trusted from the payload.
   *
   * Applied to every snapshot that arrives from a client. Snapshots copied between
   * rows internally (regularization) are already sanitised at their origin.
   */
  /**
   * Re-points a driver's already-credited food allowance at whoever the pairing now resolves to.
   *
   * Called whenever the pairing for that day could have changed meaning: claimed, released,
   * swapped, or the paired engineer's own day stopped counting as worked. It reverses whatever the
   * ledger actually holds and re-credits from scratch, so it does not need to know which of those
   * happened — and it is safe to call when nothing changed.
   *
   * Deliberately does nothing when no allowance has been credited yet: the credit will happen later
   * at approval and will pick up the correct pairing on its own.
   */
  private async reRouteDriverAllowance(
    driverId: string,
    workDate: Date | string,
    actor: string,
  ): Promise<'rerouted' | 'not-credited' | 'payroll-locked' | 'no-attendance'> {
    const calendarDate = this.normalizeAttendanceCalendarDate(workDate);

    const attendance = await this.attendanceRepository.findOne({
      where: { userId: driverId, attendanceDate: workDate as Date, isActive: true },
    });
    if (!attendance) {
      return 'no-attendance';
    }

    const context = await this.driverAssignmentService.resolveAssignmentContext(
      driverId,
      calendarDate,
    );

    let snapshot = { ...(attendance.assignmentSnapshot ?? {}) } as Record<string, unknown>;
    if (context?.engineer) {
      snapshot = this.applyEngineerContext(snapshot, context) as Record<string, unknown>;
    } else {
      // The engineer is all the snapshot holds now — the project and the vehicle are resolved
      // from the allocation and the handover on every read, so there is nothing else here to clear.
      delete snapshot.assignedEngineer;
    }

    const isCredited = await this.hasCreditedFoodAllowance(driverId, calendarDate);

    // Payroll for the month is derived from these figures. Moving money after it is generated
    // would leave the payslip and the ledger disagreeing with nothing to show why, so the change
    // is recorded and surfaced instead of applied.
    //
    // Checked before the snapshot is written, not after: naming the new engineer on the row while
    // the money stayed with the old one is the exact divergence this guard exists to prevent.
    const payrollStatus = isCredited
      ? await this.findPayrollStatusForMonth(driverId, calendarDate)
      : null;
    if (payrollStatus) {
      this.logger.warn(
        `[driver-pairing] Allowance for driver ${driverId} on ${this.formatLocalYyyyMmDd(
          calendarDate,
        )} needs re-routing, but payroll for that month is already ${payrollStatus}. Left unchanged for review.`,
      );
      await this.recordFoodCreditFailure({
        entityId: attendance.id,
        userId: driverId,
        attendanceDate: calendarDate,
        source: 'PAIRING_CHANGE',
        changedBy: actor,
        error: new Error(`Payroll already ${payrollStatus}; allowance not re-routed`),
      });
      return 'payroll-locked';
    }

    // Safe to write now: either no money has moved, or it is about to move in the same call.
    await this.attendanceRepository.update(
      { id: attendance.id },
      { assignmentSnapshot: snapshot as AttendanceEntity['assignmentSnapshot'], updatedBy: actor },
    );

    if (!isCredited) {
      return 'not-credited';
    }

    await this.reverseFoodExpenseByLedger(driverId, calendarDate, actor);
    await this.creditFoodExpenseForAttendance(
      driverId,
      calendarDate,
      actor,
      snapshot as AttendanceEntity['assignmentSnapshot'],
    );

    return 'rerouted';
  }

  /**
   * Whether any food allowance is currently outstanding for this person's attendance on the day
   * (their own credit, or for a driver the credit routed to the engineer).
   */
  private async hasCreditedFoodAllowance(userId: string, calendarDate: Date): Promise<boolean> {
    const dateStr = this.formatLocalYyyyMmDd(calendarDate);
    const [row] = await this.dataSource.query(
      `SELECT COALESCE(SUM(amount), 0)::float AS net
       FROM expenses
       WHERE "transactionId" LIKE $1 AND "deletedAt" IS NULL`,
      [`ATT\\_FOOD%${userId}\\_${dateStr}`],
    );
    return Math.abs(Number(row?.net ?? 0)) > 0.005;
  }

  /**
   * A leave decision on a past day rewrites that day's attendance row directly (rejecting the
   * leave as present, or approving it over a present day), so it bypasses the approval and
   * regularization paths that credit or reverse the food allowance. Called once that row has been
   * written, it brings the allowance in line with the row now in force: an approved working day
   * keeps one credit, a non-working day keeps none. Never throws: a failure is recorded, like the
   * other food side effects, and does not undo the leave decision.
   */
  async syncFoodAllowanceForLeaveDecision(params: LeaveDecisionFoodSync): Promise<void> {
    const { userId, attendanceDate, actionBy } = params;
    try {
      const attendance = await this.findOne({
        where: { userId, attendanceDate: attendanceDate as Date, isActive: true },
      });
      if (!attendance || attendance.approvalStatus !== ApprovalStatus.APPROVED) {
        return;
      }

      const calendarDate = this.normalizeAttendanceCalendarDate(attendance.attendanceDate);
      const isWorkingDay = !AttendanceService.NON_WORKING_STATUSES.includes(
        attendance.status as AttendanceStatus,
      );
      const isCredited = await this.hasCreditedFoodAllowance(userId, calendarDate);

      if (isWorkingDay && !isCredited) {
        await this.creditFoodExpenseForAttendance(
          userId,
          attendance.attendanceDate,
          actionBy,
          attendance.assignmentSnapshot,
        );
      } else if (!isWorkingDay && isCredited) {
        await this.reverseFoodExpenseByLedger(userId, calendarDate, actionBy);
      }
    } catch (error) {
      this.logger.error(
        `Failed to sync food allowance after leave decision for user ${userId}: ${
          (error as Error).message
        }`,
      );
      await this.recordFoodCreditFailure({
        entityId: userId,
        userId,
        attendanceDate,
        source: 'LEAVE_DECISION',
        changedBy: actionBy,
        error,
      });
    }
  }

  private async findPayrollStatusForMonth(
    userId: string,
    calendarDate: Date,
  ): Promise<string | null> {
    const [payroll] = await this.dataSource.query(
      `SELECT status FROM payroll
       WHERE "userId" = $1 AND month = $2 AND year = $3
         AND status <> 'CANCELLED' AND "deletedAt" IS NULL
       LIMIT 1`,
      [userId, calendarDate.getMonth() + 1, calendarDate.getFullYear()],
    );
    return payroll?.status ?? null;
  }

  /**
   * Applies the driver list an engineer submitted, if he submitted one.
   *
   * `undefined` means "the client said nothing about drivers" and leaves existing pairings alone;
   * an empty array means "I have no drivers today" and releases them. Collapsing those two into
   * one would make every check-in from an older app build silently drop the engineer's pairings.
   */
  private async syncDriverClaims(
    engineerId: string,
    workDate: Date | string,
    driverIds: string[] | undefined,
    entityManager: EntityManager,
  ): Promise<string[]> {
    if (driverIds === undefined) {
      return [];
    }

    const { claimed, released } = await this.driverAssignmentService.syncClaims({
      engineerId,
      workDate,
      driverIds,
      actor: engineerId,
      entityManager,
    });

    return [...claimed, ...released];
  }

  /**
   * Re-routes the allowance for a set of drivers, one at a time so a failure on one does not
   * abandon the rest. Runs after the engineer's own attendance has been written, because the
   * pairing only resolves once his day counts as worked.
   */
  private async reRouteDrivers(
    driverIds: string[],
    workDate: Date | string,
    actor: string,
  ): Promise<void> {
    for (const driverId of driverIds) {
      try {
        const outcome = await this.reRouteDriverAllowance(driverId, workDate, actor);
        this.logger.log(`[driver-pairing] driver ${driverId} on ${workDate}: ${outcome}`);
      } catch (error) {
        this.logger.error(
          `[driver-pairing] Failed to re-route allowance for driver ${driverId}: ${
            (error as Error).message
          }`,
        );
      }
    }
  }

  /**
   * The drivers paired with this person for the day, in the shape the API returns them. Empty for
   * anyone who is not an engineer holding drivers, which is most people.
   */
  private async loadDriversForDay(
    engineerId: string,
    workDate: Date | string,
  ): Promise<Array<{ id: string; firstName: string; lastName: string; employeeId: string }>> {
    const map = await this.driverAssignmentService.loadDriversFor([{ engineerId, workDate }]);
    return map.get(this.driverAssignmentService.driverMapKey(engineerId, workDate)) ?? [];
  }

  /** Every driver this engineer holds for the day — the set affected when his own day changes. */
  private async driversHeldBy(engineerId: string, workDate: Date | string): Promise<string[]> {
    const rows = await this.driverAssignmentService.findByEngineer(engineerId, workDate);
    return rows.map((row) => row.driverId);
  }

  /**
   * A driver whose day becomes non-working (absent / leave / holiday) cannot also have been out
   * with an engineer, so the pairing where **he is the driver** has to be dealt with.
   *
   * This is the mirror of `releaseHeldPairings`, which only ever handled the other direction —
   * an engineer going non-working gives up the drivers he holds. Without this a driver could be
   * marked absent while still appearing in his engineer's snapshot, with his own snapshot emptied.
   *
   * Two modes, because the two kinds of caller need opposite things:
   *
   * - `'throw'` for manual paths (regularize / force / reject). The engineer stated the driver was
   *   with him and an admin is now saying he was absent — that is a contradiction between two
   *   people's records, and silently overriding either one hides it. The error names the engineer
   *   so the fix is obvious.
   * - `'release'` for the crons. There is no human in the loop to answer an error, and a cron that
   *   threw would abort the rest of its batch, so it unlinks and lets the allowance re-route.
   *
   * Returns the drivers whose pairing changed, for the caller to re-route.
   *
   * `errorTemplate` lets the delete path word the same refusal in its own terms; every other
   * caller is restatusing the day and takes the default.
   */
  private async handleOwnPairingForNonWorkingDay(
    userId: string,
    workDate: Date | string,
    status: AttendanceStatus | string,
    actor: string,
    mode: 'throw' | 'release',
    entityManager?: EntityManager,
    errorTemplate: string = ATTENDANCE_ERRORS.DRIVER_LINKED_CANNOT_MARK_NON_WORKING,
  ): Promise<string[]> {
    const holder = await this.driverAssignmentService.findHolder(userId, workDate, entityManager);
    if (!holder) {
      return [];
    }

    if (mode === 'throw') {
      const subject = await this.userService.findOne({ id: userId });
      throw new BadRequestException(
        errorTemplate
          .replace(
            '{driver}',
            subject ? `${subject.firstName} ${subject.lastName}`.trim() : 'This user',
          )
          .replace('{engineer}', holder.engineerName)
          .replace(
            '{date}',
            this.formatLocalYyyyMmDd(this.normalizeAttendanceCalendarDate(workDate)),
          )
          .replace('{status}', String(status).toLowerCase()),
      );
    }

    await this.driverAssignmentService.release(userId, workDate, actor, entityManager);
    this.logger.log(
      `[driver-pairing] released ${userId} from ${holder.engineerId} on ${workDate} — day became ${status}`,
    );
    return [userId];
  }

  /**
   * Cron entry point for the same problem the manual paths refuse.
   *
   * The end-of-day cron marks anyone who never checked in as absent, and that can include a driver
   * an engineer had claimed. A cron cannot surface an error to anyone and throwing would abandon
   * the rest of its batch, so here the pairing is unlinked and the allowance re-routed instead.
   *
   * Deliberately public: the cron writes attendance through a plain repository update and so
   * bypasses every pairing path in this service.
   *
   * Only unlinks — it does NOT re-route. The end-of-day cron wraps its whole batch in one
   * transaction, and re-routing reads on its own connection, so it would not see the absent status
   * yet (the same isolation trap that produced the regularize bug). The cron collects the returned
   * ids and calls `reRouteReleasedDrivers` once the transaction has committed.
   */
  async releaseOwnPairingForSystemNonWorkingDay(
    userId: string,
    workDate: Date | string,
    status: AttendanceStatus | string,
    entityManager?: EntityManager,
  ): Promise<string[]> {
    return this.handleOwnPairingForNonWorkingDay(
      userId,
      workDate,
      status,
      SYSTEM_USER_ID,
      'release',
      entityManager,
    );
  }

  /** Companion to the above, to be called by the cron after its transaction has committed. */
  async reRouteReleasedDrivers(driverIds: string[], workDate: Date | string): Promise<void> {
    if (!driverIds.length) {
      return;
    }
    await this.reRouteDrivers(driverIds, workDate, SYSTEM_USER_ID);
  }

  /**
   * Gives up every pairing this person holds for the day, because their own day no longer counts
   * as worked — they cannot have had a driver with them.
   *
   * Releasing rather than merely letting the pairing stop resolving matters: a stale claim would
   * still occupy the unique index and block the engineer the driver *was* actually with from
   * claiming him. Returns the drivers freed, so their allowance can be re-routed.
   */
  private async releaseHeldPairings(
    engineerId: string,
    workDate: Date | string,
    actor: string,
    entityManager?: EntityManager,
  ): Promise<string[]> {
    const held = await this.driversHeldBy(engineerId, workDate);
    for (const driverId of held) {
      await this.driverAssignmentService.release(driverId, workDate, actor, entityManager);
    }
    return held;
  }

  private async sanitizeAssignmentSnapshot(
    userId: string,
    snapshot: AttendanceEntity['assignmentSnapshot'] | undefined,
    attendanceDate?: Date | string,
  ): Promise<AttendanceEntity['assignmentSnapshot'] | undefined> {
    // Whatever the client sent for assignedEngineer is discarded unconditionally — the pairing is
    // now owned by driver_day_assignments, stated by the engineer at his own check-in. Dropping it
    // for everyone (rather than only for non-drivers) is what lets an older mobile build keep
    // sending the field without corrupting anything, so the app and the API can deploy separately.
    const base = { ...(snapshot ?? {}) } as Record<string, unknown>;
    delete base.assignedEngineer;
    // An instruction, not stored data: it has already been turned into pairing rows, and keeping a
    // copy on the attendance row would be a second version of the truth that can drift.
    delete base.assignedDrivers;
    // The project is resolved from the allocation on every read, so a stored copy could only ever
    // disagree with it. Company and contractors follow from the project and are no longer returned
    // at all. Dropped here rather than rejected, so an older mobile build that still sends them
    // keeps working — the app and the API can deploy separately.
    delete base.site;
    delete base.company;
    delete base.contractors;
    // Same for the vehicle: the office records the handover, so attendance reads it from there
    // rather than from whatever the driver picked in the app. A wrong pick used to stay wrong on
    // that day's record for ever.
    delete base.vehicle;

    // `snapshot` is returned untouched rather than as an empty object so that "the client said
    // nothing" stays distinguishable from "the client sent an empty snapshot" downstream.
    const asStored = () =>
      snapshot === undefined && Object.keys(base).length === 0
        ? snapshot
        : (base as AttendanceEntity['assignmentSnapshot']);

    if (!attendanceDate) {
      return asStored();
    }

    const context = await this.driverAssignmentService.resolveAssignmentContext(
      userId,
      attendanceDate,
    );

    // Null is the normal outcome for a non-driver, or a driver nobody claimed that day: the
    // allowance simply stays with them.
    if (!context?.engineer) {
      return asStored();
    }

    // Enriched after the merge, not before: a driver inherits `contractors` from his engineer's
    // row, and rows written before enrichment existed carry only id and name. Doing it last means
    return this.applyEngineerContext(base, context);
  }

  /**
   * Merges the engineer's day context onto a driver's snapshot.
   *
   * Only the engineer is inherited now. Site, company and contractors used to be inherited too,
   * on the reasoning that a driver is wherever his engineer was — but the project is resolved from
   * the driver's own allocation on every read, so copying the engineer's here would put a second,
   * staler answer in the row and undo the strip that just happened.
   *
   * The vehicle has just joined them: it is read from the handover events for the day, so a copy
   * taken off the engineer's row could only disagree with it.
   */
  private applyEngineerContext(
    base: Record<string, unknown>,
    context: DriverAssignmentContext,
  ): AttendanceEntity['assignmentSnapshot'] {
    return {
      ...base,
      assignedEngineer: context.engineer ?? undefined,
    } as AttendanceEntity['assignmentSnapshot'];
  }

  /**
   * Check if a user has the DRIVER role
   */
  private async checkUserHasDriverRole(userId: string): Promise<boolean> {
    const result = await this.dataSource.query(
      `SELECT 1 FROM user_roles ur
       INNER JOIN roles r ON r.id = ur."roleId"
       WHERE ur."userId" = $1 AND r.name = $2 AND ur."deletedAt" IS NULL AND r."deletedAt" IS NULL
       LIMIT 1`,
      [userId, Roles.DRIVER],
    );
    return result && result.length > 0;
  }

  /**
   * Credit food expense for an approved attendance.
   * For drivers: credits to assigned engineer if available, else to driver (fallback).
   * For non-drivers: credits to the user themselves.
   */
  private async creditFoodExpenseForAttendance(
    userId: string,
    attendanceDate: Date | string,
    approvalBy: string,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ): Promise<void> {
    const calendarDate = this.normalizeAttendanceCalendarDate(attendanceDate);
    const dateStr = this.formatLocalYyyyMmDd(calendarDate);

    // The food allowance is the attendance owner's (e.g. the driver's)
    const dailyFoodAllowance = this.calculateDailyFoodAllowance(
      await this.getMonthlyFoodAllowance(userId, dateStr),
      calendarDate,
    );

    if (dailyFoodAllowance <= 0) {
      return;
    }

    // Resolve who gets the food credit (engineer for drivers, self for others)
    const recipientUserId = await this.resolveFoodCreditRecipient(userId, assignmentSnapshot);
    const isRedirected = recipientUserId !== userId;
    const refDate = (id: string) => id.replace('{userId}', userId).replace('{date}', dateStr);

    if (!isRedirected) {
      // Non-driver, or driver with no assigned engineer → single DEBIT kept by the owner.
      await this.expenseTrackerService.createSystemExpense({
        userId,
        category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
        amount: dailyFoodAllowance,
        description: `Daily food allowance of ₹${dailyFoodAllowance} for your attendance on ${dateStr}.`,
        createdBy: approvalBy,
        referenceId: refDate(FOOD_EXPENSE_CONSTANTS.REFERENCE_ID),
        referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
        expenseDate: calendarDate,
        approvalAt: new Date(),
        transactionType: TransactionType.DEBIT,
      });
      this.logger.log(
        `Credited food expense ₹${dailyFoodAllowance} to user ${userId} (self) on ${dateStr}`,
      );
      this.sendFoodExpenseCreditedNotification(userId, dailyFoodAllowance, dateStr);
      return;
    }

    // Driver → assigned engineer. The engineer actually receives the money (DEBIT). The driver
    // gets an informational net-ZERO pair (earned DEBIT + redirect CREDIT) so they can see the
    // amount and who it went to, without any balance impact.
    const [driver, engineer] = await Promise.all([
      this.userService.findOne({ id: userId }),
      this.userService.findOne({ id: recipientUserId }),
    ]);
    const driverLabel = this.personLabel(driver, 'the driver');
    const engineerLabel = this.personLabel(engineer, 'your assigned engineer');

    // Row A — driver earned (DEBIT +X)
    await this.expenseTrackerService.createSystemExpense({
      userId,
      category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
      amount: dailyFoodAllowance,
      description: `Daily food allowance of ₹${dailyFoodAllowance} earned for your attendance on ${dateStr}.`,
      createdBy: approvalBy,
      referenceId: refDate(FOOD_EXPENSE_CONSTANTS.DRIVER_EARN_REFERENCE_ID),
      referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
      expenseDate: calendarDate,
      approvalAt: new Date(),
      transactionType: TransactionType.DEBIT,
    });

    // Row B — driver redirect out (CREDIT +X) → nets the driver to ₹0
    await this.expenseTrackerService.createSystemExpense({
      userId,
      category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
      amount: dailyFoodAllowance,
      description: `Your food allowance of ₹${dailyFoodAllowance} for ${dateStr} was credited to your assigned engineer ${engineerLabel}. Net effect to you is ₹0 — this entry is for your information.`,
      createdBy: approvalBy,
      referenceId: refDate(FOOD_EXPENSE_CONSTANTS.DRIVER_REDIRECT_REFERENCE_ID),
      referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
      expenseDate: calendarDate,
      approvalAt: new Date(),
      transactionType: TransactionType.CREDIT,
    });

    // Row C — engineer received on behalf of driver (DEBIT +X); keeps the existing key
    await this.expenseTrackerService.createSystemExpense({
      userId: recipientUserId,
      category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
      amount: dailyFoodAllowance,
      description: `Food allowance of ₹${dailyFoodAllowance} for ${dateStr}, received on behalf of driver ${driverLabel} assigned to you.`,
      createdBy: approvalBy,
      referenceId: refDate(FOOD_EXPENSE_CONSTANTS.REFERENCE_ID),
      referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
      expenseDate: calendarDate,
      approvalAt: new Date(),
      transactionType: TransactionType.DEBIT,
    });

    this.logger.log(
      `Credited food expense ₹${dailyFoodAllowance} for driver ${userId} → engineer ${recipientUserId} on ${dateStr} (driver net ₹0)`,
    );

    // Notify the engineer (received on behalf of driver) and the driver (redirected out).
    this.sendFoodExpenseCreditedNotification(recipientUserId, dailyFoodAllowance, dateStr, userId);
    this.sendDriverFoodRedirectNotification(userId, dailyFoodAllowance, dateStr, recipientUserId);
  }

  /** "First Last (EMP-ID)" label for descriptions; falls back when the user isn't found. */
  private personLabel(
    user: { firstName?: string; lastName?: string; employeeId?: string } | null | undefined,
    fallback: string,
  ): string {
    if (!user) return fallback;
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    if (!name) return fallback;
    return user.employeeId ? `${name} (${user.employeeId})` : name;
  }

  private async sendFoodExpenseCreditedNotification(
    recipientUserId: string,
    amount: number,
    dateStr: string,
    onBehalfOfUserId?: string,
  ) {
    try {
      const recipient = await this.userService.findOne({ id: recipientUserId });
      if (!recipient) return;

      let creditedFor: string | undefined;
      if (onBehalfOfUserId) {
        // Food credited to engineer on behalf of driver
        const driver = await this.userService.findOne({ id: onBehalfOfUserId });
        if (driver) {
          creditedFor = `${driver.firstName} ${driver.lastName}`;
        }
      }
      void this.notificationService.notify({
        userIds: [recipient.id],
        ...NotificationEvents.foodAllowanceCredited({
          amount,
          date: this.formatDateForEmail(new Date(dateStr)),
          forName: creditedFor,
        }),
      });

      const whatsappNumber = recipient.whatsappNumber || recipient.contactNumber;
      if (!recipient.whatsappOptIn || !whatsappNumber) return;

      await this.whatsAppService.sendFoodExpenseCredited(
        whatsappNumber,
        {
          employeeName: `${recipient.firstName} ${recipient.lastName}`,
          amount: amount.toString(),
          date: this.formatDateForEmail(new Date(dateStr)),
          creditedFor,
        },
        { recipientId: recipient.id },
      );
    } catch (error) {
      Logger.error('Failed to send food expense credited WhatsApp notification:', error);
    }
  }

  /**
   * Notify a driver that their food allowance for the day was credited to their assigned
   * engineer (net ₹0 to the driver). Best-effort; gated by the driver's WhatsApp opt-in.
   */
  private async sendDriverFoodRedirectNotification(
    driverUserId: string,
    amount: number,
    dateStr: string,
    engineerUserId: string,
  ) {
    try {
      const driver = await this.userService.findOne({ id: driverUserId });
      if (!driver) return;

      const engineer = await this.userService.findOne({ id: engineerUserId });
      const engineerName = engineer
        ? `${engineer.firstName} ${engineer.lastName}`
        : 'your assigned engineer';
      void this.notificationService.notify({
        userIds: [driver.id],
        ...NotificationEvents.driverFoodRedirected({
          amount,
          date: this.formatDateForEmail(new Date(dateStr)),
          engineerName,
        }),
      });

      const whatsappNumber = driver.whatsappNumber || driver.contactNumber;
      if (!driver.whatsappOptIn || !whatsappNumber) return;

      await this.whatsAppService.sendDriverFoodCreditedToEngineer(
        whatsappNumber,
        {
          driverName: `${driver.firstName} ${driver.lastName}`,
          amount: amount.toString(),
          date: this.formatDateForEmail(new Date(dateStr)),
          engineerName,
        },
        { recipientId: driver.id },
      );
    } catch (error) {
      Logger.error('Failed to send driver food redirect WhatsApp notification:', error);
    }
  }

  /**
   * Reverse food expense when attendance is rejected after being approved.
   * Uses the same driver→engineer resolution to reverse from the correct recipient.
   */
  private async reverseFoodExpenseForAttendance(
    userId: string,
    attendanceDate: Date | string,
    approvalBy: string,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ): Promise<void> {
    const calendarDate = this.normalizeAttendanceCalendarDate(attendanceDate);
    const dateStr = this.formatLocalYyyyMmDd(calendarDate);

    const dailyFoodAllowance = this.calculateDailyFoodAllowance(
      await this.getMonthlyFoodAllowance(userId, dateStr),
      calendarDate,
    );

    if (dailyFoodAllowance <= 0) {
      return;
    }

    // Resolve recipient (must match who received the original credit)
    const recipientUserId = await this.resolveFoodCreditRecipient(userId, assignmentSnapshot);
    const isRedirected = recipientUserId !== userId;
    const refDate = (id: string) => id.replace('{userId}', userId).replace('{date}', dateStr);

    if (!isRedirected) {
      // Reverse the single self DEBIT.
      await this.expenseTrackerService.createSystemExpense({
        userId,
        category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
        amount: -dailyFoodAllowance,
        description: FOOD_EXPENSE_CONSTANTS.REVERSAL_DESCRIPTION.replace('{date}', dateStr),
        createdBy: approvalBy,
        referenceId: refDate(FOOD_EXPENSE_CONSTANTS.REVERSAL_REFERENCE_ID),
        referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
        expenseDate: calendarDate,
        approvalAt: new Date(),
        transactionType: TransactionType.DEBIT,
      });
      this.logger.log(
        `Reversed food expense ₹${dailyFoodAllowance} for user ${userId} (self) on ${dateStr}`,
      );
      return;
    }

    // Driver → engineer: reverse all three rows (engineer DEBIT, driver earned DEBIT,
    // driver redirect CREDIT). Driver stays net ₹0, engineer returns to 0.
    // Engineer DEBIT reversal (−X)
    await this.expenseTrackerService.createSystemExpense({
      userId: recipientUserId,
      category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
      amount: -dailyFoodAllowance,
      description: `Reversal: food allowance for ${dateStr} received on behalf of driver (attendance rejected)`,
      createdBy: approvalBy,
      referenceId: refDate(FOOD_EXPENSE_CONSTANTS.REVERSAL_REFERENCE_ID),
      referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
      expenseDate: calendarDate,
      approvalAt: new Date(),
      transactionType: TransactionType.DEBIT,
    });
    // Driver earned DEBIT reversal (−X)
    await this.expenseTrackerService.createSystemExpense({
      userId,
      category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
      amount: -dailyFoodAllowance,
      description: `Reversal: food allowance earned for ${dateStr} (attendance rejected)`,
      createdBy: approvalBy,
      referenceId: refDate(FOOD_EXPENSE_CONSTANTS.REVERSAL_DRIVER_EARN_REFERENCE_ID),
      referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
      expenseDate: calendarDate,
      approvalAt: new Date(),
      transactionType: TransactionType.DEBIT,
    });
    // Driver redirect CREDIT reversal (−X)
    await this.expenseTrackerService.createSystemExpense({
      userId,
      category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
      amount: -dailyFoodAllowance,
      description: `Reversal: food allowance redirect for ${dateStr} (attendance rejected)`,
      createdBy: approvalBy,
      referenceId: refDate(FOOD_EXPENSE_CONSTANTS.REVERSAL_DRIVER_REDIRECT_REFERENCE_ID),
      referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
      expenseDate: calendarDate,
      approvalAt: new Date(),
      transactionType: TransactionType.CREDIT,
    });

    this.logger.log(
      `Reversed food expense ₹${dailyFoodAllowance} for driver ${userId} → engineer ${recipientUserId} on ${dateStr}`,
    );
  }

  async creditFoodExpenseForAutoApproval(
    userId: string,
    attendanceDate: Date | string,
    status: string,
    assignmentSnapshot?: AttendanceEntity['assignmentSnapshot'],
  ): Promise<void> {
    const workingStatuses = [
      AttendanceStatus.CHECKED_OUT,
      AttendanceStatus.HALF_DAY,
      AttendanceStatus.PRESENT,
      AttendanceStatus.APPROVAL_PENDING,
    ];

    if (!workingStatuses.includes(status as AttendanceStatus)) {
      return;
    }

    await this.creditFoodExpenseForAttendance(userId, attendanceDate, 'SYSTEM', assignmentSnapshot);
  }

  /**
   * Monthly food allowance of the employee: their own amount if set, else the food_allowance
   * configuration version in force on the date. Only employees with a salary structure get it.
   */
  private async getMonthlyFoodAllowance(userId: string, dateStr: string): Promise<number> {
    const salaryStructure = await this.getSalaryStructureForUser(userId);
    if (!salaryStructure) return 0;

    // 1. Check effective history for the exact attendance date (accurate even after a mid-month change)
    const historyAmount = await this.salaryStructureService.getFoodAllowanceOnDate(userId, dateStr);
    if (historyAmount !== null) {
      return historyAmount;
    }

    // 2. No custom row for this date → fall back to the company config that was in force that day
    const { query, params } = buildConfigVersionOnDateQuery(
      CONFIGURATION_KEYS.FOOD_ALLOWANCE,
      dateStr,
    );
    const [setting] = await this.dataSource.query(query, params);
    return Number(setting?.value ?? 0) || 0;
  }

  private async getSalaryStructureForUser(userId: string) {
    try {
      return await this.salaryStructureService.findActiveByUserId(userId);
    } catch {
      return null;
    }
  }

  private calculateDailyFoodAllowance(monthlyFoodAllowance: number, date: Date): number {
    const year = date.getFullYear();
    const month = date.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const dailyAmount = monthlyFoodAllowance / daysInMonth;
    return Math.round(dailyAmount * 100) / 100;
  }

  /**
   * Revert leave, credit back leave balance, and mark attendance as present
   * Used when regularizing from LEAVE to PRESENT status
   */
  private async revertLeaveAndMarkPresent(
    userId: string,
    attendanceDate: Date,
    attendanceId: string,
    checkInTimeUTC: Date,
    checkOutTimeUTC: Date,
    notes: string,
    attendanceType: string,
    entrySourceType: string,
    shiftConfigId: string,
    entityManager: EntityManager,
    actorId: string = userId,
  ): Promise<void> {
    // Find the leave application for this date
    const leaveApplication = await this.findLeaveApplicationForDate(userId, attendanceDate);

    if (leaveApplication) {
      // Credit back 1 day to leave balance (decrement consumed)
      await this.leaveLedgerService.reverseLeaveDay({
        leaveApplicationId: leaveApplication.id,
        cause: LEAVE_REVERSAL_CAUSES.REGULARIZED_PRESENT,
        createdBy: actorId,
        entityManager,
        leaveDate: this.dateTimeService.toDateString(attendanceDate),
      });

      this.logger.log(
        `Credited back 1 day of ${
          leaveApplication.leaveCategory
        } leave for user ${userId} on ${this.dateTimeService.toDateString(attendanceDate)}`,
      );

      // If it's a single-day leave, update the leave application status
      const fromDate = new Date(leaveApplication.fromDate);
      const toDate = new Date(leaveApplication.toDate);
      const isSingleDayLeave = fromDate.toDateString() === toDate.toDateString();

      if (isSingleDayLeave) {
        const dateStr = this.dateTimeService.toDateString(attendanceDate);
        // Cancel the entire leave application
        await this.leaveApplicationsService.update(
          { id: leaveApplication.id },
          {
            approvalStatus: LeaveApprovalStatus.CANCELLED,
            approvalReason: LEAVE_REGULARIZATION_CONSTANTS.LEAVE_CANCELLED_REASON_PRESENT.replace(
              '{date}',
              dateStr,
            ),
            approvalBy: actorId,
            approvalAt: new Date(),
            updatedBy: actorId,
          },
          entityManager,
        );
        this.logger.log(`Cancelled single-day leave application ${leaveApplication.id}`);
      } else {
        // For multi-day leave, just log (we still credited back 1 day)
        this.logger.log(
          `Multi-day leave application ${leaveApplication.id} - credited back 1 day but leave application not cancelled`,
        );
      }
    } else {
      this.logger.warn(
        `No leave application found for user ${userId} on ${this.dateTimeService.toDateString(
          attendanceDate,
        )}`,
      );
    }

    // Deactivate old attendance record
    await this.attendanceRepository.update(
      { id: attendanceId },
      {
        isActive: false,
        updatedBy: actorId,
      },
      entityManager,
    );

    // Create new attendance record as PRESENT
    const dateStr = this.dateTimeService.toDateString(attendanceDate);
    await this.attendanceRepository.create(
      {
        userId,
        attendanceDate,
        checkInTime: checkInTimeUTC,
        checkOutTime: checkOutTimeUTC,
        status: AttendanceStatus.PRESENT,
        notes:
          notes ||
          LEAVE_REGULARIZATION_CONSTANTS.REGULARIZATION_NOTES_PRESENT.replace('{date}', dateStr),
        attendanceType,
        entrySourceType,
        approvalStatus: ApprovalStatus.APPROVED,
        approvalBy: actorId,
        approvalAt: new Date(),
        approvalComment: DEFAULT_APPROVAL_COMMENT.PRESENT,
        regularizedBy: actorId,
        shiftConfigId,
        isActive: true,
        createdBy: actorId,
        updatedBy: actorId,
      },
      entityManager,
    );
  }

  /**
   * Revert leave, credit back leave balance, and mark attendance as absent
   * Used when regularizing from LEAVE to ABSENT status
   */
  private async revertLeaveAndMarkAbsent(
    userId: string,
    attendanceDate: Date,
    attendanceId: string,
    notes: string,
    attendanceType: string,
    entrySourceType: string,
    shiftConfigId: string,
    entityManager: EntityManager,
    actorId: string = userId,
  ): Promise<void> {
    // Find the leave application for this date
    const leaveApplication = await this.findLeaveApplicationForDate(userId, attendanceDate);

    if (leaveApplication) {
      const dateStr = this.dateTimeService.toDateString(attendanceDate);

      // Credit back 1 day to leave balance (decrement consumed)
      await this.leaveLedgerService.reverseLeaveDay({
        leaveApplicationId: leaveApplication.id,
        cause: LEAVE_REVERSAL_CAUSES.REGULARIZED_ABSENT,
        createdBy: actorId,
        entityManager,
        leaveDate: dateStr,
      });

      this.logger.log(
        `Credited back 1 day of ${leaveApplication.leaveCategory} leave for user ${userId} on ${dateStr}`,
      );

      // If it's a single-day leave, update the leave application status
      const fromDate = new Date(leaveApplication.fromDate);
      const toDate = new Date(leaveApplication.toDate);
      const isSingleDayLeave = fromDate.toDateString() === toDate.toDateString();

      if (isSingleDayLeave) {
        // Cancel the entire leave application
        await this.leaveApplicationsService.update(
          { id: leaveApplication.id },
          {
            approvalStatus: LeaveApprovalStatus.CANCELLED,
            approvalReason: LEAVE_REGULARIZATION_CONSTANTS.LEAVE_CANCELLED_REASON_ABSENT.replace(
              '{date}',
              dateStr,
            ),
            approvalBy: actorId,
            approvalAt: new Date(),
            updatedBy: actorId,
          },
          entityManager,
        );
        this.logger.log(`Cancelled single-day leave application ${leaveApplication.id}`);
      } else {
        this.logger.log(
          `Multi-day leave application ${leaveApplication.id} - credited back 1 day but leave application not cancelled`,
        );
      }
    } else {
      this.logger.warn(
        `No leave application found for user ${userId} on ${this.dateTimeService.toDateString(
          attendanceDate,
        )}`,
      );
    }

    // Deactivate old attendance record
    await this.attendanceRepository.update(
      { id: attendanceId },
      {
        isActive: false,
        updatedBy: actorId,
      },
      entityManager,
    );

    // Create new attendance record as ABSENT
    const dateStr = this.dateTimeService.toDateString(attendanceDate);
    await this.attendanceRepository.create(
      {
        userId,
        attendanceDate,
        status: AttendanceStatus.ABSENT,
        notes:
          notes ||
          LEAVE_REGULARIZATION_CONSTANTS.REGULARIZATION_NOTES_ABSENT.replace('{date}', dateStr),
        attendanceType,
        entrySourceType,
        approvalStatus: ApprovalStatus.APPROVED,
        approvalBy: actorId,
        approvalAt: new Date(),
        approvalComment: DEFAULT_APPROVAL_COMMENT.ABSENT,
        regularizedBy: actorId,
        shiftConfigId,
        isActive: true,
        createdBy: actorId,
        updatedBy: actorId,
      },
      entityManager,
    );
  }

  /**
   * Revert leave, credit back leave balance, and mark attendance as holiday
   * Used when regularizing from LEAVE to HOLIDAY status
   */
  private async revertLeaveAndMarkHoliday(
    userId: string,
    attendanceDate: Date,
    attendanceId: string,
    notes: string,
    attendanceType: string,
    entrySourceType: string,
    shiftConfigId: string,
    entityManager: EntityManager,
    actorId: string = userId,
  ): Promise<void> {
    // Find the leave application for this date
    const leaveApplication = await this.findLeaveApplicationForDate(userId, attendanceDate);

    if (leaveApplication) {
      const dateStr = this.dateTimeService.toDateString(attendanceDate);

      // Credit back 1 day to leave balance (decrement consumed)
      await this.leaveLedgerService.reverseLeaveDay({
        leaveApplicationId: leaveApplication.id,
        cause: LEAVE_REVERSAL_CAUSES.REGULARIZED_HOLIDAY,
        createdBy: actorId,
        entityManager,
        leaveDate: dateStr,
      });

      this.logger.log(
        `Credited back 1 day of ${leaveApplication.leaveCategory} leave for user ${userId} on ${dateStr}`,
      );

      // If it's a single-day leave, update the leave application status
      const fromDate = new Date(leaveApplication.fromDate);
      const toDate = new Date(leaveApplication.toDate);
      const isSingleDayLeave = fromDate.toDateString() === toDate.toDateString();

      if (isSingleDayLeave) {
        // Cancel the entire leave application
        await this.leaveApplicationsService.update(
          { id: leaveApplication.id },
          {
            approvalStatus: LeaveApprovalStatus.CANCELLED,
            approvalReason: LEAVE_REGULARIZATION_CONSTANTS.LEAVE_CANCELLED_REASON_HOLIDAY.replace(
              '{date}',
              dateStr,
            ),
            approvalBy: actorId,
            approvalAt: new Date(),
            updatedBy: actorId,
          },
          entityManager,
        );
        this.logger.log(`Cancelled single-day leave application ${leaveApplication.id}`);
      } else {
        this.logger.log(
          `Multi-day leave application ${leaveApplication.id} - credited back 1 day but leave application not cancelled`,
        );
      }
    } else {
      this.logger.warn(
        `No leave application found for user ${userId} on ${this.dateTimeService.toDateString(
          attendanceDate,
        )}`,
      );
    }

    // Deactivate old attendance record
    await this.attendanceRepository.update(
      { id: attendanceId },
      {
        isActive: false,
        updatedBy: actorId,
      },
      entityManager,
    );

    // Create new attendance record as HOLIDAY
    const dateStr = this.dateTimeService.toDateString(attendanceDate);
    await this.attendanceRepository.create(
      {
        userId,
        attendanceDate,
        status: AttendanceStatus.HOLIDAY,
        notes:
          notes ||
          LEAVE_REGULARIZATION_CONSTANTS.REGULARIZATION_NOTES_HOLIDAY.replace('{date}', dateStr),
        attendanceType,
        entrySourceType,
        approvalStatus: ApprovalStatus.APPROVED,
        approvalBy: actorId,
        approvalAt: new Date(),
        approvalComment: DEFAULT_APPROVAL_COMMENT.HOLIDAY,
        regularizedBy: actorId,
        shiftConfigId,
        isActive: true,
        createdBy: actorId,
        updatedBy: actorId,
      },
      entityManager,
    );
  }

  /**
   * Force leave - debit leave balance and mark attendance as leave
   * Used when regularizing to LEAVE status from other statuses
   */
  private async forceLeaveAndDebitBalance(
    userId: string,
    attendanceDate: Date,
    attendanceId: string,
    previousStatus: AttendanceStatus,
    leaveCategory: string,
    notes: string,
    attendanceType: string,
    entrySourceType: string,
    shiftConfigId: string,
    entityManager: EntityManager,
    actorId: string = userId,
  ): Promise<void> {
    const dateStr = this.dateTimeService.toDateString(attendanceDate);
    const financialYear = this.utilityService.getFinancialYear(attendanceDate);

    // If a leave application already exists for this date, its balance was debited when it was
    // applied — pending or approved. A pending one is approved here, since the admin has just
    // decided the day is leave; creating a second application would debit the day twice.
    const existingLeaveApplication = await this.findLeaveApplicationForDate(userId, attendanceDate);
    if (existingLeaveApplication?.approvalStatus === LeaveApprovalStatus.PENDING) {
      await this.leaveApplicationsService.update(
        { id: existingLeaveApplication.id },
        {
          approvalStatus: LeaveApprovalStatus.APPROVED,
          approvalReason: LEAVE_REGULARIZATION_CONSTANTS.FORCE_LEAVE_REASON.replace(
            '{date}',
            dateStr,
          ),
          approvalBy: actorId,
          approvalAt: new Date(),
          updatedBy: actorId,
        },
        entityManager,
      );
    }
    if (existingLeaveApplication) {
      this.logger.log(
        `Leave application already exists for user ${userId} on ${dateStr} — skipping balance debit and application creation`,
      );
    } else {
      // Check if user has leave balance for this category
      const leaveBalance = await this.leaveBalancesService.findOne({
        where: {
          userId,
          leaveCategory,
          financialYear,
        },
      });

      if (!leaveBalance) {
        throw new BadRequestException(
          `No leave balance found for category "${leaveCategory}" in financial year ${financialYear}`,
        );
      }

      const availableBalance =
        parseFloat(leaveBalance.totalAllocated) - parseFloat(leaveBalance.consumed);
      if (availableBalance < 1) {
        throw new BadRequestException(
          `Insufficient leave balance for "${leaveCategory}". Available: ${availableBalance.toFixed(
            2,
          )} days`,
        );
      }

      // Create a forced leave application record, then debit its day in the ledger
      const forcedApplication = await this.leaveApplicationsService.create(
        {
          userId,
          leaveConfigId: leaveBalance.leaveConfigId,
          leaveType: LeaveType.FULL_DAY,
          leaveCategory,
          entrySourceType,
          leaveApplicationType: LeaveApplicationType.FORCED,
          fromDate: attendanceDate,
          toDate: attendanceDate,
          reason: LEAVE_REGULARIZATION_CONSTANTS.FORCE_LEAVE_REASON.replace('{date}', dateStr),
          approvalStatus: LeaveApprovalStatus.APPROVED,
          approvalBy: actorId,
          approvalAt: new Date(),
          approvalReason: LEAVE_REGULARIZATION_CONSTANTS.FORCE_LEAVE_REASON.replace(
            '{date}',
            dateStr,
          ),
          createdBy: actorId,
        },
        entityManager,
      );

      await this.leaveLedgerService.debitLeaveDay(
        {
          userId,
          leaveCategory,
          financialYear,
          leaveApplicationId: forcedApplication.id,
          leaveDate: dateStr,
          createdBy: actorId,
        },
        entityManager,
      );

      this.logger.log(`Debited 1 day of ${leaveCategory} leave for user ${userId} on ${dateStr}`);
    }

    // Deactivate old attendance record
    await this.attendanceRepository.update(
      { id: attendanceId },
      {
        isActive: false,
        updatedBy: actorId,
      },
      entityManager,
    );

    // Create new attendance record as LEAVE
    await this.attendanceRepository.create(
      {
        userId,
        attendanceDate,
        status: AttendanceStatus.LEAVE,
        notes: notes || LEAVE_REGULARIZATION_CONSTANTS.FORCE_LEAVE_NOTES.replace('{date}', dateStr),
        attendanceType,
        entrySourceType,
        approvalStatus: ApprovalStatus.APPROVED,
        approvalBy: actorId,
        approvalAt: new Date(),
        approvalComment: DEFAULT_APPROVAL_COMMENT.LEAVE,
        regularizedBy: actorId,
        shiftConfigId,
        isActive: true,
        createdBy: actorId,
        updatedBy: actorId,
      },
      entityManager,
    );
  }

  private async cancelLeaveForForceAttendance(
    userId: string,
    attendanceDate: Date,
    cancelledBy: string,
    entityManager: EntityManager,
  ): Promise<void> {
    const leaveApplication = await this.findLeaveApplicationForDate(userId, attendanceDate);
    if (!leaveApplication) return;

    const dateStr = this.dateTimeService.toDateString(attendanceDate);

    // Credit back 1 day to leave balance
    await this.leaveLedgerService.reverseLeaveDay({
      leaveApplicationId: leaveApplication.id,
      cause: LEAVE_REVERSAL_CAUSES.FORCE_ATTENDANCE,
      createdBy: cancelledBy,
      entityManager,
      leaveDate: dateStr,
    });

    this.logger.log(
      `Credited back 1 day of ${leaveApplication.leaveCategory} leave for user ${userId} on ${dateStr} (force attendance applied)`,
    );

    // Cancel the leave application (single-day) or just log for multi-day
    const fromDate = new Date(leaveApplication.fromDate);
    const toDate = new Date(leaveApplication.toDate);
    const isSingleDayLeave = fromDate.toDateString() === toDate.toDateString();

    if (isSingleDayLeave) {
      await this.leaveApplicationsService.update(
        { id: leaveApplication.id },
        {
          approvalStatus: LeaveApprovalStatus.CANCELLED,
          approvalReason: LEAVE_REGULARIZATION_CONSTANTS.LEAVE_CANCELLED_REASON_PRESENT.replace(
            '{date}',
            dateStr,
          ),
          approvalBy: cancelledBy,
          approvalAt: new Date(),
          updatedBy: cancelledBy,
        },
        entityManager,
      );
      this.logger.log(
        `Cancelled leave application ${leaveApplication.id} for user ${userId} on ${dateStr} due to force attendance`,
      );
    } else {
      this.logger.log(
        `Multi-day leave application ${leaveApplication.id} — credited back 1 day for ${dateStr} but application not cancelled (spans multiple days)`,
      );
    }
  }

  private async handleForceLeaveOnAttendance(
    userId: string,
    createdBy: string,
    attendanceDate: Date,
    leaveCategory: string,
    status: AttendanceStatus,
    forceAttendanceReason: string,
    notes: string,
    entrySourceType: string,
    attendanceType: AttendanceType,
    shiftConfigId: string,
    entityManager: EntityManager,
  ): Promise<{ message: string }> {
    const dateStr = this.dateTimeService.toDateString(attendanceDate);
    const financialYear = this.utilityService.getFinancialYear(attendanceDate);
    const isLWP = status === AttendanceStatus.LEAVE_WITHOUT_PAY;

    const leaveReasonLine = LEAVE_REGULARIZATION_CONSTANTS.FORCE_LEAVE_REASON.replace(
      '{date}',
      dateStr,
    );
    const applicationReason = `${(forceAttendanceReason || '').trim()} — ${leaveReasonLine}`;

    const conflictingLeave = await this.leaveApplicationsService.findOne({
      where: {
        userId,
        approvalStatus: In([LeaveApprovalStatus.APPROVED, LeaveApprovalStatus.PENDING]),
        fromDate: LessThanOrEqual(attendanceDate),
        toDate: MoreThanOrEqual(attendanceDate),
      },
    });
    if (conflictingLeave) {
      throw new BadRequestException(ATTENDANCE_ERRORS.FORCE_LEAVE_ALREADY_RECORDED);
    }

    if (!isLWP) {
      // Check leave balance
      const leaveBalance = await this.leaveBalancesService.findOne({
        where: { userId, leaveCategory, financialYear },
      });

      if (!leaveBalance) {
        throw new BadRequestException(
          `No leave balance found for category "${leaveCategory}" in financial year ${financialYear}`,
        );
      }

      const available = parseFloat(leaveBalance.totalAllocated) - parseFloat(leaveBalance.consumed);
      if (available < 1) {
        throw new BadRequestException(
          `Insufficient leave balance for "${leaveCategory}". Available: ${available.toFixed(
            2,
          )} days`,
        );
      }

      // Create a forced leave application record, then debit its day in the ledger
      const forcedApplication = await this.leaveApplicationsService.create(
        {
          userId,
          leaveConfigId: leaveBalance.leaveConfigId,
          leaveType: LeaveType.FULL_DAY,
          leaveCategory,
          entrySourceType,
          leaveApplicationType: LeaveApplicationType.FORCED,
          fromDate: attendanceDate,
          toDate: attendanceDate,
          reason: applicationReason,
          approvalStatus: LeaveApprovalStatus.APPROVED,
          approvalBy: createdBy,
          approvalAt: new Date(),
          approvalReason: leaveReasonLine,
          createdBy,
        },
        entityManager,
      );

      await this.leaveLedgerService.debitLeaveDay(
        {
          userId,
          leaveCategory,
          financialYear,
          leaveApplicationId: forcedApplication.id,
          leaveDate: dateStr,
          createdBy,
        },
        entityManager,
      );

      this.logger.log(
        `Debited 1 day of ${leaveCategory} leave for user ${userId} on ${dateStr} (force attendance)`,
      );
    } else {
      const leaveConfigId = await this.getLeaveCalendarLeaveConfigId();
      await this.leaveApplicationsService.create(
        {
          userId,
          leaveConfigId,
          leaveType: LeaveType.FULL_DAY,
          leaveCategory,
          entrySourceType,
          leaveApplicationType: LeaveApplicationType.FORCED,
          fromDate: attendanceDate,
          toDate: attendanceDate,
          reason: applicationReason,
          approvalStatus: LeaveApprovalStatus.APPROVED,
          approvalBy: createdBy,
          approvalAt: new Date(),
          approvalReason: leaveReasonLine,
          createdBy,
        },
        entityManager,
      );
      this.logger.log(
        `Created LWP leave application for user ${userId} on ${dateStr} (force attendance, no balance debit)`,
      );
    }

    // Create attendance record with LEAVE / LEAVE_WITHOUT_PAY status
    await this.attendanceRepository.create(
      {
        userId,
        attendanceDate,
        status,
        notes: notes || LEAVE_REGULARIZATION_CONSTANTS.FORCE_LEAVE_NOTES.replace('{date}', dateStr),
        attendanceType,
        entrySourceType,
        approvalStatus: ApprovalStatus.APPROVED,
        approvalBy: createdBy,
        approvalAt: new Date(),
        approvalComment: DEFAULT_APPROVAL_COMMENT.FORCED,
        shiftConfigId,
        isActive: true,
        createdBy,
        updatedBy: createdBy,
      },
      entityManager,
    );

    return { message: ATTENDANCE_RESPONSES.FORCE_ATTENDANCE_SUCCESS };
  }

  /**
   * Delete an attendance record and unwind everything it caused: the food allowance already
   * credited, and any leave debited or cancelled on its behalf.
   *
   * Blocked for today (the end-of-day cron would recreate the row as ABSENT), for future dates,
   * and once payroll exists for that month (the payslip is already derived from these days).
   */
  async deleteAttendance(attendanceId: string, deletedBy: string, timezone?: string) {
    const attendance = await this.attendanceRepository.findOne({
      where: { id: attendanceId, deletedAt: IsNull() },
    });
    if (!attendance) {
      throw new NotFoundException(ATTENDANCE_ERRORS.NOT_FOUND);
    }

    const calendarDate = this.normalizeAttendanceCalendarDate(attendance.attendanceDate);
    const dateStr = this.formatLocalYyyyMmDd(calendarDate);

    if (this.dateTimeService.isToday(dateStr, timezone)) {
      throw new BadRequestException(ATTENDANCE_ERRORS.DELETE_SAME_DAY_NOT_ALLOWED);
    }
    if (this.dateTimeService.isFutureDate(dateStr, timezone)) {
      throw new BadRequestException(ATTENDANCE_ERRORS.DELETE_FUTURE_DATE_NOT_ALLOWED);
    }

    await assertPayrollMonthsOpen(this.dataSource, attendance.userId, [dateStr]);

    // The other half of the pairing rule. `releaseHeldPairings` below covers this person as an
    // engineer giving up his drivers; this covers them as a driver somebody else has claimed.
    // Deleting the day while that claim stands would leave the engineer's record naming a driver
    // with no attendance at all, and the claim would keep occupying the unique-index slot.
    //
    // Checked before anything is written, so a refused delete changes nothing.
    await this.handleOwnPairingForNonWorkingDay(
      attendance.userId,
      attendance.attendanceDate,
      attendance.status,
      deletedBy,
      'throw',
      undefined,
      ATTENDANCE_ERRORS.DRIVER_LINKED_CANNOT_DELETE,
    );

    const summary = await this.dataSource.transaction(async (entityManager) => {
      const reversedExpenses = await this.reverseFoodExpenseByLedger(
        attendance.userId,
        calendarDate,
        deletedBy,
      );
      const leaveEffect = await this.unwindLeaveForDeletedAttendance(
        attendance,
        calendarDate,
        deletedBy,
        entityManager,
      );

      // The whole day is removed, including any superseded (isActive = false) versions left
      // behind by earlier regularizations — otherwise those rows linger with nothing pointing
      // at them.
      const rows = await entityManager
        .getRepository(AttendanceEntity)
        .find({ where: { userId: attendance.userId, attendanceDate: attendance.attendanceDate } });
      const ids = rows.filter((r) => !r.deletedAt).map((r) => r.id);

      await entityManager
        .getRepository(AttendanceEntity)
        .update({ id: In(ids) }, { deletedBy, updatedBy: deletedBy });
      await entityManager.getRepository(AttendanceEntity).softDelete({ id: In(ids) });

      return { reversedExpenses, leaveEffect, deletedRows: ids.length };
    });

    // Deleting the day removes it from the worked statuses, so anyone this person was holding
    // loses the pairing and gets their allowance back.
    const freedDrivers = await this.releaseHeldPairings(
      attendance.userId,
      attendance.attendanceDate,
      deletedBy,
    );
    await this.reRouteDrivers(freedDrivers, attendance.attendanceDate, deletedBy);

    // softDelete()/update() bypass the entity audit subscriber, so the deletion is recorded here
    // explicitly — otherwise a money-moving action would leave no trail.
    await this.recordAttendanceDeletionAudit(attendance, deletedBy, summary);

    this.logger.log(
      `Deleted attendance ${attendanceId} (user ${attendance.userId}, ${dateStr}) — ` +
        `${summary.deletedRows} row(s), ${summary.reversedExpenses} expense reversal(s), leave: ${summary.leaveEffect}`,
    );

    void this.sendAttendanceDeletedNotification(
      attendance.userId,
      deletedBy,
      attendance.attendanceDate,
    );

    return { message: ATTENDANCE_RESPONSES.ATTENDANCE_DELETED, ...summary };
  }

  /**
   * Reverses the food allowance by reading the ledger rows that were actually written, rather
   * than recomputing who should have received it.
   *
   * Recomputing is unsafe here: resolveFoodCreditRecipient() consults the user's *current* driver
   * role, the *current* assignmentSnapshot and whether the engineer still exists. Any of those
   * changing between the credit and the delete would reverse the money out of the wrong person —
   * and the credit itself has two different shapes (one self row, or driver-earn + driver-redirect
   * + engineer rows). Mirroring the stored rows is immune to all of that.
   */
  private async reverseFoodExpenseByLedger(
    ownerUserId: string,
    calendarDate: Date,
    actionBy: string,
  ): Promise<number> {
    const dateStr = this.formatLocalYyyyMmDd(calendarDate);
    const ref = (template: string) =>
      template.replace('{userId}', ownerUserId).replace('{date}', dateStr);

    // credit reference → its reversal counterpart
    const reversalOf: Record<string, string> = {
      [ref(FOOD_EXPENSE_CONSTANTS.REFERENCE_ID)]: ref(FOOD_EXPENSE_CONSTANTS.REVERSAL_REFERENCE_ID),
      [ref(FOOD_EXPENSE_CONSTANTS.DRIVER_EARN_REFERENCE_ID)]: ref(
        FOOD_EXPENSE_CONSTANTS.REVERSAL_DRIVER_EARN_REFERENCE_ID,
      ),
      [ref(FOOD_EXPENSE_CONSTANTS.DRIVER_REDIRECT_REFERENCE_ID)]: ref(
        FOOD_EXPENSE_CONSTANTS.REVERSAL_DRIVER_REDIRECT_REFERENCE_ID,
      ),
    };

    const creditRefs = Object.keys(reversalOf);
    const reversalRefs = Object.values(reversalOf);

    // A credit row and its reversal share a transactionId only up to the userId in the template —
    // the engineer's row reuses the driver's REFERENCE_ID — so both are matched on (txn, user).
    const credits: Array<{ id: string; userId: string; amount: string; transactionType: string }> =
      await this.dataSource.query(
        `SELECT id, "userId", amount, "transactionType", "transactionId"
         FROM expenses
         WHERE "transactionId" = ANY($1) AND "deletedAt" IS NULL`,
        [creditRefs],
      );

    if (credits.length === 0) {
      return 0;
    }

    const existingReversals: Array<{ transactionId: string; userId: string; amount: string }> =
      await this.dataSource.query(
        `SELECT "transactionId", "userId", amount FROM expenses
         WHERE "transactionId" = ANY($1) AND "deletedAt" IS NULL`,
        [reversalRefs],
      );

    // Idempotency is measured by outstanding amount, not by "a reversal row exists". The same
    // user/date can be credited again after a delete (re-forced attendance), and a stale reversal
    // from the earlier cycle must not cause the new credit to be skipped.
    const outstanding = new Map<
      string,
      { userId: string; ref: string; amount: number; type: string }
    >();
    for (const credit of credits) {
      const creditRef = (credit as any).transactionId as string;
      const reversalRef = reversalOf[creditRef];
      const key = `${reversalRef}::${credit.userId}`;
      const entry = outstanding.get(key) ?? {
        userId: credit.userId,
        ref: reversalRef,
        amount: 0,
        type: credit.transactionType,
      };
      entry.amount += Math.abs(Number(credit.amount));
      outstanding.set(key, entry);
    }
    for (const reversal of existingReversals) {
      const key = `${reversal.transactionId}::${reversal.userId}`;
      const entry = outstanding.get(key);
      if (entry) entry.amount -= Math.abs(Number(reversal.amount));
    }

    let reversed = 0;
    for (const entry of outstanding.values()) {
      if (entry.amount <= 0.005) {
        continue; // already fully unwound — deleting twice must not move money twice
      }

      await this.expenseTrackerService.createSystemExpense({
        userId: entry.userId,
        category: FOOD_EXPENSE_CONSTANTS.CATEGORY,
        amount: -entry.amount,
        description: `Reversal: food allowance for ${dateStr} (attendance deleted)`,
        createdBy: actionBy,
        referenceId: entry.ref,
        referenceType: FOOD_EXPENSE_CONSTANTS.REFERENCE_TYPE,
        expenseDate: calendarDate,
        approvalAt: new Date(),
        transactionType: entry.type,
      });
      reversed++;
    }

    return reversed;
  }

  /**
   * Undoes the leave side of the record:
   *  - LEAVE            → credit the day back and cancel the forced application
   *  - LEAVE_WITHOUT_PAY→ cancel the forced application (no balance was debited)
   *  - anything else    → nothing; a plain present/absent day never touched leave
   */
  private async unwindLeaveForDeletedAttendance(
    attendance: AttendanceEntity,
    calendarDate: Date,
    actionBy: string,
    entityManager: EntityManager,
  ): Promise<string> {
    const isPaidLeave = attendance.status === AttendanceStatus.LEAVE;
    const isLwp = attendance.status === AttendanceStatus.LEAVE_WITHOUT_PAY;
    if (!isPaidLeave && !isLwp) {
      return 'none';
    }

    const dateStr = this.formatLocalYyyyMmDd(calendarDate);
    const application = await this.findLeaveApplicationForDate(attendance.userId, calendarDate);
    if (!application) {
      return 'no-application-found';
    }

    if (isPaidLeave) {
      await this.leaveLedgerService.reverseLeaveDay({
        leaveApplicationId: application.id,
        cause: LEAVE_REVERSAL_CAUSES.ATTENDANCE_DELETED,
        createdBy: actionBy,
        entityManager,
        leaveDate: dateStr,
      });
    }

    // Only a single-day application belongs to this one attendance row; a multi-day leave covers
    // other days too and must stay approved for them.
    const fromDate = new Date(application.fromDate);
    const toDate = new Date(application.toDate);
    if (fromDate.toDateString() !== toDate.toDateString()) {
      return isPaidLeave ? 'balance-credited-multi-day-application-kept' : 'multi-day-kept';
    }

    await this.leaveApplicationsService.update(
      { id: application.id },
      {
        approvalStatus: LeaveApprovalStatus.CANCELLED,
        approvalReason: `Attendance for ${dateStr} was deleted`,
        approvalBy: actionBy,
        approvalAt: new Date(),
        updatedBy: actionBy,
      },
      entityManager,
    );

    return isPaidLeave ? 'balance-credited-application-cancelled' : 'application-cancelled';
  }

  private async recordAttendanceDeletionAudit(
    attendance: AttendanceEntity,
    deletedBy: string,
    summary: { reversedExpenses: number; leaveEffect: string; deletedRows: number },
  ): Promise<void> {
    try {
      await this.auditLogService.createEntityLog({
        entityName: 'AttendanceEntity',
        entityId: attendance.id,
        action: EntityAuditAction.SOFT_DELETE,
        oldValues: {
          userId: attendance.userId,
          attendanceDate: attendance.attendanceDate,
          status: attendance.status,
          approvalStatus: attendance.approvalStatus,
          checkInTime: attendance.checkInTime,
          checkOutTime: attendance.checkOutTime,
        },
        newValues: summary,
        changedBy: deletedBy,
      });
    } catch (error) {
      this.logger.error(`Failed to write attendance deletion audit: ${(error as Error).message}`);
    }
  }

  private async findLeaveApplicationForDate(userId: string, date: Date): Promise<any | null> {
    try {
      // The leave covering this date, approved or still pending. Pending counts: its balance was
      // debited at apply time and the cron marks the day as leave, so regularizing the day must
      // cancel and refund it exactly like an approved one. Only matching approved left a pending
      // leave pending (and the day still debited) after the day was regularized to present.
      // Approved wins if both exist ('approved' sorts before 'pending').
      const leaveApplication = await this.leaveApplicationsService.findOne({
        where: {
          userId,
          approvalStatus: In([LeaveApprovalStatus.APPROVED, LeaveApprovalStatus.PENDING]),
          fromDate: LessThanOrEqual(date),
          toDate: MoreThanOrEqual(date),
        },
        order: { approvalStatus: 'ASC' },
      });

      return leaveApplication;
    } catch (error) {
      this.logger.error(`Error finding leave application for date: ${error.message}`);
      return null;
    }
  }
}
