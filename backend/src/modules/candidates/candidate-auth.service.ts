import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
// import { randomInt } from 'crypto';
import { UtilityService } from 'src/utils/utility/utility.service';
import { EmailService } from '../common/email/email.service';
// import { EMAIL_TEMPLATE } from '../common/email/constants/email.constants';
import { CandidateRepository } from './candidate.repository';
import { CandidateTokenService } from './candidate-token.service';
import { CandidateEligibilityService } from './candidate-eligibility.service';
import { CandidateEntity } from './entities/candidate.entity';
import {
  CANDIDATE_AUTH_CONFIG,
  CANDIDATE_ERRORS,
  CANDIDATE_MESSAGES,
  // CANDIDATE_OTP_EMAIL,
  CANDIDATE_TEMP_FIXED_OTP,
  CANDIDATE_TIME_MS,
  CandidateOtpPurpose,
  CandidateStatus,
} from './constants/candidate.constants';
import {
  CandidateLoginDto,
  CandidateResendOtpDto,
  CandidateResetPasswordDto,
  CandidateSignupDto,
  CandidateVerifyOtpDto,
} from './dto';
import {
  CandidateMessage,
  CandidateOtpSent,
  CandidateProfileSummary,
  CandidateSession,
} from './candidate.types';

@Injectable()
export class CandidateAuthService {
  private readonly logger = new Logger(CandidateAuthService.name);

  constructor(
    private readonly candidateRepository: CandidateRepository,
    private readonly tokenService: CandidateTokenService,
    private readonly eligibilityService: CandidateEligibilityService,
    private readonly utilityService: UtilityService,
    private readonly emailService: EmailService,
  ) {}

  /**
   * Creates the account (or refreshes an unverified one with the new details) and emails a code.
   * A verified email cannot sign up again.
   */
  async signup(dto: CandidateSignupDto): Promise<CandidateOtpSent> {
    await this.eligibilityService.assertNotCurrentEmployee(dto.email, dto.phone);
    const existing = await this.candidateRepository.findByEmail(dto.email);
    if (existing?.isEmailVerified) {
      throw new ConflictException(CANDIDATE_ERRORS.EMAIL_ALREADY_REGISTERED);
    }

    const details = {
      firstName: dto.firstName,
      lastName: dto.lastName,
      phone: dto.phone,
      password: this.utilityService.createHash(dto.password),
    };

    const candidate = existing
      ? await this.candidateRepository.save(Object.assign(existing, details))
      : await this.candidateRepository.create({ ...details, email: dto.email });

    return this.sendOtp(candidate, CandidateOtpPurpose.VERIFY_EMAIL, { respectCooldown: true });
  }

  /** The emailed code proves the email; the candidate is signed in straight away. */
  async verifyEmail(dto: CandidateVerifyOtpDto): Promise<CandidateSession> {
    const candidate = await this.findActiveByEmail(dto.email);
    if (candidate.isEmailVerified) {
      throw new BadRequestException(CANDIDATE_ERRORS.ALREADY_VERIFIED);
    }

    await this.consumeOtp(candidate, CandidateOtpPurpose.VERIFY_EMAIL, dto.otp);
    candidate.isEmailVerified = true;
    candidate.emailVerifiedAt = new Date();
    return this.startSession(candidate);
  }

  async resendOtp(dto: CandidateResendOtpDto): Promise<CandidateOtpSent | CandidateMessage> {
    if (dto.purpose === CandidateOtpPurpose.RESET_PASSWORD) {
      return this.forgotPassword(dto.email);
    }

    const candidate = await this.candidateRepository.findByEmail(dto.email);
    if (!candidate) throw new NotFoundException(CANDIDATE_ERRORS.NOT_FOUND);
    if (candidate.isEmailVerified) throw new BadRequestException(CANDIDATE_ERRORS.ALREADY_VERIFIED);
    return this.sendOtp(candidate, CandidateOtpPurpose.VERIFY_EMAIL, { respectCooldown: true });
  }

  /** An unverified account gets a fresh code instead of a session. */
  async login(dto: CandidateLoginDto): Promise<CandidateSession | CandidateOtpSent> {
    const candidate = await this.candidateRepository.findByEmail(dto.email);
    if (!candidate || !this.utilityService.compare(dto.password, candidate.password)) {
      throw new BadRequestException(CANDIDATE_ERRORS.INVALID_CREDENTIALS);
    }
    this.assertNotBlocked(candidate);
    await this.eligibilityService.assertNotCurrentEmployee(candidate.email, candidate.phone);

    if (!candidate.isEmailVerified) {
      return this.sendOtp(candidate, CandidateOtpPurpose.VERIFY_EMAIL, { respectCooldown: true });
    }
    return this.startSession(candidate);
  }

