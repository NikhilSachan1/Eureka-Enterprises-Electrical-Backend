import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SharedModule } from '../shared/shared.module';
import { EmailModule } from '../common/email/email.module';
import { CandidateEntity } from './entities/candidate.entity';
import { UserEntity } from '../users/entities/user.entity';
import { CandidateEligibilityService } from './candidate-eligibility.service';
import { CandidateRepository } from './candidate.repository';
import { CandidateTokenService } from './candidate-token.service';
import { CandidateAuthService } from './candidate-auth.service';
import { CandidateAuthGuard } from './guards/candidate-auth.guard';
import { CandidateAuthController } from './candidate-auth.controller';

/** Careers-portal accounts. JwtService comes from the global JwtModule in AuthModule. */
@Module({
  imports: [TypeOrmModule.forFeature([CandidateEntity, UserEntity]), SharedModule, EmailModule],
  controllers: [CandidateAuthController],
  providers: [
    CandidateRepository,
    CandidateTokenService,
    CandidateEligibilityService,
    CandidateAuthService,
    CandidateAuthGuard,
  ],
  exports: [CandidateRepository, CandidateTokenService, CandidateAuthGuard],
})
export class CandidateModule {}
