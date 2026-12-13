import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { JOB_APPLICATION_PERMISSIONS } from '../job-applications/constants/job-application.constants';
import { ApplicationJoiningService } from './application-joining.service';
import { MarkJoinedDto, SendJoiningLetterDto } from './dto';

@ApiTags('Recruitment - Joining')
@ApiBearerAuth('JWT-auth')
@Controller('job-applications/:applicationId/joining')
export class ApplicationJoiningController {
  constructor(private readonly service: ApplicationJoiningService) {}

  @Get()
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'The appointment letter, if sent, and what HR can do now' })
  panel(@Param('applicationId', ParseUUIDPipe) applicationId: string) {
    return this.service.panelFor(applicationId);
  }

  @Get('letter')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'A link to the appointment letter PDF (a draft before it is sent)' })
  letter(@Param('applicationId', ParseUUIDPipe) applicationId: string) {
    return this.service.letterForHr(applicationId);
  }

  @Post('letter')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Send the appointment letter of the accepted offer' })
  send(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: SendJoiningLetterDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.send(applicationId, dto, userId);
  }

  @Post('joined')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: 'The candidate joined: make them an employee and mark the application Hired',
  })
  joined(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: MarkJoinedDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.markJoined(applicationId, dto, userId);
  }
}
