import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JobOpeningEntity } from './entities/job-opening.entity';
import { JobOpeningRepository } from './job-opening.repository';
import { JobOpeningService } from './job-opening.service';
import { JobOpeningController } from './job-opening.controller';
import { PublicCareersController } from './public-careers.controller';
import { ConfigurationsModule } from '../configurations/configuration.module';
import { ConfigSettingsModule } from '../config-settings/config-setting.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([JobOpeningEntity]),
    ConfigurationsModule,
    ConfigSettingsModule,
  ],
  controllers: [JobOpeningController, PublicCareersController],
  providers: [JobOpeningRepository, JobOpeningService],
  exports: [JobOpeningService],
})
export class JobOpeningModule {}
