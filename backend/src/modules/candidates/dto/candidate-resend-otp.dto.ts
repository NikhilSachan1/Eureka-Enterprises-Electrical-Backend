import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { CandidateOtpPurpose } from '../constants/candidate.constants';
import { CandidateEmailDto } from './candidate-email.dto';

export class CandidateResendOtpDto extends CandidateEmailDto {
  @ApiProperty({ enum: CandidateOtpPurpose })
  @IsEnum(CandidateOtpPurpose)
  purpose: CandidateOtpPurpose;
}
