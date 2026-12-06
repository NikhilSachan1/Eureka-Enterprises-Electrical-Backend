import { assertPayrollMonthsOpen, monthsSpanned } from '../payroll/payroll-lock';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { LeaveApplicationsEntity } from './entities/leave-application.entity';
import {
  DataSource,
  EntityManager,
  FindManyOptions,
  FindOneOptions,
  FindOptionsWhere,
  In,
} from 'typeorm';
import { LeaveApplicationsRepository } from './leave-applications.repository';
import { DataSuccessOperationType } from 'src/utils/utility/constants/utility.constants';
import {
  LEAVE_APPLICATION_ERRORS,
  LEAVE_APPLICATION_FIELD_NAMES,
  ApprovalStatus,
  LeaveType,
  LeaveApplicationType,
  LEAVE_APPLICATION_SUCCESS_MESSAGES,
  LEAVE_EMAIL_CONSTANTS,
  DEFAULT_APPROVAL_COMMENT,
} from './constants/leave-application.constants';
import { UtilityService } from 'src/utils/utility/utility.service';
import {
  CONFIGURATION_KEYS,
  CONFIGURATION_MODULES,
  EntrySourceType,
  LeaveCycleType,
} from 'src/utils/master-constants/master-constants';
import { ConfigurationService } from '../configurations/configuration.service';
import { ConfigSettingService } from '../config-settings/config-setting.service';
import { LeaveBalancesService } from '../leave-balances/leave-balances.service';
import { LeaveLedgerService } from '../leave-balances/leave-ledger.service';
import { LEAVE_REVERSAL_CAUSES } from '../leave-balances/constants/leave-ledger.constants';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ForceLeaveApplicationDto,
  GetLeaveApplicationsDto,
  LeaveApplicationResponseDto,
  LeaveBulkApprovalDto,
  CreateLeaveApplicationDto,
  LeaveApprovalDto,
  LeaveGroupDto,
  UserLeaveGroupDto,
} from './dto';
import {
  buildLeaveApplicationCountQuery,
  buildLeaveApplicationListQuery,
  buildLeaveApplicationStatsQuery,
  buildUniqueUserIdsQuery,
} from './queries/leave-queries.dto';
import {
  buildLeaveGroupCountQuery,
  buildLeaveGroupPageQuery,
  buildLeaveGroupRecordsQuery,
} from './queries/leave-group.queries';
import {
  LeaveApplicationGroupResponse,
  LeaveHoliday,
  LeaveHolidaysResponse,
} from './leave-applications.types';
import { randomUUID } from 'crypto';
import { UserService } from '../users/user.service';
import { AttendanceService } from '../attendance/attendance.service';
import { AttendanceStatus, AttendanceType } from '../attendance/constants/attendance.constants';
import { DateTimeService } from 'src/utils/datetime';
import { EmailService } from '../common/email/email.service';
import { WhatsAppService } from '../common/whatsapp/whatsapp.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationEvents } from '../notifications/notification.events';
import { Environments } from 'env-configs';
import {
  EMAIL_SUBJECT,
  EMAIL_TEMPLATE,
  EMAIL_REDIRECT_ROUTES,
} from '../common/email/constants/email.constants';

@Injectable()
export class LeaveApplicationsService {
  constructor(
    private readonly leaveApplicationsRepository: LeaveApplicationsRepository,
    private readonly utilityService: UtilityService,
    private readonly configurationService: ConfigurationService,
    private readonly configSettingService: ConfigSettingService,
    private readonly leaveBalanceService: LeaveBalancesService,
    private readonly leaveLedgerService: LeaveLedgerService,
    @Inject(forwardRef(() => AttendanceService))
    private readonly attendanceService: AttendanceService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly userService: UserService,
    private readonly dateTimeService: DateTimeService,
    private readonly emailService: EmailService,
    private readonly whatsAppService: WhatsAppService,
    private readonly notificationService: NotificationService,
  ) {}

  async create(
    leaveApplication: Partial<LeaveApplicationsEntity> | CreateLeaveApplicationDto,
    entityManager?: EntityManager,
  ): Promise<LeaveApplicationsEntity> {
    try {
      return await this.leaveApplicationsRepository.create(leaveApplication, entityManager);
    } catch (error) {
      throw error;
    }
  }

  async findOne(
    options: FindOneOptions<LeaveApplicationsEntity>,
  ): Promise<LeaveApplicationsEntity | null> {
    try {
      return await this.leaveApplicationsRepository.findOne(options);
    } catch (error) {
      throw error;
    }
  }

  async findAll(options: FindManyOptions<LeaveApplicationsEntity>): Promise<{
    records: LeaveApplicationsEntity[];
    totalRecords: number;
  }> {
    return await this.leaveApplicationsRepository.findAll(options);
  }

  async findOneOrFail(
    options: FindOneOptions<LeaveApplicationsEntity>,
  ): Promise<LeaveApplicationsEntity> {
    try {
      const permission = await this.leaveApplicationsRepository.findOne(options);
      if (!permission) {
        throw new NotFoundException(LEAVE_APPLICATION_ERRORS.NOT_FOUND);
      }
      return permission;
    } catch (error) {
      throw error;
    }
  }

  async update(
    identifierConditions: FindOptionsWhere<LeaveApplicationsEntity>,
    updateData: Partial<LeaveApplicationsEntity>,
    entityManager?: EntityManager,
  ) {
    try {
      await this.findOneOrFail({ where: { id: identifierConditions.id } });
      await this.leaveApplicationsRepository.update(
        identifierConditions,
        updateData,
        entityManager,
      );
      return this.utilityService.getSuccessMessage(
        LEAVE_APPLICATION_FIELD_NAMES.LEAVE_APPLICATION,
        DataSuccessOperationType.UPDATE,
      );
    } catch (error) {
      throw error;
    }
  }

  private async getLeaveCalendarSetting() {
    const leaveCalendarSetting = await this.configurationService.findOneOrFail({
      where: { module: CONFIGURATION_MODULES.LEAVE, key: CONFIGURATION_KEYS.CALENDAR_SETTINGS },
    });

    const configSetting = await this.configSettingService.findOneOrFail({
      where: { configId: leaveCalendarSetting.id, isActive: true },
    });

    return configSetting;
  }

  private async validateLeaveType(leaveType: string, financialYear: string) {
    const leaveTypeSetting = await this.configurationService.findOneOrFail({
      where: { module: CONFIGURATION_MODULES.LEAVE, key: CONFIGURATION_KEYS.LEAVE_TYPES },
    });

    const configSetting = await this.configSettingService.findOneOrFail({
      where: { configId: leaveTypeSetting.id, contextKey: financialYear, isActive: true },
    });

    const isValidLeaveType = configSetting.value.some((item: any) => item.name === leaveType);

    if (!isValidLeaveType) {
      const availableLeaveTypes = configSetting.value.map((item: any) => item.name);
      throw new BadRequestException(
        LEAVE_APPLICATION_ERRORS.LEAVE_TYPE_NOT_FOUND.replace(
          '{leaveTypes}',
          availableLeaveTypes.join(', '),
        ),
      );
    }
  }

