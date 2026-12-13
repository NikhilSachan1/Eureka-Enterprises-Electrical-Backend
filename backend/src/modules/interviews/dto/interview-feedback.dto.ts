import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { INTERVIEW_LIMITS } from '../constants/interview.constants';

/** HR only: never shown to the candidate. */
export class InterviewFeedbackDto {
  @ApiProperty({ example: 4, minimum: 1, maximum: 5 })
  @IsInt()
  @Min(INTERVIEW_LIMITS.MIN_RATING)
  @Max(INTERVIEW_LIMITS.MAX_RATING)
  rating: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(INTERVIEW_LIMITS.FEEDBACK_MAX_LENGTH)
  feedback?: string;
}
