import { Module } from '@nestjs/common';
import { LeaveBalancesModule } from '../leave-balances/leave-balances.module';
import { SettlementEntryService } from './settlement-entry.service';

/** Apart from the settlement module, which needs payroll: the expense modules import this one. */
@Module({
  imports: [LeaveBalancesModule],
  providers: [SettlementEntryService],
  exports: [SettlementEntryService],
})
export class SettlementEntryModule {}
