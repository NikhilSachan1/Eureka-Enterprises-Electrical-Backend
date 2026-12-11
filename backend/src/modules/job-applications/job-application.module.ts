import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CandidateModule } from '../candidates/candidate.module';
import { JobOpeningModule } from '../job-openings/job-opening.module';
import { FilesModule } from '../common/file-upload/files.module';
import { McqModule } from '../mcq/mcq.module';
import { InterviewModule } from '../interviews/interview.module';
import { OfferModule } from '../offers/offer.module';
import { JoiningModule } from '../joinings/joining.module';
import { JobApplicationEntity } from './entities/job-application.entity';
import { JobApplicationEventEntity } from './entities/job-application-event.entity';
import { JobApplicationSkipEntity } from './entities/job-application-skip.entity';
import { JobApplicationReviewService } from './job-application-review.service';
import { JobApplicationController } from './job-application.controller';
import { JobApplicationRepository } from './job-application.repository';
import { JobApplicationService } from './job-application.service';
import { CandidateApplicationController } from './candidate-application.controller';

/** Applications for job openings. HR's pipeline screens join here in a later phase. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      JobApplicationEntity,
      JobApplicationEventEntity,
      JobApplicationSkipEntity,
    ]),
    CandidateModule,
    JobOpeningModule,
    FilesModule,
    McqModule,
    InterviewModule,
    OfferModule,
    JoiningModule,
  ],
  controllers: [CandidateApplicationController, JobApplicationController],
  providers: [JobApplicationRepository, JobApplicationService, JobApplicationReviewService],
  exports: [JobApplicationService],
})
export class JobApplicationModule {}
