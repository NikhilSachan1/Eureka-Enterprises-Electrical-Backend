import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  INTERVIEW_ERRORS,
  INTERVIEW_LIMITS,
  InterviewResult,
} from '../constants/interview.constants';

export class InterviewResultDto {
  @ApiProperty({ enum: InterviewResult })
  @IsEnum(InterviewResult, { message: INTERVIEW_ERRORS.INVALID_RESULT })
  result: InterviewResult;

  @ApiPropertyOptional({ description: 'Shown to the candidate' })
  @IsOptional()
  @IsString()
  @MaxLength(INTERVIEW_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
