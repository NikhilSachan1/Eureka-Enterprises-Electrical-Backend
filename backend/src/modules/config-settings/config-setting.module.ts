import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigSettingService } from './config-setting.service';
import { ConfigOptionService } from './config-option.service';
import { ConfigSettingController } from './config-setting.controller';
import { ConfigSettingRepository } from './config-setting.repository';
import { ConfigSettingEntity } from './entities/config-setting.entity';
import { ConfigurationsModule } from '../configurations/configuration.module';
import { UtilityService } from '../../utils/utility/utility.service';
import { SharedModule } from '../../modules/shared/shared.module';
import { IsLeaveConfigValidConstraint } from './decorators/config-value.decorator';

@Module({
  imports: [
    TypeOrmModule.forFeature([ConfigSettingEntity]),
    forwardRef(() => ConfigurationsModule),
    SharedModule,
  ],
  providers: [
    ConfigSettingService,
    ConfigOptionService,
    ConfigSettingRepository,
    UtilityService,
    IsLeaveConfigValidConstraint,
  ],
  exports: [ConfigSettingService],
  controllers: [ConfigSettingController],
})
export class ConfigSettingsModule {}
