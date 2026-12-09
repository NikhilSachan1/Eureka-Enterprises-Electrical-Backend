import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CandidateModule } from '../candidates/candidate.module';
import { JobOpeningModule } from '../job-openings/job-opening.module';
import { JobApplicationEntity } from './entities/job-application.entity';
import { JobApplicationRepository } from './job-application.repository';
import { JobApplicationService } from './job-application.service';
import { CandidateApplicationController } from './candidate-application.controller';

/** Applications for job openings. HR's pipeline screens join here in a later phase. */
@Module({
  imports: [TypeOrmModule.forFeature([JobApplicationEntity]), CandidateModule, JobOpeningModule],
  controllers: [CandidateApplicationController],
  providers: [JobApplicationRepository, JobApplicationService],
  exports: [JobApplicationService],
})
export class JobApplicationModule {}
