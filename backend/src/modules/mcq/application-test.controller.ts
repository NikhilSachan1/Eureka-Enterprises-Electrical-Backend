import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { JOB_APPLICATION_PERMISSIONS } from '../job-applications/constants/job-application.constants';
import { ApplicationTestService } from './application-test.service';
import { CancelTestDto, ChangeTestResultDto, DecideTestDto, SendTestDto } from './dto';

@ApiTags('Recruitment - Application Tests')
@ApiBearerAuth('JWT-auth')
@Controller('job-applications/:applicationId/tests')
export class ApplicationTestController {
  constructor(private readonly service: ApplicationTestService) {}

  @Get()
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "An application's tests, newest first, with answers once scored" })
  list(@Param('applicationId', ParseUUIDPipe) applicationId: string) {
    return this.service.listForApplication(applicationId);
  }

  @Post()
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Send a test to a shortlisted application' })
  send(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: SendTestDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.send(applicationId, dto, userId);
  }

  @Patch(':testId/cancel')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Cancel a test that is not yet submitted' })
  cancel(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('testId', ParseUUIDPipe) testId: string,
    @Body() dto: CancelTestDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.cancel(applicationId, testId, dto, userId);
  }

  @Patch(':testId/decision')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Pass or fail a submitted test' })
  decide(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('testId', ParseUUIDPipe) testId: string,
    @Body() dto: DecideTestDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.decide(applicationId, testId, dto, userId);
  }

  @Patch(':testId/result-change')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Correct a pass or fail given by mistake (reason needed)' })
  changeResult(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('testId', ParseUUIDPipe) testId: string,
    @Body() dto: ChangeTestResultDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.changeResult(applicationId, testId, dto, userId);
  }
}
