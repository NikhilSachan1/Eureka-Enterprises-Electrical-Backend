import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { CandidateTokenService } from '../candidate-token.service';
import { CandidateRepository } from '../candidate.repository';
import { CANDIDATE_ERRORS, CandidateStatus } from '../constants/candidate.constants';
import { CandidateRequest } from '../candidate.types';

/**
 * For careers-portal routes. Use with @Public() so the employee guards step aside, then this
 * guard checks the candidate token and puts the candidate on `request.candidate`.
 */
@Injectable()
export class CandidateAuthGuard implements CanActivate {
  constructor(
    private readonly tokenService: CandidateTokenService,
    private readonly candidateRepository: CandidateRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CandidateRequest>();
    const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException(CANDIDATE_ERRORS.INVALID_SESSION);
    }

    const payload = await this.tokenService.verifyAccessToken(token);
    const candidate = await this.candidateRepository.findById(payload.id);
    if (!candidate || !candidate.isEmailVerified || candidate.status !== CandidateStatus.ACTIVE) {
      throw new UnauthorizedException(CANDIDATE_ERRORS.INVALID_SESSION);
    }

    request.candidate = { id: candidate.id, email: candidate.email };
    return true;
  }
}
