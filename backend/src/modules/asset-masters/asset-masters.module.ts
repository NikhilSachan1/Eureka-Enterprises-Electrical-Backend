import { Module, forwardRef } from '@nestjs/common';
import { AssetMastersService } from './asset-masters.service';
import { AssetMastersController } from './asset-masters.controller';
import { AssetMastersRepository } from './asset-masters.repository';
import { AssetReportPdfService } from './asset-report-pdf.service';
import { AssetCertificateAnnexureService } from './asset-certificate-annexure.service';
import { FilesModule } from '../common/file-upload/files.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AssetMasterEntity } from './entities/asset-master.entity';
import { AssetFilesModule } from '../asset-files/asset-files.module';
import { AssetEventsModule } from '../asset-events/asset-events.module';
import { AssetVersionsModule } from '../asset-versions/asset-versions.module';
import { SharedModule } from '../shared/shared.module';
import { ExpenseTrackerModule } from '../expense-tracker/expense-tracker.module';
import { WhatsAppModule } from '../common/whatsapp/whatsapp.module';
import { EmailModule } from '../common/email/email.module';
import { UsersModule } from '../users/user.module';
import { UserDelegationModule } from '../user-delegations/user-delegation.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([AssetMasterEntity]),
    AssetFilesModule,
    AssetEventsModule,
    AssetVersionsModule,
    SharedModule,
    forwardRef(() => ExpenseTrackerModule),
    WhatsAppModule,
    EmailModule,
    UsersModule,
    FilesModule,
    UserDelegationModule,
  ],
  controllers: [AssetMastersController],
  providers: [
    AssetMastersService,
    AssetMastersRepository,
    AssetReportPdfService,
    AssetCertificateAnnexureService,
  ],
  exports: [AssetMastersService],
})
export class AssetMastersModule {}
