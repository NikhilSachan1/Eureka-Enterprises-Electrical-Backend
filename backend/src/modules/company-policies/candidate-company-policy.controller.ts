import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthGuard } from '../candidates/guards/candidate-auth.guard';
import { CompanyPolicyService } from './company-policy.service';

/** The company policies, for a signed-in candidate reading an offer. */
@Public()
@UseGuards(CandidateAuthGuard)
@ApiBearerAuth('JWT-auth')
@ApiTags('Careers - Company Policies')
@Controller('career/policies')
export class CandidateCompanyPolicyController {
  constructor(private readonly service: CompanyPolicyService) {}

  @Get()
  @ApiOperation({ summary: 'The active company policies, in order' })
  list() {
    return this.service.listActive();
  }
}
