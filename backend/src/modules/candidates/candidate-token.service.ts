import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Environments } from 'env-configs';
import {
  CANDIDATE_AUTH_CONFIG,
  CANDIDATE_ERRORS,
  CANDIDATE_TOKEN_TYPE,
} from './constants/candidate.constants';
import { CandidateJwtPayload, CandidateRefreshPayload } from './candidate.types';
import { CandidateEntity } from './entities/candidate.entity';

/**
 * Signs and checks candidate tokens. They use secrets of their own, so the employee AuthGuard
 * rejects a candidate token and the candidate guard rejects an employee token.
 */
@Injectable()
export class CandidateTokenService {
  constructor(private readonly jwtService: JwtService) {}

  private get accessSecret(): string {
    return `${Environments.JWT_AUTH_SECRET_KEY}${CANDIDATE_AUTH_CONFIG.ACCESS_SECRET_SUFFIX}`;
  }

  private get refreshSecret(): string {
    return `${Environments.JWT_REFRESH_SECRET_KEY}${CANDIDATE_AUTH_CONFIG.REFRESH_SECRET_SUFFIX}`;
  }

  get accessTokenExpiry(): string {
    return Environments.JWT_AUTH_TOKEN_EXPIRY;
  }

  signAccessToken(candidate: CandidateEntity): string {
    const payload: CandidateJwtPayload = {
      id: candidate.id,
      email: candidate.email,
      typ: CANDIDATE_TOKEN_TYPE,
    };
    return this.jwtService.sign(payload, {
      secret: this.accessSecret,
      expiresIn: this.accessTokenExpiry,
    });
  }

  signRefreshToken(candidate: CandidateEntity): string {
    const payload: CandidateRefreshPayload = {
      candidateId: candidate.id,
      tokenVersion: candidate.tokenVersion,
      typ: CANDIDATE_TOKEN_TYPE,
    };
    return this.jwtService.sign(payload, {
      secret: this.refreshSecret,
      expiresIn: `${Environments.JWT_REFRESH_TOKEN_EXPIRY_DAYS}d`,
    });
  }

  async verifyAccessToken(token: string): Promise<CandidateJwtPayload> {
    const payload = await this.verify<CandidateJwtPayload>(token, this.accessSecret);
    if (!payload.id) throw new UnauthorizedException(CANDIDATE_ERRORS.INVALID_SESSION);
    return payload;
  }

  async verifyRefreshToken(token: string): Promise<CandidateRefreshPayload> {
    const payload = await this.verify<CandidateRefreshPayload>(token, this.refreshSecret);
    if (!payload.candidateId) throw new UnauthorizedException(CANDIDATE_ERRORS.INVALID_SESSION);
    return payload;
  }

  private async verify<T extends { typ?: string }>(token: string, secret: string): Promise<T> {
    try {
      const payload = await this.jwtService.verifyAsync<T>(token, { secret });
      if (payload.typ !== CANDIDATE_TOKEN_TYPE) throw new Error('not a candidate token');
      return payload;
    } catch {
      throw new UnauthorizedException(CANDIDATE_ERRORS.INVALID_SESSION);
    }
  }
}
