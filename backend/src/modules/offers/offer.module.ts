import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { McqModule } from '../mcq/mcq.module';
import { CandidateModule } from '../candidates/candidate.module';
import { SalaryStructureModule } from '../salary-structures/salary-structure.module';
import { JobOpeningModule } from '../job-openings/job-opening.module';
import { ApplicationOfferEntity } from './entities/application-offer.entity';
import { ApplicationOfferService } from './application-offer.service';
import { ApplicationOfferController } from './application-offer.controller';
import { CandidateOfferController } from './candidate-offer.controller';

/** Recruitment offers: HR sends and revises them, the candidate accepts, declines or counters. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ApplicationOfferEntity]),
    McqModule,
    CandidateModule,
    SalaryStructureModule,
    JobOpeningModule,
  ],
  controllers: [ApplicationOfferController, CandidateOfferController],
  providers: [ApplicationOfferService],
  exports: [ApplicationOfferService],
})
export class OfferModule {}
