import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthGuard } from '../candidates/guards/candidate-auth.guard';
import { CurrentCandidate } from '../candidates/decorators/current-candidate.decorator';
import { JobApplicationService } from './job-application.service';
import { ApplyJobDto } from './dto/apply-job.dto';

/** The signed-in candidate's own applications. */
@Public()
@UseGuards(CandidateAuthGuard)
@ApiBearerAuth('JWT-auth')
@ApiTags('Careers - Applications')
@Controller('career/applications')
export class CandidateApplicationController {
  constructor(private readonly service: JobApplicationService) {}

  @Get()
  @ApiOperation({ summary: 'My applications with their job and status, plus counts' })
  list(@CurrentCandidate('id') candidateId: string) {
    return this.service.listForCandidate(candidateId);
  }

  @Post()
  @ApiOperation({ summary: 'Apply for an open job (profile must be complete)' })
  apply(@CurrentCandidate('id') candidateId: string, @Body() dto: ApplyJobDto) {
    return this.service.apply(candidateId, dto.jobOpeningId);
  }

  @Patch(':id/withdraw')
  @ApiOperation({ summary: 'Withdraw one of my applications' })
  withdraw(@CurrentCandidate('id') candidateId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.withdraw(candidateId, id);
  }
}
