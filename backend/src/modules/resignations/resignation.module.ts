import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharedModule } from '../shared/shared.module';
import { FilesModule } from '../common/file-upload/files.module';
import { JobOpeningModule } from '../job-openings/job-opening.module';
import { FinalSettlementModule } from '../final-settlements/final-settlement.module';
import { ResignationEntity } from './entities/resignation.entity';
import { ResignationService } from './resignation.service';
import { ResignationLetterService } from './resignation-letter.service';
import { MyResignationController } from './my-resignation.controller';
import { ResignationController } from './resignation.controller';

/** Resignations: the first step of an employee's exit, before the full and final settlement. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ResignationEntity]),
    SharedModule,
    FilesModule,
    JobOpeningModule,
    FinalSettlementModule,
  ],
  // "resignations/me" has to be matched before "resignations/:id".
  controllers: [MyResignationController, ResignationController],
  providers: [ResignationService, ResignationLetterService],
})
export class ResignationModule {}
