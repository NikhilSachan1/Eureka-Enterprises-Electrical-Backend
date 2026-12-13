import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthGuard } from '../candidates/guards/candidate-auth.guard';
import { CurrentCandidate } from '../candidates/decorators/current-candidate.decorator';
import { ApplicationOfferService } from './application-offer.service';
import { CounterOfferDto, OfferReasonDto } from './dto';
import { AcceptLetterDto } from '../joinings/dto';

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

  @Get(':id/letter')
  @ApiOperation({ summary: 'A link to the offer letter PDF' })
  letter(@CurrentCandidate('id') candidateId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.letterForCandidate(candidateId, id);
  }

  @Post(':id/accept')
  @ApiOperation({ summary: 'Accept the offer letter and the company policies' })
  accept(
    @CurrentCandidate('id') candidateId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptLetterDto,
  ) {
    return this.service.accept(candidateId, id, dto);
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
  @ApiOperation({
    summary: 'Ask for changes: salary, joining date, notice period or anything else',
  })
  counter(
    @CurrentCandidate('id') candidateId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CounterOfferDto,
  ) {
    return this.service.counter(candidateId, id, dto);
  }
}
