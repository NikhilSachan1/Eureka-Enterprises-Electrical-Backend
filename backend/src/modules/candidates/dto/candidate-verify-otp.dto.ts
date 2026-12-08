import { ApiProperty } from '@nestjs/swagger';
import { Length, Matches } from 'class-validator';
import { CANDIDATE_AUTH_CONFIG } from '../constants/candidate.constants';
import { CandidateEmailDto } from './candidate-email.dto';

export class CandidateVerifyOtpDto extends CandidateEmailDto {
  @ApiProperty({ example: '482913' })
  @Length(CANDIDATE_AUTH_CONFIG.OTP_LENGTH, CANDIDATE_AUTH_CONFIG.OTP_LENGTH)
  @Matches(/^\d+$/, { message: 'otp must contain digits only' })
  otp: string;
}
