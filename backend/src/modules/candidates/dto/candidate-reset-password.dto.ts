import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CANDIDATE_ERRORS, CANDIDATE_VALIDATION } from '../constants/candidate.constants';
import { CandidateVerifyOtpDto } from './candidate-verify-otp.dto';

export class CandidateResetPasswordDto extends CandidateVerifyOtpDto {
  @ApiProperty({ example: 'NewSecret123' })
  @IsString()
  @MinLength(CANDIDATE_VALIDATION.PASSWORD_MIN_LENGTH)
  @MaxLength(CANDIDATE_VALIDATION.PASSWORD_MAX_LENGTH)
  @Matches(CANDIDATE_VALIDATION.PASSWORD_PATTERN, { message: CANDIDATE_ERRORS.PASSWORD_PATTERN })
  newPassword: string;
}
