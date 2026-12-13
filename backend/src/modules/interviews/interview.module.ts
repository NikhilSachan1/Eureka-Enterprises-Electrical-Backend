import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { McqModule } from '../mcq/mcq.module';
import { ApplicationInterviewEntity } from './entities/application-interview.entity';
import { ApplicationInterviewService } from './application-interview.service';
import { ApplicationInterviewController } from './application-interview.controller';

/** Recruitment interviews: the rounds HR schedules for an application. */
@Module({
  imports: [TypeOrmModule.forFeature([ApplicationInterviewEntity]), McqModule],
  controllers: [ApplicationInterviewController],
  providers: [ApplicationInterviewService],
  exports: [ApplicationInterviewService],
})
export class InterviewModule {}
