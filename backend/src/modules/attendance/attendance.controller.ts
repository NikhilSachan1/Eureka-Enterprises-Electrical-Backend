import {
  Controller,
  Post,
  Delete,
  Body,
  Request,
  Param,
  ParseUUIDPipe,
  Get,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  RequiredAnyPermission,
  RequiredPermission,
} from 'src/modules/auth/decorators/required-permission.decorator';
import { AttendanceService } from './attendance.service';
import {
  AttendanceActionDto,
  ForceAttendanceDto,
  RegularizeAttendanceDto,
  AttendanceQueryDto,
  AttendanceListResponseDto,
  AttendanceBulkApprovalDto,
  AttendanceHistoryDto,
} from './dto';
import { DetectSource } from './decorators';
import {
  ApprovalStatus,
  ATTENDANCE_APPROVAL_PERMISSIONS,
  AttendanceType,
} from './constants/attendance.constants';
import { ManagedUsersService } from '../user-delegations/managed-users.service';
import { EntrySourceType } from 'src/utils/master-constants/master-constants';
import { ApiBearerAuth, ApiTags, ApiResponse, ApiOperation } from '@nestjs/swagger';
import { AttendanceUserInterceptor } from './interceptors/attendance-user.interceptor';
import { AttendanceHistoryUserInterceptor } from './interceptors/attendance-history-user.interceptor';
// import { AttendanceCurrentStatusInterceptor } from './interceptors/attendance-current-status.interceptor';
import { CurrentStatusQueryDto } from './dto/current-status-query.dto';
import { RequestWithTimezone } from './attendance.types';
import { Roles } from 'src/modules/roles/constants/role.constants';
@ApiTags('Attendance')
@ApiBearerAuth('JWT-auth')
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly managedUsersService: ManagedUsersService,
  ) {}

  @Post('action')
  @RequiredPermission('attendance.apply')
  @ApiOperation({
    summary: 'Mark attendance',
    description: 'Marks attendance for an employee with clock-in/clock-out action.',
  })
  async handleAttendanceAction(
    @Request() req: RequestWithTimezone,
    @Body() attendanceActionDto: AttendanceActionDto,
    @DetectSource() sourceType: EntrySourceType,
  ) {
    return this.attendanceService.handleAttendanceAction(req.user.id, {
      ...attendanceActionDto,
      entrySourceType: sourceType,
      attendanceType: AttendanceType.SELF,
      timezone: req.timezone,
    });
  }

  @Post(':attendanceId/regularize')
  @RequiredPermission('attendance.regularize')
  @ApiOperation({
    summary: 'Regularize attendance',
    description: 'Regularizes an existing attendance record with corrected time entries.',
  })
  async regularizeAttendance(
    @Request() req: RequestWithTimezone,
    @Param('attendanceId') attendanceId: string,
    @Body() regularizeAttendanceDto: RegularizeAttendanceDto,
    @DetectSource() sourceType: EntrySourceType,
  ) {
    return this.attendanceService.regularizeAttendance(attendanceId, {
      ...regularizeAttendanceDto,
      entrySourceType: sourceType,
      attendanceType: AttendanceType.REGULARIZED,
      timezone: req.timezone,
      actorId: req.user.id,
    });
  }

  @Post('force')
  @RequiredPermission('attendance.force')
  @ApiOperation({
    summary: 'Force attendance',
    description: 'Forces attendance entries for multiple employees in bulk.',
  })
  async handleBulkForceAttendance(
    @Request() req: RequestWithTimezone,
    @Body() forceAttendanceDto: ForceAttendanceDto,
    @DetectSource() sourceType: EntrySourceType,
  ) {
    return this.attendanceService.handleBulkForceAttendance(req.user.id, {
      ...forceAttendanceDto,
      entrySourceType: sourceType,
      attendanceType: AttendanceType.FORCED,
      timezone: req.timezone,
    });
  }

  @Get()
  @UseInterceptors(AttendanceUserInterceptor)
  @ApiOperation({
    summary: 'Get attendance records',
    description: 'Retrieves a list of attendance records based on query filters.',
  })
  @ApiResponse({ status: 200, type: AttendanceListResponseDto })
  async getAttendanceRecords(
    @Query() attendanceQueryDto: AttendanceQueryDto,
  ): Promise<AttendanceListResponseDto> {
    return this.attendanceService.getAttendanceRecords(attendanceQueryDto);
  }

  @Get('history')
  @UseInterceptors(AttendanceHistoryUserInterceptor)
  @ApiOperation({
    summary: 'Get attendance history',
    description: 'Retrieves historical attendance records for an employee.',
  })
  async getAttendanceHistory(@Query() attendanceHistoryDto: AttendanceHistoryDto) {
    return this.attendanceService.getAttendanceHistory(attendanceHistoryDto);
  }

  @Get('current-status')
  // @UseInterceptors(AttendanceCurrentStatusInterceptor)
  @ApiOperation({
    summary: 'Get current attendance status',
    description:
      'Retrieves the current attendance status (clocked-in/clocked-out) for the authenticated employee or a specified user (HR/ADMIN/SUPER_ADMIN only).',
  })
  async getEmployeeCurrentAttendanceStatus(
    @Query() query: CurrentStatusQueryDto,
    @Request() req: RequestWithTimezone,
  ) {
    // Only privileged roles may view another user's status. For everyone else the
    // explicit userId is ignored and the request is scoped to the caller — without
    // this fallback a missing userId ran an unfiltered query that leaked an
    // arbitrary user's record.
    const PRIVILEGED_ROLES: string[] = [Roles.SUPER_ADMIN, Roles.ADMIN, Roles.HR];
    const canViewOthers = PRIVILEGED_ROLES.includes(req.user.role);
    const targetUserId = query.userId && canViewOthers ? query.userId : req.user.id;

    return this.attendanceService.getEmployeeCurrentAttendanceStatus(targetUserId, req.timezone);
  }

  @Delete(':attendanceId')
  @RequiredPermission('attendance.delete')
  @ApiOperation({
    summary: 'Delete an attendance record',
    description:
      'Soft-deletes the whole day for that employee (including superseded versions) and unwinds ' +
      'what it caused: any food allowance already credited is reversed against the ledger rows ' +
      'that were actually written, and leave debited or cancelled for the day is restored. ' +
      "Blocked for today's date, future dates, and once payroll exists for that month.",
  })
  async deleteAttendance(
    @Param('attendanceId', ParseUUIDPipe) attendanceId: string,
    @Request() req: RequestWithTimezone & { user: { id: string } },
  ) {
    return await this.attendanceService.deleteAttendance(attendanceId, req.user.id, req.timezone);
  }

  @Post('approval')
  @RequiredAnyPermission('attendance.approve', 'attendance.reject')
  @ApiOperation({
    summary: 'Approve attendance',
    description: 'Approves or rejects attendance records in bulk.',
  })
  async attendanceApproval(
    @Request()
    { user: { id: approvalBy, activeRole } }: { user: { id: string; activeRole?: string } },
    @Body() attendanceApprovalDto: AttendanceBulkApprovalDto,
  ) {
    const statuses = new Set(attendanceApprovalDto.approvals.map((a) => a.approvalStatus));
    for (const status of statuses) {
      await this.managedUsersService.assertPermission(
        approvalBy,
        activeRole,
        ATTENDANCE_APPROVAL_PERMISSIONS[status as ApprovalStatus],
      );
    }
    return this.attendanceService.handleBulkAttendanceApproval({
      ...attendanceApprovalDto,
      approvalBy,
    });
  }
}
