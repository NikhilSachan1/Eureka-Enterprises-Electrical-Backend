import {
  BadRequestException,
  Controller,
  Post,
  Body,
  Request,
  UseInterceptors,
  Get,
  Query,
} from '@nestjs/common';
import { LeaveApplicationsService } from './leave-applications.service';
import { ApiTags, ApiBearerAuth, ApiResponse, ApiOperation } from '@nestjs/swagger';
import {
  CreateLeaveApplicationDto,
  ForceLeaveApplicationDto,
  GetLeaveApplicationsDto,
  LeaveApplicationListResponseDto,
  GroupedLeaveApplicationListResponseDto,
  GetLeaveHolidaysDto,
  LeaveBulkApprovalDto,
} from './dto';
import {
  ApprovalStatus,
  LEAVE_APPROVAL_PERMISSIONS,
  LeaveApplicationType,
} from './constants/leave-application.constants';
import { ManagedUsersService } from '../user-delegations/managed-users.service';
import { EntrySourceType } from 'src/utils/master-constants/master-constants';
import { DetectSource } from '../attendance/decorators/source-detector.decorator';
import { LeaveUserInterceptor } from './interceptors/leave-user.interceptor';
import { RequestWithTimezone } from './leave-applications.types';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';

@ApiTags('Leave')
@ApiBearerAuth('JWT-auth')
@Controller('leave')
export class LeaveApplicationsController {
  constructor(
    private readonly leaveApplicationsService: LeaveApplicationsService,
    private readonly managedUsersService: ManagedUsersService,
  ) {}

  @Post('apply')
  @RequiredPermission('leave.apply')
  @ApiOperation({
    summary: 'Apply for leave',
    description: 'Creates a new leave application for the authenticated employee.',
  })
  applyLeave(
    @Request() req: RequestWithTimezone,
    @Body() createLeaveApplicationDto: CreateLeaveApplicationDto,
    @DetectSource() sourceType: EntrySourceType,
  ) {
    return this.leaveApplicationsService.applyLeave({
      ...createLeaveApplicationDto,
      leaveApplicationType: LeaveApplicationType.SELF,
      userId: req.user.id,
      createdBy: req.user.id,
      entrySourceType: sourceType,
      timezone: req.timezone,
    });
  }

  @Post('force')
  @RequiredPermission('leave.force')
  @ApiOperation({
    summary: 'Force leave application',
    description: 'Creates a forced leave application for an employee (typically by HR/admin).',
  })
  async forceLeaveApplication(
    @Request() req: RequestWithTimezone,
    @Body() forceLeaveApplicationDto: ForceLeaveApplicationDto,
    @DetectSource() sourceType: EntrySourceType,
  ) {
    return this.leaveApplicationsService.forceLeaveApplication({
      ...forceLeaveApplicationDto,
      leaveApplicationType: LeaveApplicationType.FORCED,
      createdBy: req.user.id,
      entrySourceType: sourceType,
      timezone: req.timezone,
    });
  }

  @Get()
  @UseInterceptors(LeaveUserInterceptor)
  @ApiOperation({
    summary: 'Get leave applications',
    description:
      'Retrieves a list of leave applications. Returns grouped or flat list based on query parameters.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns grouped or flat leave applications based on "grouped" query param. Default is grouped=true.',
    schema: {
      oneOf: [
        { $ref: '#/components/schemas/GroupedLeaveApplicationListResponseDto' },
        { $ref: '#/components/schemas/LeaveApplicationListResponseDto' },
      ],
    },
  })
  async getLeaveApplications(
    @Query() filters: GetLeaveApplicationsDto,
  ): Promise<LeaveApplicationListResponseDto | GroupedLeaveApplicationListResponseDto> {
    return this.leaveApplicationsService.getLeaveApplications(filters);
  }

  @Get('groups')
  @UseInterceptors(LeaveUserInterceptor)
  @ApiOperation({
    summary: 'Get leave applications grouped per submission',
    description:
      'One row per leave submission (apply / force) with its days that match the filters; each day keeps its own approval status. Paginated per application.',
  })
  async getLeaveApplicationGroups(@Query() filters: GetLeaveApplicationsDto) {
    return this.leaveApplicationsService.getLeaveApplicationGroups(filters);
  }

  @Get('holidays')
  @ApiOperation({
    summary: 'Holiday calendar for a financial year',
    description:
      'Every holiday (date and name) of the year, for disabling holiday dates in the leave date pickers. Leave cannot be applied on these days.',
  })
  getHolidays(@Query() query: GetLeaveHolidaysDto) {
    return this.leaveApplicationsService.getHolidayCalendar(query.financialYear);
  }

  /**
   * No route-level permission: anyone may cancel their own pending leave (the service refuses
   * someone else's). Approve and reject are checked here, per status asked for.
   */
  @Post('approval')
  @ApiOperation({
    summary: 'Approve leave applications',
    description: 'Approves or rejects leave applications in bulk.',
  })
  async leaveApproval(
    @Request() req: RequestWithTimezone,
    @Body() leaveBulkApprovalDto: LeaveBulkApprovalDto,
  ) {
    const statuses = new Set(leaveBulkApprovalDto.approvals.map((a) => a.approvalStatus));
    for (const status of statuses) {
      if (status === ApprovalStatus.CANCELLED) continue;
      const permission = LEAVE_APPROVAL_PERMISSIONS[status as ApprovalStatus];
      if (!permission) throw new BadRequestException(`Unsupported approval status: ${status}`);
      await this.managedUsersService.assertPermission(req.user.id, req.user.activeRole, permission);
    }
    return this.leaveApplicationsService.handleBulkLeaveApplicationApproval({
      ...leaveBulkApprovalDto,
      approvalBy: req.user.id,
      timezone: req.timezone,
    });
  }
}
