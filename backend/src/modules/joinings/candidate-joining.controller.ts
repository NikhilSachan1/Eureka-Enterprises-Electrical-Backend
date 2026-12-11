import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthGuard } from '../candidates/guards/candidate-auth.guard';
import { CurrentCandidate } from '../candidates/decorators/current-candidate.decorator';
import { ApplicationJoiningService } from './application-joining.service';

/** The signed-in candidate's joining letter, under the offer it comes from. */
@Public()
@UseGuards(CandidateAuthGuard)
@ApiBearerAuth('JWT-auth')
@ApiTags('Careers - Joining')
@Controller('career/offers/:offerId/joining')
export class CandidateJoiningController {
  constructor(private readonly service: ApplicationJoiningService) {}

  @Get()
  @ApiOperation({ summary: 'The joining letter of this offer, if HR sent it' })
  get(
    @CurrentCandidate('id') candidateId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.service.getForCandidate(candidateId, offerId);
  }

  @Get('letter')
  @ApiOperation({ summary: 'A link to the joining letter PDF' })
  letter(
    @CurrentCandidate('id') candidateId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.service.letterForCandidate(candidateId, offerId);
  }

  @Post('accept')
  @ApiOperation({ summary: 'Accept the joining letter' })
  accept(
    @CurrentCandidate('id') candidateId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.service.accept(candidateId, offerId);
  }
}
