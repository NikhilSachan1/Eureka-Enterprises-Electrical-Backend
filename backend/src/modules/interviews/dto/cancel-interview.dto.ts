import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { INTERVIEW_ERRORS, INTERVIEW_LIMITS } from '../constants/interview.constants';

/** The candidate sees the reason. */
export class CancelInterviewDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: INTERVIEW_ERRORS.REASON_REQUIRED })
  @MaxLength(INTERVIEW_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}
