import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { CandidateAuthService } from './candidate-auth.service';
import { CandidateAuthGuard } from './guards/candidate-auth.guard';
import { CurrentCandidate } from './decorators/current-candidate.decorator';
import {
  CandidateEmailDto,
  CandidateLoginDto,
  CandidateRefreshTokenDto,
  CandidateResendOtpDto,
  CandidateResetPasswordDto,
  CandidateSignupDto,
  CandidateVerifyOtpDto,
} from './dto';

/**
 * Careers-portal login. @Public() keeps the employee guards and required headers out of the
 * way; routes that need a signed-in candidate add CandidateAuthGuard.
 */
@Public()
@ApiTags('Careers - Candidate Auth')
@Controller('career/auth')
export class CandidateAuthController {
  constructor(private readonly service: CandidateAuthService) {}

  @Post('signup')
  @ApiOperation({ summary: 'Create a candidate account and email a verification code' })
  signup(@Body() dto: CandidateSignupDto) {
    return this.service.signup(dto);
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify the email with the emailed code; signs the candidate in' })
  verifyEmail(@Body() dto: CandidateVerifyOtpDto) {
    return this.service.verifyEmail(dto);
  }

  @Post('resend-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a new verification or password-reset code' })
  resendOtp(@Body() dto: CandidateResendOtpDto) {
    return this.service.resendOtp(dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in; an unverified email gets a new code instead' })
  login(@Body() dto: CandidateLoginDto) {
    return this.service.login(dto);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Email a password-reset code' })
  forgotPassword(@Body() dto: CandidateEmailDto) {
    return this.service.forgotPassword(dto.email);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set a new password with the emailed code; signs the candidate in' })
  resetPassword(@Body() dto: CandidateResetPasswordDto) {
    return this.service.resetPassword(dto);
  }

  @Post('refresh-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Swap a refresh token for a new session' })
  refresh(@Body() dto: CandidateRefreshTokenDto) {
    return this.service.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CandidateAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Sign out of every session' })
  logout(@CurrentCandidate('id') candidateId: string) {
    return this.service.logout(candidateId);
  }

  @Get('me')
  @UseGuards(CandidateAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'The signed-in candidate' })
  me(@CurrentCandidate('id') candidateId: string) {
    return this.service.getMe(candidateId);
  }
}
