import { Module } from '@nestjs/common';
import { UserDelegationModule } from '../user-delegations/user-delegation.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PayrollEntity } from './entities/payroll.entity';
import { PayrollStatusLogEntity } from './entities/payroll-status-log.entity';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';
import { PayrollRepository } from './payroll.repository';
import { PayslipService } from './payslip/payslip.service';
import { SalaryBankReportService } from './bank-report/salary-bank-report.service';
import { PayrollCalculationService } from './payroll-calculation.service';
import { PayrollRulesService } from './payroll-rules.service';
import { SharedModule } from '../shared/shared.module';
import { ConfigurationsModule } from '../configurations/configuration.module';
import { ConfigSettingsModule } from '../config-settings/config-setting.module';
import { LeaveBalancesModule } from '../leave-balances/leave-balances.module';
import { EmailModule } from '../common/email/email.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([PayrollEntity, PayrollStatusLogEntity]),
    SharedModule,
    ConfigurationsModule,
    ConfigSettingsModule,
    LeaveBalancesModule,
    EmailModule,
    UserDelegationModule,
  ],
  controllers: [PayrollController],
  providers: [
    PayrollService,
    PayrollCalculationService,
    PayrollRulesService,
    PayrollRepository,
    PayslipService,
    SalaryBankReportService,
  ],
  exports: [PayrollService, PayrollRepository, PayslipService, PayrollCalculationService],
})
export class PayrollModule {}
