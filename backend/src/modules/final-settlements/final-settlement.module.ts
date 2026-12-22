import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharedModule } from '../shared/shared.module';
import { FilesModule } from '../common/file-upload/files.module';
import { JobOpeningModule } from '../job-openings/job-opening.module';
import { PayrollModule } from '../payroll/payroll.module';
import { LeaveBalancesModule } from '../leave-balances/leave-balances.module';
import { FinalSettlementEntity } from './entities/final-settlement.entity';
import { FinalSettlementService } from './final-settlement.service';
import { FinalSettlementCalculatorService } from './final-settlement-calculator.service';
import { FinalSettlementDocumentService } from './final-settlement-document.service';
import { FinalSettlementController } from './final-settlement.controller';

/** Full and final settlement: the last step of an employee's exit, after the resignation. */
@Module({
  imports: [
    TypeOrmModule.forFeature([FinalSettlementEntity]),
    SharedModule,
    FilesModule,
    JobOpeningModule,
    PayrollModule,
    LeaveBalancesModule,
  ],
  controllers: [FinalSettlementController],
  providers: [
    FinalSettlementService,
    FinalSettlementCalculatorService,
    FinalSettlementDocumentService,
  ],
  exports: [FinalSettlementService],
})
export class FinalSettlementModule {}