  private async validateLeaveCategory(leaveCategory: string, financialYear: string) {
    const leaveCategorySetting = await this.configurationService.findOneOrFail({
      where: {
        module: CONFIGURATION_MODULES.LEAVE,
        key: CONFIGURATION_KEYS.LEAVE_CATEGORIES,
      },
    });

    const configSetting = await this.configSettingService.findOneOrFail({
      where: { configId: leaveCategorySetting.id, contextKey: financialYear, isActive: true },
    });
    const isValidLeaveCategory = configSetting.value.some(
      (item: any) => item.name === leaveCategory,
    );

    if (!isValidLeaveCategory) {
      const availableLeaveCategories = configSetting.value.map((item: any) => item.name);
      throw new BadRequestException(
        LEAVE_APPLICATION_ERRORS.LEAVE_CATEGORY_NOT_FOUND.replace(
          '{leaveCategories}',
          availableLeaveCategories.join(', '),
        ),
      );
    }
  }

  private async validateLeaveBalance(
    userId: string,
    leaveCategory: string,
    financialYear: string,
    numberOfDays: number,
  ) {
    // Use ORDER BY to consistently pick the highest-allocation row when duplicates exist
    const [leaveBalance] = await this.dataSource.query(
      `SELECT * FROM leave_balances
       WHERE "userId" = $1 AND "leaveCategory" = $2 AND "financialYear" = $3 AND "deletedAt" IS NULL
       ORDER BY "totalAllocated"::numeric DESC
       LIMIT 1`,
      [userId, leaveCategory, financialYear],
    );

    if (!leaveBalance) {
      throw new NotFoundException(LEAVE_APPLICATION_ERRORS.NOT_FOUND);
    }

    const balance = Math.floor(
      parseFloat(leaveBalance.totalAllocated) - parseFloat(leaveBalance.consumed),
    );

    if (balance < numberOfDays) {
      throw new BadRequestException(
        LEAVE_APPLICATION_ERRORS.LEAVE_BALANCE_EXHAUSTED.replace(
          '{leaveCategory}',
          leaveCategory,
        ).replace('{balance}', balance.toString()),
      );
    }

    return leaveBalance;
  }

  private calculateDaysBetween(fromDate: string, toDate: string): number {
    const startDate = new Date(fromDate);
    const endDate = new Date(toDate);

    const timeDifference = endDate.getTime() - startDate.getTime();
    const daysDifference = Math.ceil(timeDifference / (1000 * 3600 * 24)) + 1;

    return daysDifference;
  }

  private generateDateRange(fromDate: string, toDate: string): string[] {
    const dates: string[] = [];
    const startDate = new Date(fromDate);
    const endDate = new Date(toDate);

    const currentDate = new Date(startDate);

    while (currentDate <= endDate) {
      dates.push(currentDate.toISOString().split('T')[0]); // Format as YYYY-MM-DD
      currentDate.setDate(currentDate.getDate() + 1);
    }

    return dates;
  }

