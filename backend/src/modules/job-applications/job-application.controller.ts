import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { JobApplicationReviewService } from './job-application-review.service';
import { GetJobApplicationsDto } from './dto/get-job-applications.dto';
import { UpdateJobApplicationStatusDto } from './dto/update-job-application-status.dto';
import { ReopenJobApplicationDto } from './dto/reopen-job-application.dto';
import { SkipJobApplicationStageDto } from './dto/skip-job-application-stage.dto';
import { JOB_APPLICATION_PERMISSIONS } from './constants/job-application.constants';

/** HR's view of applications. */
@ApiTags('Recruitment - Applications')
@ApiBearerAuth('JWT-auth')
@Controller('job-applications')
export class JobApplicationController {
  constructor(private readonly service: JobApplicationReviewService) {}

  @Get()
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'List applications, newest first' })
  list(@Query() query: GetJobApplicationsDto) {
    return this.service.list(query);
  }

  @Get('job-options')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'Jobs that have applications, for the job filter' })
  jobOptions() {
    return this.service.jobOptions();
  }

  @Get(':id')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'One application: profile as sent, job, history and allowed moves' })
  getDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getDetail(id);
  }

  @Get(':id/documents/:documentId/url')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'A short-lived link to a file sent with the application' })
  getDocumentUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.service.getDocumentUrl(id, documentId);
  }

  @Patch(':id/status')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Move an application: review, shortlist or reject (reason needed)' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateJobApplicationStatusDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.updateStatus(id, dto, userId);
  }

  @Patch(':id/reopen')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Reopen a rejected application (reason needed)' })
  reopen(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReopenJobApplicationDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.reopen(id, dto, userId);
  }

  @Patch(':id/skip')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Skip the MCQ test or the interviews (reason needed)' })
  skip(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SkipJobApplicationStageDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.skip(id, dto, userId);
  }
}
