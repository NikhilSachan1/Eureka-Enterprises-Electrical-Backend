import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  INTERVIEW_ERRORS,
  INTERVIEW_LIMITS,
  InterviewMode,
  InterviewRoundType,
} from '../constants/interview.constants';

/** The details of a round. Give interviewerUserId for an employee, or interviewerName. */
export class ScheduleInterviewDto {
  @ApiProperty({ enum: InterviewRoundType })
  @IsEnum(InterviewRoundType, { message: INTERVIEW_ERRORS.INVALID_ROUND })
  roundType: InterviewRoundType;

  @ApiProperty({ example: '2026-12-15T10:30:00.000Z' })
  @IsDateString()
  scheduledAt: string;

  @ApiProperty({ example: 45 })
  @IsInt()
  @Min(INTERVIEW_LIMITS.MIN_DURATION_MINUTES)
  @Max(INTERVIEW_LIMITS.MAX_DURATION_MINUTES)
  durationMinutes: number;

  @ApiProperty({ enum: InterviewMode })
  @IsEnum(InterviewMode, { message: INTERVIEW_ERRORS.INVALID_MODE })
  mode: InterviewMode;

  @ApiPropertyOptional({ description: 'Required for IN_PERSON' })
  @IsOptional()
  @IsString()
  @MaxLength(INTERVIEW_LIMITS.LOCATION_MAX_LENGTH)
  location?: string;

  @ApiPropertyOptional({ description: 'Required for VIDEO' })
  @IsOptional()
  @IsString()
  @MaxLength(INTERVIEW_LIMITS.LINK_MAX_LENGTH)
  meetingLink?: string;

  @ApiPropertyOptional({ description: 'An employee as interviewer' })
  @IsOptional()
  @IsUUID()
  interviewerUserId?: string;

  @ApiPropertyOptional({ description: 'Someone who is not an employee' })
  @IsOptional()
  @IsString()
  @MaxLength(INTERVIEW_LIMITS.NAME_MAX_LENGTH)
  interviewerName?: string;

  @ApiPropertyOptional({ description: 'Shown to the candidate' })
  @IsOptional()
  @IsString()
  @MaxLength(INTERVIEW_LIMITS.NOTE_MAX_LENGTH)
  candidateNote?: string;
}
