import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthGuard } from '../candidates/guards/candidate-auth.guard';
import { CurrentCandidate } from '../candidates/decorators/current-candidate.decorator';
import { CandidateTestService } from './candidate-test.service';
import { SaveTestAnswersDto } from './dto';

/** The signed-in candidate's tests. */
@Public()
@UseGuards(CandidateAuthGuard)
@ApiBearerAuth('JWT-auth')
@ApiTags('Careers - Tests')
@Controller('career/tests')
export class CandidateTestController {
  constructor(private readonly service: CandidateTestService) {}

  @Get(':id')
  @ApiOperation({ summary: 'A test: rules before start, questions while running, score after' })
  get(@CurrentCandidate('id') candidateId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(candidateId, id);
  }

  @Post(':id/start')
  @ApiOperation({ summary: 'Start the test and its timer' })
  start(@CurrentCandidate('id') candidateId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.start(candidateId, id);
  }

  @Put(':id/answers')
  @ApiOperation({ summary: 'Save answers so far' })
  saveAnswers(
    @CurrentCandidate('id') candidateId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveTestAnswersDto,
  ) {
    return this.service.saveAnswers(candidateId, id, dto.answers ?? {});
  }

  @Post(':id/away')
  @ApiOperation({ summary: 'Record that the candidate left the test tab' })
  recordAway(@CurrentCandidate('id') candidateId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.recordAway(candidateId, id);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: 'Submit the test' })
  submit(
    @CurrentCandidate('id') candidateId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveTestAnswersDto,
  ) {
    return this.service.submit(candidateId, id, dto.answers ?? {});
  }
}
