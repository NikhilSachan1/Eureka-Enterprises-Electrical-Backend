import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CandidateModule } from '../candidates/candidate.module';
import { CompanyPolicyEntity } from './entities/company-policy.entity';
import { CompanyPolicyVersionEntity } from './entities/company-policy-version.entity';
import { CompanyPolicyService } from './company-policy.service';
import { CompanyPolicyController } from './company-policy.controller';
import { CandidateCompanyPolicyController } from './candidate-company-policy.controller';

/** Company policy sections: HR edits them, employees and candidates read them, letters print them. */
@Module({
  imports: [
    TypeOrmModule.forFeature([CompanyPolicyEntity, CompanyPolicyVersionEntity]),
    CandidateModule,
  ],
  controllers: [CompanyPolicyController, CandidateCompanyPolicyController],
  providers: [CompanyPolicyService],
  exports: [CompanyPolicyService],
})
export class CompanyPolicyModule {}