  /** The year's holiday calendar (date + name), sorted, for the leave date pickers. */
  async getHolidayCalendar(year?: string): Promise<LeaveHolidaysResponse> {
    const financialYear = year ?? this.utilityService.getFinancialYear(new Date());
    const config = await this.configurationService.findOne({
      where: { module: CONFIGURATION_MODULES.LEAVE, key: CONFIGURATION_KEYS.HOLIDAY_CALENDAR },
    });
    if (!config) {
      return { financialYear, holidays: [] };
    }
    const setting =
      (await this.configSettingService.findOne({
        where: { configId: config.id, contextKey: financialYear, isActive: true },
      })) ??
      (await this.configSettingService.findOne({
        where: { configId: config.id, contextKey: financialYear },
      }));

    const raw: Array<string | { date?: string; title?: string; name?: string }> =
      setting?.value?.holidays ?? [];
    const holidays: LeaveHoliday[] = raw
      .map((h) =>
        typeof h === 'string'
          ? { date: h, name: '' }
          : { date: h?.date ?? '', name: h?.title ?? h?.name ?? '' },
      )
      .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date))
      .sort((a, b) => a.date.localeCompare(b.date));

    return { financialYear, holidays };
  }

  private async validateHolidays(dates: string[], financialYear: string): Promise<void> {
    const holidayCalendarConfig = await this.configurationService.findOneOrFail({
      where: { module: CONFIGURATION_MODULES.LEAVE, key: CONFIGURATION_KEYS.HOLIDAY_CALENDAR },
    });

    const configSetting = await this.configSettingService.findOneOrFail({
      where: { configId: holidayCalendarConfig.id, contextKey: financialYear, isActive: true },
    });

    const holidays = configSetting.value.holidays;

    for (const date of dates) {
      const isHoliday = holidays.some((holiday: any) => {
        if (typeof holiday === 'string') {
          return holiday === date;
        }
        if (typeof holiday === 'object' && holiday.date) {
          return holiday.date === date;
        }
        return false;
      });

      if (isHoliday) {
        throw new BadRequestException(
          LEAVE_APPLICATION_ERRORS.HOLIDAY_VALIDATION_ERROR.replace('{date}', date),
        );
      }
    }
  }

  private async validateLeaveDates(
    fromDate: string,
    toDate: string,
    cycleType: LeaveCycleType,
  ): Promise<{ financialYear: string; numberOfDays: number }> {
    const startDate = new Date(fromDate);
    const endDate = new Date(toDate);
    const currentDate = new Date();

    if (startDate > endDate) {
      throw new BadRequestException(LEAVE_APPLICATION_ERRORS.FROM_DATE_GREATER_THAN_TO_DATE);
    }
    const numberOfDays = this.calculateDaysBetween(fromDate, toDate);
    if (cycleType === LeaveCycleType.FINANCIAL_YEAR) {
      const currentYear = currentDate.getFullYear();
      const financialYearStart = new Date(currentYear, 3, 1);
      const financialYearEnd = new Date(currentYear + 1, 2, 31);

      if (currentDate.getMonth() < 3) {
        financialYearStart.setFullYear(currentYear - 1);
        financialYearEnd.setFullYear(currentYear);
      }

      if (startDate < financialYearStart || endDate > financialYearEnd) {
        throw new BadRequestException(LEAVE_APPLICATION_ERRORS.LEAVE_OUTSIDE_FINANCIAL_YEAR);
      }

      return {
        financialYear: `${financialYearStart.getFullYear()}-${financialYearEnd.getFullYear()}`,
        numberOfDays,
      };
    } else if (cycleType === LeaveCycleType.CALENDAR_YEAR) {
      const currentYear = currentDate.getFullYear();
      const calendarYearStart = new Date(currentYear, 0, 1);
      const calendarYearEnd = new Date(currentYear, 11, 31);

      if (startDate < calendarYearStart || endDate > calendarYearEnd) {
        throw new BadRequestException(LEAVE_APPLICATION_ERRORS.LEAVE_OUTSIDE_CALENDAR_YEAR);
      }

      return {
        financialYear: currentYear.toString(),
        numberOfDays,
      };
    }
    throw new BadRequestException(LEAVE_APPLICATION_ERRORS.INVALID_CYCLE_TYPE);
  }

  private async validateLeaveApplication(
    leaveCategory: string,
    financialYear: string,
    leaveType: string,
    fromDate: string,
    numberOfDays: number,
    timezone?: string,
    isForced?: boolean,
  ) {
    const leaveCategoriesConfigSetting = await this.configurationService.findOneOrFail({
      where: {
        module: CONFIGURATION_MODULES.LEAVE,
        key: CONFIGURATION_KEYS.LEAVE_CATEGORIES_CONFIG,
      },
    });

    const configSetting = await this.configSettingService.findOneOrFail({
      where: {
        configId: leaveCategoriesConfigSetting.id,
        contextKey: financialYear,
        isActive: true,
      },
    });

    const categoryConfig = configSetting.value[leaveCategory];
    if (!categoryConfig) {
      throw new BadRequestException(
        LEAVE_APPLICATION_ERRORS.LEAVE_CATEGORY_DOES_NOT_EXIST.replace(
          '{leaveCategory}',
          leaveCategory,
        ),
      );
    }

    const config = categoryConfig.actual || categoryConfig.default;
    if (!config) {
      throw new BadRequestException(
        LEAVE_APPLICATION_ERRORS.CONFIGURATION_NOT_FOUND.replace('{leaveCategory}', leaveCategory),
      );
    }

    if (leaveType === LeaveType.HALF_DAY && !config.allowHalfDay) {
      throw new BadRequestException(
        LEAVE_APPLICATION_ERRORS.HALF_DAY_LEAVE_NOT_ALLOWED.replace(
          '{leaveCategory}',
          config.label,
        ),
      );
    }

    // Use timezone-aware date comparison
    const fromDateStr = fromDate.split('T')[0];

    if (
      this.dateTimeService.isPastDate(fromDateStr, timezone) &&
      !config.allowBackwardApply &&
      !isForced
    ) {
      throw new BadRequestException(
        LEAVE_APPLICATION_ERRORS.BACKWARD_LEAVE_NOT_ALLOWED.replace(
          '{leaveCategory}',
          config.label,
        ),
      );
    }

    if (config.applyBeforeDays > 0) {
      const daysDifference = this.dateTimeService.getDaysUntil(fromDateStr, timezone);

      if (daysDifference < config.applyBeforeDays) {
        throw new BadRequestException(
          LEAVE_APPLICATION_ERRORS.MINIMUM_DAYS_BEFORE_APPLYING.replace(
            '{leaveCategory}',
            config.label,
          ).replace('{applyBeforeDays}', config.applyBeforeDays.toString()),
        );
      }
    }

    if (config.maxDays > 0) {
      if (numberOfDays > config.maxDays) {
        throw new BadRequestException(
          LEAVE_APPLICATION_ERRORS.MAX_DAYS_EXCEEDED.replace(
            '{maxDays}',
            config.maxDays.toString(),
          ),
        );
      }
    }

    return config;
  }

  async applyLeave({
    userId,
    leaveType,
    leaveCategory,
    fromDate,
    toDate,
    reason,
    leaveApplicationType,
    createdBy,
    entrySourceType,
    timezone,
  }: CreateLeaveApplicationDto & {
    userId: string;
    leaveApplicationType: LeaveApplicationType;
    createdBy: string;
    timezone?: string;
  }) {
    try {
      const {
        id: leaveConfigId,
        value: { cycleType },
      } = await this.getLeaveCalendarSetting();
      const { financialYear, numberOfDays } = await this.validateLeaveDates(
        fromDate,
        toDate,
        cycleType,
      );
      await this.validateLeaveType(leaveType, financialYear);
      await this.validateLeaveCategory(leaveCategory, financialYear);
      await assertPayrollMonthsOpen(this.dataSource, userId, monthsSpanned(fromDate, toDate));

      const dateRange = this.generateDateRange(fromDate, toDate);
      await this.validateHolidays(dateRange, financialYear);

      await this.validateLeaveApplication(
        leaveCategory,
        financialYear,
        leaveType,
        fromDate,
        numberOfDays,
        timezone,
      );
      await this.validateLeaveBalance(userId, leaveCategory, financialYear, numberOfDays);

      // Check for existing attendance records before starting transaction
      for (const date of dateRange) {
        const existingAttendance = await this.attendanceService.findOne({
          where: { userId, attendanceDate: new Date(date), isActive: true },
        });
        if (existingAttendance) {
          throw new BadRequestException(
            LEAVE_APPLICATION_ERRORS.ATTENDANCE_ALREADY_EXISTS.replace('{date}', date),
          );
        }
      }

      await this.dataSource.transaction(async (entityManager) => {
        for (const date of dateRange) {
          const existingLeaveApplication = await this.findOne({
            where: {
              userId,
              leaveCategory,
              fromDate: new Date(date),
              toDate: new Date(date),
              approvalStatus: In([ApprovalStatus.PENDING, ApprovalStatus.APPROVED]),
            },
          });

          if (existingLeaveApplication) {
            throw new BadRequestException(
              LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_ALREADY_EXISTS.replace(
                '{fromDate}',
                date,
              ).replace('{toDate}', date),
            );
          }
        }

        // Every day of this submission belongs to one application.
        const applicationGroupId = randomUUID();
        const leaveApplicationPromises = dateRange.map((date) => {
          const leaveApplicationData = {
            applicationGroupId,
            userId,
            leaveType,
            leaveCategory,
            leaveConfigId,
            fromDate: new Date(date),
            toDate: new Date(date),
            reason,
            approvalStatus: ApprovalStatus.PENDING,
            leaveApplicationType,
            entrySourceType,
            createdBy,
          };

          return this.create(leaveApplicationData, entityManager);
        });

        const createdApplications = await Promise.all(leaveApplicationPromises);

        // One ledger debit per day; refused if the balance would go below 0.
        for (const [index, application] of createdApplications.entries()) {
          await this.leaveLedgerService.debitLeaveDay(
            {
              userId,
              leaveCategory,
              financialYear,
              leaveApplicationId: application.id,
              leaveDate: dateRange[index],
              createdBy,
            },
            entityManager,
          );
        }
      });

      // No notification for applying your own leave (notification requirements v7).

      return this.utilityService.getSuccessMessage(
        LEAVE_APPLICATION_FIELD_NAMES.LEAVE_APPLICATION,
        DataSuccessOperationType.CREATE,
      );
    } catch (error) {
      throw error;
    }
  }

  async forceLeaveApplication({
    userId,
    leaveType,
    leaveCategory,
    fromDate,
    toDate,
    reason,
    leaveApplicationType,
    createdBy,
    entrySourceType,
    approvalReason,
    timezone,
  }: ForceLeaveApplicationDto & {
    leaveApplicationType: LeaveApplicationType;
    createdBy: string;
    timezone?: string;
  }) {
    try {
      await this.userService.findOneOrFail({ where: { id: userId } });
      const {
        id: leaveConfigId,
        value: { cycleType },
      } = await this.getLeaveCalendarSetting();
      const { financialYear, numberOfDays } = await this.validateLeaveDates(
        fromDate,
        toDate,
        cycleType,
      );
      await this.validateLeaveType(leaveType, financialYear);
      await this.validateLeaveCategory(leaveCategory, financialYear);
      await assertPayrollMonthsOpen(this.dataSource, userId, monthsSpanned(fromDate, toDate));
      const dateRange = this.generateDateRange(fromDate, toDate);
      await this.validateHolidays(dateRange, financialYear);

      await this.validateLeaveApplication(
        leaveCategory,
        financialYear,
        leaveType,
        fromDate,
        numberOfDays,
        timezone,
        true, // isForced — skip backward date restriction
      );

      // Separate dates: ones with existing attendance (skip) vs ones without (apply)
      const applicableDates: string[] = [];
      const skippedDates: { date: string; reason: string }[] = [];

      for (const date of dateRange) {
        const existingLeaveApplication = await this.findOne({
          where: {
            userId,
            leaveCategory,
            fromDate: new Date(date),
            toDate: new Date(date),
            approvalStatus: In([ApprovalStatus.PENDING, ApprovalStatus.APPROVED]),
          },
        });

        if (existingLeaveApplication) {
          skippedDates.push({
            date,
            reason: LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_ALREADY_EXISTS.replace(
              '{fromDate}',
              date,
            ).replace('{toDate}', date),
          });
          continue;
        }

        const existingAttendance = await this.attendanceService.findOne({
          where: { userId, attendanceDate: new Date(date), isActive: true },
        });

        if (existingAttendance) {
          skippedDates.push({
            date,
            reason: LEAVE_APPLICATION_ERRORS.ATTENDANCE_ALREADY_EXISTS.replace('{date}', date),
          });
          continue;
        }

        applicableDates.push(date);
      }

      if (applicableDates.length === 0) {
        throw new BadRequestException({
          message: 'No dates available for leave application. All dates have conflicts.',
          skippedDates,
        });
      }

      await this.validateLeaveBalance(userId, leaveCategory, financialYear, applicableDates.length);

      await this.dataSource.transaction(async (entityManager) => {
        // Every day of this submission belongs to one application.
        const applicationGroupId = randomUUID();
        const leaveApplicationPromises = applicableDates.map((date) => {
          const leaveApplicationData = {
            applicationGroupId,
            userId,
            leaveType,
            leaveCategory,
            leaveConfigId,
            fromDate: new Date(date),
            toDate: new Date(date),
            reason,
            approvalStatus: ApprovalStatus.APPROVED,
            approvalAt: new Date(),
            approvalBy: createdBy,
            approvalReason,
            leaveApplicationType,
            entrySourceType,
            createdBy,
          };

          return this.create(leaveApplicationData, entityManager);
        });

        const createdApplications = await Promise.all(leaveApplicationPromises);

        for (const [index, application] of createdApplications.entries()) {
          await this.leaveLedgerService.debitLeaveDay(
            {
              userId,
              leaveCategory,
              financialYear,
              leaveApplicationId: application.id,
              leaveDate: applicableDates[index],
              createdBy,
            },
            entityManager,
          );
        }

        // Create attendance records for applicable leave dates (skip future dates — cron handles them)
        const lwpCategories = ['LWP', 'LEAVE_WITHOUT_PAY', 'UNPAID', 'UNPAID_LEAVE'];
        const isLWP = lwpCategories.includes(leaveCategory.toUpperCase());
        const attendanceLeaveStatus = isLWP
          ? AttendanceStatus.LEAVE_WITHOUT_PAY
          : AttendanceStatus.LEAVE;

        for (const date of applicableDates) {
          const dateStr = this.dateTimeService.toDateString(new Date(date));
          if (this.dateTimeService.isFutureDate(dateStr, timezone)) {
            continue;
          }

          await this.attendanceService.create(
            {
              userId,
              attendanceDate: new Date(date),
              status: attendanceLeaveStatus,
              entrySourceType: EntrySourceType.SYSTEM,
              attendanceType: AttendanceType.SYSTEM,
              approvalStatus: ApprovalStatus.APPROVED,
              approvalAt: new Date(),
              approvalBy: createdBy,
              approvalComment: `Force leave applied - ${leaveCategory}`,
              isActive: true,
              createdBy,
              updatedBy: createdBy,
            },
            entityManager,
          );
        }
      });

      // Fire-and-forget force-applied notification
      this.sendLeaveForceAppliedNotification(
        userId,
        createdBy,
        leaveCategory,
        fromDate,
        toDate,
        applicableDates.length,
      );

      return {
        message: `Force leave applied for ${applicableDates.length} out of ${dateRange.length} days.`,
        appliedDates: applicableDates,
        ...(skippedDates.length > 0 && { skippedDates }),
      };
    } catch (error) {
      throw error;
    }
  }

  async getLeaveApplications(
    filters: GetLeaveApplicationsDto,
  ): Promise<
    | { records: LeaveApplicationResponseDto[]; totalRecords: number; stats: any }
    | { groupedRecords: UserLeaveGroupDto[] | LeaveGroupDto[]; totalRecords: number; stats: any }
  > {
    // Build all queries
    const { query, params } = buildLeaveApplicationListQuery(filters);
    const { query: countQuery, params: countParams } = buildLeaveApplicationCountQuery(filters);

    // Execute all queries in parallel
    const [records, totalRecordsResult, stats] = await Promise.all([
      this.leaveApplicationsRepository.rawQuery(query, params),
      this.leaveApplicationsRepository.rawQuery(countQuery, countParams),
      this.getLeaveListStats(filters),
    ]);

    const transformedRecords = this.transformLeaveApplicationRecords(records);
    const totalRecords = totalRecordsResult[0]?.total || 0;

    const grouped = filters.grouped === 'true';

    if (grouped) {
      const isSingleUser = filters.userIds && filters.userIds.length === 1;
      const groupedRecords = this.groupLeaveApplications(transformedRecords, isSingleUser);

      return {
        stats,
        groupedRecords,
        totalRecords: parseInt(totalRecords),
      };
    }

    return {
      stats,
      records: transformedRecords,
      totalRecords: parseInt(totalRecords),
    };
  }

  /**
   * Leave applications, one per submission: the day rows that were applied (or forced) together,
   * with their own approval status each. Pagination and the count are per application; an
   * application is listed when any of its days matches the filters, with only the matching days
   * (e.g. an "approved" filter shows the approved days of each application).
   * Stats stay per day (the same numbers as the day list).
   */
  async getLeaveApplicationGroups(filters: GetLeaveApplicationsDto): Promise<{
    records: LeaveApplicationGroupResponse[];
    totalRecords: number;
    stats: Awaited<ReturnType<LeaveApplicationsService['getLeaveListStats']>>;
  }> {
    const page = buildLeaveGroupPageQuery(filters);
    const count = buildLeaveGroupCountQuery(filters);

    const [pageRows, countRows, stats] = await Promise.all([
      this.leaveApplicationsRepository.rawQuery(page.query, page.params),
      this.leaveApplicationsRepository.rawQuery(count.query, count.params),
      this.getLeaveListStats(filters),
    ]);

    const groupIds: string[] = pageRows.map((row: { groupId: string }) => row.groupId);
    const daysQuery = groupIds.length ? buildLeaveGroupRecordsQuery(groupIds, filters) : null;
    const dayRows = daysQuery
      ? await this.leaveApplicationsRepository.rawQuery(daysQuery.query, daysQuery.params)
      : [];

    const daysByGroup = new Map<string, LeaveApplicationResponseDto[]>();
    dayRows.forEach((row: { groupId: string }, index: number) => {
      const [day] = this.transformLeaveApplicationRecords([dayRows[index]]);
      const list = daysByGroup.get(row.groupId) ?? [];
      list.push(day);
      daysByGroup.set(row.groupId, list);
    });

    const records = groupIds
      .map((groupId) => this.toLeaveApplicationGroup(groupId, daysByGroup.get(groupId) ?? []))
      .filter((group): group is LeaveApplicationGroupResponse => group !== null);

    return { records, totalRecords: countRows[0]?.total ?? 0, stats };
  }

  /** One application from its day rows (already sorted by date). */
  private toLeaveApplicationGroup(
    groupId: string,
    days: LeaveApplicationResponseDto[],
  ): LeaveApplicationGroupResponse | null {
    const [first] = days;
    if (!first) return null;
    const last = days[days.length - 1];

    const statusCounts = { pending: 0, approved: 0, rejected: 0, cancelled: 0 };
    days.forEach((day) => {
      const key = String(day.approvalStatus).toLowerCase() as keyof typeof statusCounts;
      if (key in statusCounts) statusCounts[key] += 1;
    });
    const statuses = new Set(days.map((day) => day.approvalStatus));

    const createdAt = days.reduce(
      (earliest, day) => (new Date(day.createdAt) < new Date(earliest) ? day.createdAt : earliest),
      first.createdAt,
    );

    return {
      groupId,
      userId: first.userId,
      user: first.user,
      leaveType: first.leaveType,
      leaveCategory: first.leaveCategory,
      leaveApplicationType: first.leaveApplicationType,
      entrySourceType: first.entrySourceType,
      reason: first.reason,
      fromDate: first.fromDate,
      toDate: last.toDate,
      dayCount: days.length,
      // One status when every day agrees, otherwise "mixed" (see statusCounts).
      approvalStatus: statuses.size === 1 ? first.approvalStatus : 'mixed',
      statusCounts,
      createdAt,
      createdByUser: first.createdByUser,
      records: days,
    };
  }

  /** Approval counts (per day) and the leave balance of the employees in the result. */
  private async getLeaveListStats(filters: GetLeaveApplicationsDto) {
    const { query: statsQuery, params: statsParams } = buildLeaveApplicationStatsQuery(filters);
    const { query: uniqueUsersQuery, params: uniqueUsersParams } = buildUniqueUserIdsQuery(filters);

    const [statsResults, uniqueUserResults] = await Promise.all([
      this.leaveApplicationsRepository.rawQuery(statsQuery, statsParams),
      this.leaveApplicationsRepository.rawQuery(uniqueUsersQuery, uniqueUsersParams),
    ]);

    // Get unique user IDs: prefer from filtered results, fallback to filter's userIds
    const uniqueUserIds =
      uniqueUserResults.length > 0
        ? uniqueUserResults.map((row) => row.userId)
        : filters.userIds?.length
        ? filters.userIds
        : [];

    let leaveBalances = [];
    if (uniqueUserIds.length > 0) {
      const leaveBalanceResult = await this.leaveBalanceService.findAll({
        where: {
          userId: In(uniqueUserIds),
          financialYear: filters.financialYear,
        },
      });
      leaveBalances = leaveBalanceResult.records;
    }

    const transformedLeaveBalances = this.transformLeaveBalanceRecords(leaveBalances);
    return this.calculateStatsFromResults(statsResults, transformedLeaveBalances);
  }

  private groupLeaveApplications(
    records: LeaveApplicationResponseDto[],
    isSingleUser: boolean,
  ): UserLeaveGroupDto[] | LeaveGroupDto[] {
    if (records.length === 0) {
      return [];
    }

    const userGroups = new Map<string, LeaveApplicationResponseDto[]>();

    for (const record of records) {
      const userId = record.userId;
      if (!userGroups.has(userId)) {
        userGroups.set(userId, []);
      }
      const userGroup = userGroups.get(userId);
      if (userGroup) {
        userGroup.push(record);
      }
    }

    const result: UserLeaveGroupDto[] = [];

    for (const [userId, userRecords] of userGroups) {
      const leaveGroups = this.createLeaveGroups(userRecords);
      const firstRecord = userRecords[0];

      if (firstRecord?.user) {
        result.push({
          userId,
          user: firstRecord.user,
          leaveGroups,
        });
      }
    }

    result.sort((a, b) => {
      const aEarliest = a.leaveGroups[0]?.dateRange.from || '';
      const bEarliest = b.leaveGroups[0]?.dateRange.from || '';
      // Convert to string in case it's a Date object
      const aStr = typeof aEarliest === 'string' ? aEarliest : String(aEarliest);
      const bStr = typeof bEarliest === 'string' ? bEarliest : String(bEarliest);
      return bStr.localeCompare(aStr);
    });

    if (isSingleUser && result.length === 1) {
      return result[0].leaveGroups;
    }

    return result;
  }

  private createLeaveGroups(records: LeaveApplicationResponseDto[]): LeaveGroupDto[] {
    if (records.length === 0) {
      return [];
    }

    const sortedRecords = [...records].sort((a, b) => {
      return new Date(a.fromDate).getTime() - new Date(b.fromDate).getTime();
    });

    const groups: LeaveGroupDto[] = [];
    let currentGroup: LeaveApplicationResponseDto[] = [sortedRecords[0]];

    for (let i = 1; i < sortedRecords.length; i++) {
      const prevRecord = sortedRecords[i - 1];
      const currRecord = sortedRecords[i];

      if (this.shouldBeInSameGroup(prevRecord, currRecord)) {
        currentGroup.push(currRecord);
      } else {
        groups.push(this.finalizeGroup(currentGroup));
        currentGroup = [currRecord];
      }
    }

    if (currentGroup.length > 0) {
      groups.push(this.finalizeGroup(currentGroup));
    }

    groups.sort((a, b) => {
      return new Date(b.dateRange.from).getTime() - new Date(a.dateRange.from).getTime();
    });

    return groups;
  }

  private shouldBeInSameGroup(
    prev: LeaveApplicationResponseDto,
    curr: LeaveApplicationResponseDto,
  ): boolean {
    // Must have same status, category, and type
    if (
      prev.approvalStatus !== curr.approvalStatus ||
      prev.leaveCategory !== curr.leaveCategory ||
      prev.leaveType !== curr.leaveType
    ) {
      return false;
    }

    // Group by same submission (createdAt within 1 minute)
    // If applied together in one submission, they have same/very close createdAt
    const prevCreatedAt = new Date(prev.createdAt).getTime();
    const currCreatedAt = new Date(curr.createdAt).getTime();
    const createdAtDiff = Math.abs(currCreatedAt - prevCreatedAt);

    return createdAtDiff < 60000; // 60 seconds tolerance for same submission
  }

  private finalizeGroup(records: LeaveApplicationResponseDto[]): LeaveGroupDto {
    records.sort((a, b) => new Date(a.fromDate).getTime() - new Date(b.fromDate).getTime());

    const firstRecord = records[0];
    const lastRecord = records[records.length - 1];

    const earliestCreatedAt = records.reduce((earliest, record) => {
      const recordDate = new Date(record.createdAt);
      return recordDate < earliest ? recordDate : earliest;
    }, new Date(firstRecord.createdAt));

    const fromDate =
      typeof firstRecord.fromDate === 'string'
        ? firstRecord.fromDate
        : new Date(firstRecord.fromDate).toISOString().split('T')[0];
    const toDate =
      typeof lastRecord.toDate === 'string'
        ? lastRecord.toDate
        : new Date(lastRecord.toDate).toISOString().split('T')[0];

    return {
      dateRange: {
        from: fromDate,
        to: toDate,
      },
      approvalStatus: firstRecord.approvalStatus,
      leaveCategory: firstRecord.leaveCategory,
      leaveType: firstRecord.leaveType,
      count: records.length,
      reason: firstRecord.reason,
      createdAt: earliestCreatedAt.toISOString(),
      records,
    };
  }

  private transformLeaveApplicationRecords(leaveApplications: any[]) {
    return leaveApplications.map((leaveApplication) => {
      return {
        id: leaveApplication.id,
        userId: leaveApplication.userId,
        leaveType: leaveApplication.leaveType,
        leaveCategory: leaveApplication.leaveCategory,
        leaveApplicationType: leaveApplication.leaveApplicationType,
        fromDate: leaveApplication.fromDate,
        toDate: leaveApplication.toDate,
        reason: leaveApplication.reason,
        approvalStatus: leaveApplication.approvalStatus,
        approvalAt: leaveApplication.approvalAt,
        approvalBy: leaveApplication.approvalBy,
        approvalReason: leaveApplication.approvalReason,
        createdAt: leaveApplication.createdAt,
        updatedAt: leaveApplication.updatedAt,
        createdBy: leaveApplication.createdBy,
        entrySourceType: leaveApplication.entrySourceType,
        applicationGroupId: leaveApplication.applicationGroupId ?? null,
        approvalByUser: leaveApplication.approvalBy
          ? {
              id: leaveApplication.approvalBy,
              firstName: leaveApplication.approvalByFirstName,
              lastName: leaveApplication.approvalByLastName,
              email: leaveApplication.approvalByEmail,
              employeeId: leaveApplication.approvalByEmployeeId,
            }
          : null,
        user: leaveApplication.userId
          ? {
              id: leaveApplication.userId,
              firstName: leaveApplication.firstName,
              lastName: leaveApplication.lastName,
              email: leaveApplication.email,
              employeeId: leaveApplication.employeeId,
            }
          : null,
        createdByUser: leaveApplication.createdBy
          ? {
              id: leaveApplication.createdBy,
              firstName: leaveApplication.createdByFirstName,
              lastName: leaveApplication.createdByLastName,
              email: leaveApplication.createdByEmail,
              employeeId: leaveApplication.createdByEmployeeId,
            }
          : null,
      };
    });
  }

  private transformLeaveBalanceRecords(leaveBalances: any[]) {
    return leaveBalances.map((balance) => {
      const totalCredited = parseFloat(balance.totalAllocated);
      const totalConsumed = parseFloat(balance.consumed);
      const totalBalance = totalCredited - totalConsumed;

      return {
        totalCredited,
        totalConsumed,
        totalBalance,
      };
    });
  }

  private calculateStatsFromResults(statsResults: any[], leaveBalances: any[]) {
    // Initialize approval stats
    const approvalStats = {
      total: 0,
      pending: 0,
      approved: 0,
      rejected: 0,
      cancelled: 0,
    };

    // Calculate approval stats from query results
    statsResults.forEach((result) => {
      const count = parseInt(result.count);
      approvalStats.total += count;

      switch (result.approvalStatus) {
        case ApprovalStatus.PENDING:
          approvalStats.pending = count;
          break;
        case ApprovalStatus.APPROVED:
          approvalStats.approved = count;
          break;
        case ApprovalStatus.REJECTED:
          approvalStats.rejected = count;
          break;
        case ApprovalStatus.CANCELLED:
          approvalStats.cancelled = count;
          break;
      }
    });

    // Calculate leave balance stats considering all components
    const totalCredited = leaveBalances.reduce((sum, balance) => {
      return sum + parseFloat(balance.totalCredited);
    }, 0);
    const totalConsumed = leaveBalances.reduce(
      (sum, balance) => sum + parseFloat(balance.totalConsumed),
      0,
    );
    const totalBalance = totalCredited - totalConsumed;

    const leaveBalanceStats = {
      totalCredited,
      totalConsumed,
      totalBalance,
    };

    return {
      approval: approvalStats,
      leaveBalance: leaveBalanceStats,
    };
  }

  async handleBulkLeaveApplicationApproval({
    approvals,
    approvalBy,
    timezone,
  }: LeaveBulkApprovalDto & { timezone?: string }) {
    try {
      const result = [];
      const errors = [];

      for (const approval of approvals) {
        try {
          const leaveApplication = await this.handleSingleLeaveApplicationApproval(
            approval.leaveApplicationId,
            approval,
            approvalBy,
            timezone,
          );
          result.push(leaveApplication);
        } catch (error) {
          errors.push({
            leaveApplicationId: approval.leaveApplicationId,
            error: error.message,
          });
        }
      }
      return {
        message: LEAVE_APPLICATION_SUCCESS_MESSAGES.LEAVE_APPLICATION_APPROVAL_PROCESSED.replace(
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

  async handleSingleLeaveApplicationApproval(
    leaveApplicationId: string,
    approvalDto: LeaveApprovalDto,
    approvalBy: string,
    timezone?: string,
  ) {
    try {
      const { approvalStatus, approvalComment, attendanceStatus = null } = approvalDto;

      return await this.dataSource.transaction(async (entityManager) => {
        const leaveApplication = await this.leaveApplicationsRepository.findOne(
          {
            where: { id: leaveApplicationId },
            relations: ['user'],
          },
          entityManager,
        );

        if (!leaveApplication) {
          throw new NotFoundException(LEAVE_APPLICATION_ERRORS.NOT_FOUND);
        }
        if (approvalStatus === ApprovalStatus.CANCELLED && leaveApplication.userId !== approvalBy) {
          throw new ForbiddenException(LEAVE_APPLICATION_ERRORS.LEAVE_CANCEL_OWN_ONLY);
        }
        await assertPayrollMonthsOpen(
          entityManager,
          leaveApplication.userId,
          monthsSpanned(leaveApplication.fromDate, leaveApplication.toDate),
        );

        await this.validateAndUpdateLeaveApplicationApproval(
          leaveApplication,
          approvalStatus as ApprovalStatus,
          attendanceStatus,
          approvalBy,
          approvalComment,
          timezone,
        );

        // Approval / rejection notification (email + WhatsApp). A cancellation sends nothing
        // (notification requirements v7).
        if (approvalStatus !== ApprovalStatus.CANCELLED) {
          this.sendLeaveApprovalNotification(
            leaveApplication,
            approvalBy,
            approvalStatus,
            approvalComment,
          );
        }

        return {
          message: LEAVE_APPLICATION_SUCCESS_MESSAGES.LEAVE_APPLICATION_APPROVAL_SUCCESS.replace(
            '{status}',
            approvalStatus,
          ),
          leaveApplicationId,
          approvalStatus,
        };
      });
    } catch (error) {
      throw error;
    }
  }

  private async validateAndUpdateLeaveApplicationApproval(
    {
      approvalStatus: currentApprovalStatus,
      fromDate,
      id: leaveApplicationId,
      userId,
    }: LeaveApplicationsEntity,
    approvalStatus: ApprovalStatus,
    attendanceStatus: string | null,
    approvalBy: string,
    approvalComment: string,
    timezone?: string,
  ) {
    try {
      // Use timezone-aware date comparison
      const fromDateStr = this.dateTimeService.toDateString(new Date(fromDate));

      const isTodayOrPast = this.dateTimeService.isTodayOrPast(fromDateStr, timezone);
      const isFuture = this.dateTimeService.isFutureDate(fromDateStr, timezone);

      // Attendance status is only required for approve/reject when leave date is today or past.
      // Cancellation does not need attendance status.
      if (isTodayOrPast && !attendanceStatus && approvalStatus !== ApprovalStatus.CANCELLED) {
        throw new BadRequestException(
          LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_ATTENDANCE_STATUS_REQUIRED,
        );
      }
      if (attendanceStatus && isFuture) {
        throw new BadRequestException(
          LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_ATTENDANCE_STATUS_NOT_ALLOWED,
        );
      }
      switch (currentApprovalStatus) {
        case ApprovalStatus.PENDING:
          switch (approvalStatus) {
            case ApprovalStatus.PENDING:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
            case ApprovalStatus.APPROVED:
              // attendance status will be changed to leave only if approval is for current date or earlier
              await this.dataSource.transaction(async (entityManager) => {
                if (attendanceStatus) {
                  const attendance = await this.attendanceService.findOne({
                    where: { userId: userId, attendanceDate: fromDate, isActive: true },
                  });
                  if (attendance) {
                    // Existing record: deactivate and create updated one
                    await this.attendanceService.update(
                      { id: attendance.id },
                      { isActive: false, updatedBy: approvalBy },
                      entityManager,
                    );
                    await this.attendanceService.create(
                      {
                        ...attendance,
                        status: attendanceStatus,
                        approvalStatus: ApprovalStatus.APPROVED,
                        approvalAt: new Date(),
                        approvalBy,
                        approvalComment: `${DEFAULT_APPROVAL_COMMENT.LEAVE_APPLICATION} - ${approvalComment}`,
                        updatedBy: approvalBy,
                      },
                      entityManager,
                    );
                  } else {
                    // No record yet: create fresh
                    await this.attendanceService.create(
                      {
                        userId,
                        attendanceDate: fromDate,
                        status: attendanceStatus,
                        entrySourceType: EntrySourceType.SYSTEM,
                        attendanceType: AttendanceType.SYSTEM,
                        approvalStatus: ApprovalStatus.APPROVED,
                        approvalAt: new Date(),
                        approvalBy,
                        approvalComment: `${DEFAULT_APPROVAL_COMMENT.LEAVE_APPLICATION} - ${approvalComment}`,
                        isActive: true,
                        createdBy: approvalBy,
                        updatedBy: approvalBy,
                      },
                      entityManager,
                    );
                  }
                  await this.leaveApplicationsRepository.update(
                    { id: leaveApplicationId },
                    {
                      approvalStatus,
                      approvalBy,
                      approvalAt: new Date(),
                      approvalReason: approvalComment,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                } else {
                  await this.leaveApplicationsRepository.update(
                    { id: leaveApplicationId },
                    {
                      approvalStatus,
                      approvalBy,
                      approvalAt: new Date(),
                      approvalReason: approvalComment,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                }
              });
              break;
            case ApprovalStatus.REJECTED:
              await this.dataSource.transaction(async (entityManager) => {
                if (attendanceStatus) {
                  const attendance = await this.attendanceService.findOneOrFail({
                    where: { userId: userId, attendanceDate: fromDate, isActive: true },
                  });
                  await this.attendanceService.update(
                    { id: attendance.id },
                    {
                      isActive: false,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                  await this.attendanceService.create(
                    {
                      ...attendance,
                      status: attendanceStatus,
                      approvalStatus: ApprovalStatus.APPROVED,
                      approvalAt: new Date(),
                      approvalBy,
                      approvalComment: `${DEFAULT_APPROVAL_COMMENT.LEAVE_APPLICATION} - ${approvalComment}`,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                  await this.leaveApplicationsRepository.update(
                    { id: leaveApplicationId },
                    {
                      approvalStatus,
                      approvalBy,
                      approvalAt: new Date(),
                      approvalReason: approvalComment,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                  await this.leaveLedgerService.reverseLeaveDay({
                    leaveApplicationId,
                    cause: LEAVE_REVERSAL_CAUSES.REJECTED,
                    createdBy: approvalBy,
                    entityManager,
                  });
                } else {
                  await this.leaveApplicationsRepository.update(
                    { id: leaveApplicationId },
                    {
                      approvalStatus,
                      approvalBy,
                      approvalAt: new Date(),
                      approvalReason: approvalComment,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                  await this.leaveLedgerService.reverseLeaveDay({
                    leaveApplicationId,
                    cause: LEAVE_REVERSAL_CAUSES.REJECTED,
                    createdBy: approvalBy,
                    entityManager,
                  });
                }
              });
              break;
            case ApprovalStatus.CANCELLED:
              if (isTodayOrPast) {
                throw new BadRequestException(
                  LEAVE_APPLICATION_ERRORS.LEAVE_CANCELLATION_NOT_ALLOWED,
                );
              }
              await this.dataSource.transaction(async (entityManager) => {
                await this.leaveApplicationsRepository.update(
                  { id: leaveApplicationId },
                  {
                    approvalStatus,
                    approvalBy,
                    approvalAt: new Date(),
                    approvalReason: approvalComment,
                    updatedBy: approvalBy,
                  },
                  entityManager,
                );
                await this.leaveLedgerService.reverseLeaveDay({
                  leaveApplicationId,
                  cause: LEAVE_REVERSAL_CAUSES.CANCELLED,
                  createdBy: approvalBy,
                  entityManager,
                });
              });
              break;
          }
          break;
        case ApprovalStatus.APPROVED:
          switch (approvalStatus) {
            case ApprovalStatus.PENDING:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
            case ApprovalStatus.APPROVED:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
            case ApprovalStatus.REJECTED:
              await this.dataSource.transaction(async (entityManager) => {
                if (attendanceStatus) {
                  const attendance = await this.attendanceService.findOneOrFail({
                    where: { userId: userId, attendanceDate: fromDate, isActive: true },
                  });
                  await this.attendanceService.update(
                    { id: attendance.id },
                    {
                      isActive: false,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                  await this.attendanceService.create(
                    {
                      ...attendance,
                      status: attendanceStatus,
                      approvalStatus: ApprovalStatus.APPROVED,
                      approvalAt: new Date(),
                      approvalBy,
                      approvalComment: `${DEFAULT_APPROVAL_COMMENT.LEAVE_APPLICATION} - ${approvalComment}`,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                  await this.leaveApplicationsRepository.update(
                    { id: leaveApplicationId },
                    {
                      approvalStatus,
                      approvalBy,
                      approvalAt: new Date(),
                      approvalReason: approvalComment,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                  await this.leaveLedgerService.reverseLeaveDay({
                    leaveApplicationId,
                    cause: LEAVE_REVERSAL_CAUSES.REJECTED,
                    createdBy: approvalBy,
                    entityManager,
                  });
                } else {
                  await this.leaveApplicationsRepository.update(
                    { id: leaveApplicationId },
                    {
                      approvalStatus,
                      approvalBy,
                      approvalAt: new Date(),
                      approvalReason: approvalComment,
                      updatedBy: approvalBy,
                    },
                    entityManager,
                  );
                  await this.leaveLedgerService.reverseLeaveDay({
                    leaveApplicationId,
                    cause: LEAVE_REVERSAL_CAUSES.REJECTED,
                    createdBy: approvalBy,
                    entityManager,
                  });
                }
              });
              break;
            case ApprovalStatus.CANCELLED:
              if (isTodayOrPast) {
                throw new BadRequestException(
                  LEAVE_APPLICATION_ERRORS.LEAVE_CANCELLATION_NOT_ALLOWED,
                );
              }
              await this.dataSource.transaction(async (entityManager) => {
                await this.leaveApplicationsRepository.update(
                  { id: leaveApplicationId },
                  {
                    approvalStatus,
                    approvalBy,
                    approvalAt: new Date(),
                    approvalReason: approvalComment,
                    updatedBy: approvalBy,
                  },
                  entityManager,
                );
                await this.leaveLedgerService.reverseLeaveDay({
                  leaveApplicationId,
                  cause: LEAVE_REVERSAL_CAUSES.CANCELLED,
                  createdBy: approvalBy,
                  entityManager,
                });
              });
              break;
          }
          break;
        case ApprovalStatus.REJECTED:
          switch (approvalStatus) {
            case ApprovalStatus.PENDING:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
            case ApprovalStatus.APPROVED:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_REJECTED_CANNOT_BE_APPROVED,
              );
            case ApprovalStatus.REJECTED:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
            case ApprovalStatus.CANCELLED:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
          }
        case ApprovalStatus.CANCELLED:
          switch (approvalStatus) {
            case ApprovalStatus.PENDING:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
            case ApprovalStatus.APPROVED:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
            case ApprovalStatus.REJECTED:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
            case ApprovalStatus.CANCELLED:
              throw new BadRequestException(
                LEAVE_APPLICATION_ERRORS.LEAVE_APPLICATION_STATUS_SWITCH_ERROR.replace(
                  '{status}',
                  approvalStatus,
                ),
              );
          }
      }

      // The branches above rewrite the day's attendance row directly, outside the approval flow
      // that credits or reverses the food allowance, so it is brought in line here once the row
      // is committed (e.g. a leave rejected as present earns the day's allowance).
      if (attendanceStatus && approvalStatus !== ApprovalStatus.CANCELLED) {
        await this.attendanceService.syncFoodAllowanceForLeaveDecision({
          userId,
          attendanceDate: fromDate,
          actionBy: approvalBy,
        });
      }
    } catch (error) {
      throw error;
    }
  }

  private async sendLeaveApprovalNotification(
    leaveApplication: LeaveApplicationsEntity,
    approvalById: string,
    approvalStatus: string,
    approvalComment?: string,
  ) {
    try {
      const approver = await this.userService.findOne({ id: approvalById });
      const employee = leaveApplication.user;

      if (!employee) return;

      const isApproved = approvalStatus === ApprovalStatus.APPROVED;

      // Determine leave type class for styling
      const leaveCategoryLower = leaveApplication.leaveCategory?.toLowerCase() || '';
      let leaveTypeClass = LEAVE_EMAIL_CONSTANTS.LEAVE_TYPE_DEFAULT;
      if (leaveCategoryLower.includes('casual'))
        leaveTypeClass = LEAVE_EMAIL_CONSTANTS.LEAVE_TYPE_CASUAL;
      else if (leaveCategoryLower.includes('earned'))
        leaveTypeClass = LEAVE_EMAIL_CONSTANTS.LEAVE_TYPE_EARNED;

      // Calculate total days
      const fromDate = new Date(leaveApplication.fromDate);
      const toDate = new Date(leaveApplication.toDate);
      const diffTime = Math.abs(toDate.getTime() - fromDate.getTime());
      let totalDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
      if (leaveApplication.leaveType === LeaveType.HALF_DAY) {
        totalDays = 0.5;
      }

      const approverName = approver
        ? `${approver.firstName} ${approver.lastName}`
        : LEAVE_EMAIL_CONSTANTS.SYSTEM_USER;
      const employeeName = `${employee.firstName} ${employee.lastName}`;
      const formattedFromDate = this.formatDateForEmail(leaveApplication.fromDate);
      const formattedToDate = this.formatDateForEmail(leaveApplication.toDate);

      // Bell + push first: an email failure must not take it down with it.
      void this.notificationService.notify({
        userIds: [employee.id],
        createdBy: approvalById,
        ...NotificationEvents.leaveDecided({
          leaveId: leaveApplication.id,
          leaveType: leaveApplication.leaveCategory,
          from: formattedFromDate,
          to: formattedToDate,
          approved: isApproved,
          byName: approverName,
          remarks: approvalComment,
        }),
      });

      // Send Email notification
      if (employee.email) {
        const subjectKey = isApproved ? EMAIL_SUBJECT.LEAVE_APPROVED : EMAIL_SUBJECT.LEAVE_REJECTED;

        await this.emailService.sendMail({
          receiverEmails: employee.email,
          subject: subjectKey.replace('{leaveCategory}', leaveApplication.leaveCategory),
          template: EMAIL_TEMPLATE.LEAVE_APPROVAL,
          emailData: {
            employeeName,
            isApproved,
            applicationId: leaveApplication.id.substring(0, 8).toUpperCase(),
            leaveType: leaveApplication.leaveCategory,
            leaveTypeClass,
            leaveCategory:
              leaveApplication.leaveType === LeaveType.HALF_DAY
                ? LEAVE_EMAIL_CONSTANTS.HALF_DAY
                : LEAVE_EMAIL_CONSTANTS.FULL_DAY,
            fromDate: formattedFromDate,
            toDate: formattedToDate,
            totalDays,
            reason: leaveApplication.reason || LEAVE_EMAIL_CONSTANTS.NOT_APPLICABLE,
            approverName,
            approvalDate: this.formatDateForEmail(new Date()),
            remarks: approvalComment,
            portalUrl: `${Environments.FE_BASE_URL}${EMAIL_REDIRECT_ROUTES.LEAVES}`,
          },
        });
      }

      // Send WhatsApp notification (if user has opted in)
      const whatsappNumber = employee.whatsappNumber || employee.contactNumber;
      if (employee.whatsappOptIn && whatsappNumber) {
        await this.whatsAppService.sendLeaveApproval(
          whatsappNumber,
          {
            employeeName,
            leaveType: leaveApplication.leaveCategory,
            fromDate: formattedFromDate,
            toDate: formattedToDate,
            totalDays: String(totalDays),
            approverName,
            remarks: approvalComment,
            isApproved,
          },
          {
            referenceId: leaveApplication.id,
            recipientId: employee.id,
          },
        );
      }
    } catch (error) {
      Logger.error('Failed to send leave approval notification:', error);
    }
  }

  private async sendLeaveForceAppliedNotification(
    userId: string,
    appliedById: string,
    leaveCategory: string,
    fromDate: string,
    toDate: string,
    numberOfDays: number,
  ) {
    try {
      const [employee, appliedBy] = await Promise.all([
        this.userService.findOne({ id: userId }),
        this.userService.findOne({ id: appliedById }),
      ]);
      if (!employee) return;
      const appliedByName = appliedBy
        ? `${appliedBy.firstName} ${appliedBy.lastName}`
        : LEAVE_EMAIL_CONSTANTS.SYSTEM_USER;
      void this.notificationService.notify({
        userIds: [employee.id],
        createdBy: appliedById,
        email: true,
        ...NotificationEvents.leaveForceApplied({
          leaveType: leaveCategory,
          from: this.formatDateForEmail(fromDate),
          to: this.formatDateForEmail(toDate),
          days: numberOfDays,
          byName: appliedByName,
        }),
      });
      const whatsappNumber = employee.whatsappNumber || employee.contactNumber;
      if (!employee.whatsappOptIn || !whatsappNumber) return;
      await this.whatsAppService.sendLeaveForceApplied(
        whatsappNumber,
        {
          employeeName: `${employee.firstName} ${employee.lastName}`,
          leaveType: leaveCategory,
          fromDate: this.formatDateForEmail(fromDate),
          toDate: this.formatDateForEmail(toDate),
          totalDays: String(numberOfDays),
          appliedByName,
        },
        { recipientId: employee.id },
      );
    } catch (error) {
      Logger.error('Failed to send force leave applied WhatsApp notification:', error);
    }
  }

  private formatDateForEmail(date: Date | string): string {
    const d = new Date(date);
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  }
}
