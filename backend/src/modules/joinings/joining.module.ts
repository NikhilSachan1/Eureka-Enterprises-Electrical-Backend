import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharedModule } from '../shared/shared.module';
import { FilesModule } from '../common/file-upload/files.module';
import { UsersModule } from '../users/user.module';
import { McqModule } from '../mcq/mcq.module';
import { CandidateModule } from '../candidates/candidate.module';
import { JobOpeningModule } from '../job-openings/job-opening.module';
import { CompanyPolicyModule } from '../company-policies/company-policy.module';
import { ApplicationJoiningEntity } from './entities/application-joining.entity';
import { ApplicationJoiningService } from './application-joining.service';
import { JoiningLetterService } from './joining-letter.service';
import { ApplicationJoiningController } from './application-joining.controller';
import { CandidateJoiningController } from './candidate-joining.controller';

/** Joining letters and the joining that turns a hired candidate into an employee. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ApplicationJoiningEntity]),
    SharedModule,
    FilesModule,
    UsersModule,
    McqModule,
    CandidateModule,
    JobOpeningModule,
    CompanyPolicyModule,
  ],
  controllers: [ApplicationJoiningController, CandidateJoiningController],
  providers: [ApplicationJoiningService, JoiningLetterService],
  exports: [ApplicationJoiningService, JoiningLetterService],
})
export class JoiningModule {}