  /** Same answer whether or not the email has an account. */
  async forgotPassword(email: string): Promise<CandidateMessage> {
    const candidate = await this.candidateRepository.findByEmail(email);
    if (candidate?.isEmailVerified && candidate.status === CandidateStatus.ACTIVE) {
      try {
        await this.sendOtp(candidate, CandidateOtpPurpose.RESET_PASSWORD, {
          respectCooldown: true,
        });
      } catch (error) {
        // A cooldown hit is not reported, so the reply stays the same for every email.
        if (!(error instanceof BadRequestException)) throw error;
      }
    }
    return { message: CANDIDATE_MESSAGES.RESET_OTP_SENT };
  }

  /** Sets the new password, signs out every other session and signs this one in. */
  async resetPassword(dto: CandidateResetPasswordDto): Promise<CandidateSession> {
    const candidate = await this.findActiveByEmail(dto.email);
    await this.consumeOtp(candidate, CandidateOtpPurpose.RESET_PASSWORD, dto.otp);
    candidate.password = this.utilityService.createHash(dto.newPassword);
    candidate.tokenVersion += 1;
    return this.startSession(candidate);
  }

  async refresh(refreshToken: string): Promise<CandidateSession> {
    const payload = await this.tokenService.verifyRefreshToken(refreshToken);
    const candidate = await this.candidateRepository.findById(payload.candidateId);
    if (
      !candidate ||
      !candidate.isEmailVerified ||
      candidate.status !== CandidateStatus.ACTIVE ||
      candidate.tokenVersion !== payload.tokenVersion
    ) {
      throw new UnauthorizedException(CANDIDATE_ERRORS.INVALID_SESSION);
    }
    // Hired since the last sign in: the careers session ends.
    if (await this.eligibilityService.isCurrentEmployee(candidate.email, candidate.phone)) {
      throw new UnauthorizedException(CANDIDATE_ERRORS.CURRENT_EMPLOYEE);
    }
    return this.buildSession(candidate);
  }

  /** Ends every session of the candidate: their refresh tokens stop working. */
  async logout(candidateId: string): Promise<CandidateMessage> {
    const candidate = await this.candidateRepository.findById(candidateId);
    if (candidate) {
      candidate.tokenVersion += 1;
      await this.candidateRepository.save(candidate);
    }
    return { message: CANDIDATE_MESSAGES.LOGGED_OUT };
  }

  async getMe(candidateId: string): Promise<CandidateProfileSummary> {
    const candidate = await this.candidateRepository.findById(candidateId);
    if (!candidate) throw new NotFoundException(CANDIDATE_ERRORS.NOT_FOUND);
    return this.toSummary(candidate);
  }

  // ---------------------------------------------------------------------------

  private async findActiveByEmail(email: string): Promise<CandidateEntity> {
    const candidate = await this.candidateRepository.findByEmail(email);
    // Same error as a wrong code, so the endpoint does not reveal which emails exist.
    if (!candidate) throw new BadRequestException(CANDIDATE_ERRORS.NO_ACTIVE_OTP);
    this.assertNotBlocked(candidate);
    return candidate;
  }

  private assertNotBlocked(candidate: CandidateEntity): void {
    if (candidate.status === CandidateStatus.BLOCKED) {
      throw new ForbiddenException(CANDIDATE_ERRORS.ACCOUNT_BLOCKED);
    }
  }

  /**
   * Replaces any earlier code. With respectCooldown, a code sent less than the cooldown ago is
   * left in place: if it is for the same purpose the reply just says so, otherwise it is an error.
   */
  private async sendOtp(
    candidate: CandidateEntity,
    purpose: CandidateOtpPurpose,
    { respectCooldown }: { respectCooldown: boolean },
  ): Promise<CandidateOtpSent> {
    const waitSeconds = this.getResendWaitSeconds(candidate);
    if (respectCooldown && waitSeconds > 0) {
      if (candidate.otpPurpose === purpose && this.hasLiveOtp(candidate)) {
        return this.otpSentReply(candidate, waitSeconds);
      }
      throw new BadRequestException(CANDIDATE_ERRORS.OTP_RESEND_TOO_SOON(waitSeconds));
    }

    // TEMP: emails are not being delivered yet, so every code is the fixed one (123456).
    // Put the random code and the email below back before this goes live.
    const otp = CANDIDATE_TEMP_FIXED_OTP;
    // const otp = randomInt(0, 10 ** CANDIDATE_AUTH_CONFIG.OTP_LENGTH)
    //   .toString()
    //   .padStart(CANDIDATE_AUTH_CONFIG.OTP_LENGTH, '0');
    const now = new Date();

    candidate.otpHash = this.utilityService.createHash(otp);
    candidate.otpPurpose = purpose;
    candidate.otpSentAt = now;
    candidate.otpExpiresAt = new Date(
      now.getTime() + CANDIDATE_AUTH_CONFIG.OTP_EXPIRY_MINUTES * CANDIDATE_TIME_MS.MINUTE,
    );
    candidate.otpAttempts = 0;
    await this.candidateRepository.save(candidate);

    // TEMP: email sending is off (see CANDIDATE_TEMP_FIXED_OTP).
    // const emailCopy = CANDIDATE_OTP_EMAIL[purpose];
    // await this.emailService.sendMail({
    //   receiverEmails: candidate.email,
    //   subject: emailCopy.subject,
    //   template: EMAIL_TEMPLATE.CANDIDATE_OTP,
    //   emailData: {
    //     firstName: candidate.firstName,
    //     otp,
    //     heading: emailCopy.heading,
    //     intro: emailCopy.intro,
    //     expiryMinutes: CANDIDATE_AUTH_CONFIG.OTP_EXPIRY_MINUTES,
    //     referenceId: candidate.id,
    //     referenceType: 'candidate',
    //   },
    // });
    this.logger.warn(`TEMP: fixed ${purpose} code for candidate ${candidate.id}, no email sent`);

    return this.otpSentReply(candidate, CANDIDATE_AUTH_CONFIG.OTP_RESEND_COOLDOWN_SECONDS);
  }

