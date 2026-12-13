import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthGuard } from '../candidates/guards/candidate-auth.guard';
import { CurrentCandidate } from '../candidates/decorators/current-candidate.decorator';
import { ApplicationJoiningService } from './application-joining.service';
import { AcceptLetterDto } from './dto';

/** The signed-in candidate's appointment letter, under the offer it comes from. */
@Public()
@UseGuards(CandidateAuthGuard)
@ApiBearerAuth('JWT-auth')
@ApiTags('Careers - Joining')
@Controller('career/offers/:offerId/joining')
export class CandidateJoiningController {
  constructor(private readonly service: ApplicationJoiningService) {}

  @Get()
  @ApiOperation({ summary: 'The appointment letter of this offer, if HR sent it' })
  get(
    @CurrentCandidate('id') candidateId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.service.getForCandidate(candidateId, offerId);
  }

  @Get('letter')
  @ApiOperation({ summary: 'A link to the appointment letter PDF' })
  letter(
    @CurrentCandidate('id') candidateId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.service.letterForCandidate(candidateId, offerId);
  }

  @Post('accept')
  @ApiOperation({ summary: 'Accept the appointment letter and the company policies' })
  accept(
    @CurrentCandidate('id') candidateId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() dto: AcceptLetterDto,
  ) {
    return this.service.accept(candidateId, offerId, dto);
  }
}
