import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CandidateModule } from '../candidates/candidate.module';
import { McqQuestionEntity } from './entities/mcq-question.entity';
import { ApplicationTestEntity } from './entities/application-test.entity';
import { McqQuestionService } from './mcq-question.service';
import { ApplicationTestService } from './application-test.service';
import { CandidateTestService } from './candidate-test.service';
import { McqQuestionController } from './mcq-question.controller';
import { ApplicationTestController } from './application-test.controller';
import { CandidateTestController } from './candidate-test.controller';

/** Recruitment MCQ: the question bank, and the tests HR sends and candidates take. */
@Module({
  imports: [TypeOrmModule.forFeature([McqQuestionEntity, ApplicationTestEntity]), CandidateModule],
  controllers: [McqQuestionController, ApplicationTestController, CandidateTestController],
  providers: [McqQuestionService, ApplicationTestService, CandidateTestService],
  exports: [ApplicationTestService],
})
export class McqModule {}
