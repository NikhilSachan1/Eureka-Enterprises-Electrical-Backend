import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { JOB_APPLICATION_PERMISSIONS } from '../job-applications/constants/job-application.constants';
import { ApplicationOfferService } from './application-offer.service';
import { AmendOfferDto, OfferReasonDto, SendOfferDto } from './dto';

@ApiTags('Recruitment - Application Offers')
@ApiBearerAuth('JWT-auth')
@Controller('job-applications/:applicationId/offers')
export class ApplicationOfferController {
  constructor(private readonly service: ApplicationOfferService) {}

  @Get()
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "An application's offer versions, newest first" })
  list(@Param('applicationId', ParseUUIDPipe) applicationId: string) {
    return this.service.listForApplication(applicationId);
  }

  @Get(':offerId/letter')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'A link to the offer letter PDF of one version' })
  letter(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.service.letterForHr(applicationId, offerId);
  }

  @Post()
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Send an offer (moves the application to Offered)' })
  send(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: SendOfferDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.send(applicationId, dto, userId);
  }

  @Post(':offerId/revise')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Send a new version in place of the open offer' })
  revise(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() dto: SendOfferDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.revise(applicationId, offerId, dto, userId);
  }

  @Patch(':offerId/keep')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Answer a counter and keep the same terms' })
  keep(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() dto: OfferReasonDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.keep(applicationId, offerId, dto, userId);
  }

  @Patch(':offerId/withdraw')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Take the offer back (application returns to Interview)' })
  withdraw(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() dto: OfferReasonDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.withdraw(applicationId, offerId, dto, userId);
  }

  @Patch(':offerId/amend')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: 'Change the terms of an accepted offer (joining date, probation, notice...)',
  })
  amend(
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() dto: AmendOfferDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.amend(applicationId, offerId, dto, userId);
  }
}
