import { Module, forwardRef } from '@nestjs/common';
import { FuelExpenseService } from './fuel-expense.service';
import { FuelExpenseController } from './fuel-expense.controller';
import { FuelExpenseRepository } from './fuel-expense.repository';
import { FuelExpenseEntity } from './entities/fuel-expense.entity';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharedModule } from '../shared/shared.module';
import { FuelExpenseFilesModule } from '../fuel-expense-files/fuel-expense-files.module';
import { VehicleMastersModule } from '../vehicle-masters/vehicle-masters.module';
import { VehicleVersionsModule } from '../vehicle-versions/vehicle-versions.module';
import { CardsModule } from '../cards/cards.module';
import { UsersModule } from '../users/user.module';
import { ConfigurationsModule } from '../configurations/configuration.module';
import { ConfigSettingsModule } from '../config-settings/config-setting.module';
import { DateTimeModule } from 'src/utils/datetime';
import { EmailModule } from '../common/email/email.module';
import { CompanyBankAccountModule } from '../company-bank-accounts/company-bank-account.module';
import { PetroCardWalletModule } from '../petro-card-wallet/petro-card-wallet.module';

import { SettlementEntryModule } from '../final-settlements/settlement-entry.module';
import { UserDelegationModule } from '../user-delegations/user-delegation.module';

@Module({
  imports: [
    UserDelegationModule,
    TypeOrmModule.forFeature([FuelExpenseEntity]),
    SharedModule,
    FuelExpenseFilesModule,
    VehicleMastersModule,
    VehicleVersionsModule,
    forwardRef(() => CardsModule),
    UsersModule,
    ConfigurationsModule,
    ConfigSettingsModule,
    DateTimeModule,
    EmailModule,
    CompanyBankAccountModule,
    SettlementEntryModule,
    PetroCardWalletModule,
  ],
  controllers: [FuelExpenseController],
  providers: [FuelExpenseService, FuelExpenseRepository],
  exports: [FuelExpenseService],
})
export class FuelExpenseModule {}
