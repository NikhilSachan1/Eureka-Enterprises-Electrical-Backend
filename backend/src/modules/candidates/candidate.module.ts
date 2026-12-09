import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharedModule } from '../shared/shared.module';
import { EmailModule } from '../common/email/email.module';
import { FilesModule } from '../common/file-upload/files.module';
import { JobOpeningModule } from '../job-openings/job-opening.module';
import { CandidateEntity } from './entities/candidate.entity';
import { CandidateProfileEntity } from './entities/candidate-profile.entity';
import { CandidateDocumentEntity } from './entities/candidate-document.entity';
import { UserEntity } from '../users/entities/user.entity';
import { CandidateEligibilityService } from './candidate-eligibility.service';
import { CandidateRepository } from './candidate.repository';
import { CandidateTokenService } from './candidate-token.service';
import { CandidateAuthService } from './candidate-auth.service';
import { CandidateAuthGuard } from './guards/candidate-auth.guard';
import { CandidateAuthController } from './candidate-auth.controller';
import { CandidateProfileRepository } from './candidate-profile.repository';
import { CandidateProfileService } from './candidate-profile.service';
import { CandidateProfileController } from './candidate-profile.controller';

/** Careers-portal accounts and profiles. JwtService comes from the global JwtModule in AuthModule. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      CandidateEntity,
      CandidateProfileEntity,
      CandidateDocumentEntity,
      UserEntity,
    ]),
    SharedModule,
    EmailModule,
    FilesModule,
    JobOpeningModule,
  ],
  controllers: [CandidateAuthController, CandidateProfileController],
  providers: [
    CandidateRepository,
    CandidateTokenService,
    CandidateEligibilityService,
    CandidateAuthService,
    CandidateAuthGuard,
    CandidateProfileRepository,
    CandidateProfileService,
  ],
  exports: [
    CandidateRepository,
    CandidateTokenService,
    CandidateAuthGuard,
    CandidateProfileService,
  ],
})
export class CandidateModule {}
