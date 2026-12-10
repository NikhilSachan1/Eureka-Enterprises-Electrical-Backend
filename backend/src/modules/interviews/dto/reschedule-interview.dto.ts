import { ApiProperty, OmitType } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { INTERVIEW_ERRORS, INTERVIEW_LIMITS } from '../constants/interview.constants';
import { ScheduleInterviewDto } from './schedule-interview.dto';

/** The new details (the round type stays) and why it moved; the candidate sees the reason. */
export class RescheduleInterviewDto extends OmitType(ScheduleInterviewDto, ['roundType'] as const) {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: INTERVIEW_ERRORS.REASON_REQUIRED })
  @MaxLength(INTERVIEW_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}
