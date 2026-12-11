import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthGuard } from '../candidates/guards/candidate-auth.guard';
import { CurrentCandidate } from '../candidates/decorators/current-candidate.decorator';
import { ApplicationOfferService } from './application-offer.service';
import { CounterOfferDto, OfferReasonDto } from './dto';

/** The signed-in candidate's offers. */
@Public()
@UseGuards(CandidateAuthGuard)
@ApiBearerAuth('JWT-auth')
@ApiTags('Careers - Offers')
@Controller('career/offers')
export class CandidateOfferController {
  constructor(private readonly service: ApplicationOfferService) {}

  @Get(':id')
  @ApiOperation({ summary: 'An offer with all its terms' })
  get(@CurrentCandidate('id') candidateId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.getForCandidate(candidateId, id);
  }

  @Post(':id/accept')
  @ApiOperation({ summary: 'Accept the offer' })
  accept(@CurrentCandidate('id') candidateId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.accept(candidateId, id);
  }

  @Post(':id/decline')
  @ApiOperation({ summary: 'Decline the offer (closes the application)' })
  decline(
    @CurrentCandidate('id') candidateId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OfferReasonDto,
  ) {
    return this.service.decline(candidateId, id, dto);
  }

  @Post(':id/counter')
  @ApiOperation({ summary: 'Ask for a different salary or joining date' })
  counter(
    @CurrentCandidate('id') candidateId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CounterOfferDto,
  ) {
    return this.service.counter(candidateId, id, dto);
  }
}