  /** Checks the code; a wrong one uses up an attempt. A right one is used up itself. */
  private async consumeOtp(
    candidate: CandidateEntity,
    purpose: CandidateOtpPurpose,
    otp: string,
  ): Promise<void> {
    if (candidate.otpPurpose !== purpose || !this.hasLiveOtp(candidate)) {
      throw new BadRequestException(CANDIDATE_ERRORS.NO_ACTIVE_OTP);
    }
    if (candidate.otpAttempts >= CANDIDATE_AUTH_CONFIG.OTP_MAX_ATTEMPTS) {
      throw new BadRequestException(CANDIDATE_ERRORS.OTP_TOO_MANY_ATTEMPTS);
    }

    if (!this.utilityService.compare(otp, candidate.otpHash)) {
      candidate.otpAttempts += 1;
      await this.candidateRepository.save(candidate);
      const attemptsLeft = CANDIDATE_AUTH_CONFIG.OTP_MAX_ATTEMPTS - candidate.otpAttempts;
      throw new BadRequestException(
        attemptsLeft > 0
          ? CANDIDATE_ERRORS.OTP_INCORRECT(attemptsLeft)
          : CANDIDATE_ERRORS.OTP_TOO_MANY_ATTEMPTS,
      );
    }

    candidate.otpHash = null;
    candidate.otpPurpose = null;
    candidate.otpExpiresAt = null;
    candidate.otpAttempts = 0;
  }

  private hasLiveOtp(candidate: CandidateEntity): boolean {
    return (
      !!candidate.otpHash &&
      !!candidate.otpExpiresAt &&
      candidate.otpExpiresAt.getTime() > Date.now()
    );
  }

  private getResendWaitSeconds(candidate: CandidateEntity): number {
    if (!candidate.otpSentAt) return 0;
    const elapsedMs = Date.now() - candidate.otpSentAt.getTime();
    const cooldownMs = CANDIDATE_AUTH_CONFIG.OTP_RESEND_COOLDOWN_SECONDS * CANDIDATE_TIME_MS.SECOND;
    return elapsedMs >= cooldownMs
      ? 0
      : Math.ceil((cooldownMs - elapsedMs) / CANDIDATE_TIME_MS.SECOND);
  }

  private otpSentReply(candidate: CandidateEntity, resendAfterSeconds: number): CandidateOtpSent {
    return {
      verificationRequired: true,
      email: candidate.email,
      message: CANDIDATE_MESSAGES.OTP_SENT,
      resendAfterSeconds,
    };
  }

  /** Saves the candidate (with any pending changes) and issues tokens. */
  private async startSession(candidate: CandidateEntity): Promise<CandidateSession> {
    await this.eligibilityService.assertNotCurrentEmployee(candidate.email, candidate.phone);
    candidate.lastLoginAt = new Date();
    const saved = await this.candidateRepository.save(candidate);
    return this.buildSession(saved);
  }

  private buildSession(candidate: CandidateEntity): CandidateSession {
    return {
      accessToken: this.tokenService.signAccessToken(candidate),
      refreshToken: this.tokenService.signRefreshToken(candidate),
      expiresIn: this.tokenService.accessTokenExpiry,
      candidate: this.toSummary(candidate),
    };
  }

  private toSummary(candidate: CandidateEntity): CandidateProfileSummary {
    return {
      id: candidate.id,
      firstName: candidate.firstName,
      lastName: candidate.lastName,
      email: candidate.email,
      phone: candidate.phone,
    };
  }
}
