import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { JOB_APPLICATION_PERMISSIONS } from '../job-applications/constants/job-application.constants';
import { ApplicationInterviewService } from './application-interview.service';
import {
  CancelInterviewDto,
  ChangeInterviewResultDto,
  InterviewFeedbackDto,
  InterviewResultDto,
  RescheduleInterviewDto,
  ScheduleInterviewDto,
} from './dto';

@ApiTags('Recruitment - Application Interviews')
@ApiBearerAuth('JWT-auth')
@Controller('job-applications/:applicationId/interviews')
export class ApplicationInterviewController {
  constructor(private readonly service: ApplicationInterviewService) {}

  @Get()
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "An application's interview rounds, in order, with HR's feedback" })
  list(@Param('applicationId', ParseUUIDPipe) applicationId: string) {
    return this.service.listForApplication(applicationId);
  }

  @Post()
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Schedule the next interview round' })
  schedule(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: ScheduleInterviewDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.schedule(applicationId, dto, userId);
  }

  @Patch(':interviewId/reschedule')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Change the time or details of a scheduled round' })
  reschedule(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('interviewId', ParseUUIDPipe) interviewId: string,
    @Body() dto: RescheduleInterviewDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.reschedule(applicationId, interviewId, dto, userId);
  }

  @Patch(':interviewId/cancel')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Cancel a round that has no result' })
  cancel(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('interviewId', ParseUUIDPipe) interviewId: string,
    @Body() dto: CancelInterviewDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.cancel(applicationId, interviewId, dto, userId);
  }

  @Patch(':interviewId/feedback')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Write or edit the internal feedback (marks the round as held)' })
  feedback(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('interviewId', ParseUUIDPipe) interviewId: string,
    @Body() dto: InterviewFeedbackDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.saveFeedback(applicationId, interviewId, dto, userId);
  }

  @Patch(':interviewId/result')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Pass, fail or put a held round on hold' })
  result(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('interviewId', ParseUUIDPipe) interviewId: string,
    @Body() dto: InterviewResultDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.giveResult(applicationId, interviewId, dto, userId);
  }

  @Patch(':interviewId/result-change')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Correct a pass or fail given by mistake, or put it back on hold' })
  changeResult(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('interviewId', ParseUUIDPipe) interviewId: string,
    @Body() dto: ChangeInterviewResultDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.changeResult(applicationId, interviewId, dto, userId);
  }
}
