import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  INTERVIEW_ERRORS,
  INTERVIEW_LIMITS,
  InterviewResult,
} from '../constants/interview.constants';

/** Correct a pass or fail given by mistake (or put it back on hold); the candidate sees the reason. */
export class ChangeInterviewResultDto {
  @ApiProperty({ enum: InterviewResult })
  @IsEnum(InterviewResult, { message: INTERVIEW_ERRORS.INVALID_RESULT })
  result: InterviewResult;

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: INTERVIEW_ERRORS.REASON_REQUIRED })
  @MaxLength(INTERVIEW_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}
