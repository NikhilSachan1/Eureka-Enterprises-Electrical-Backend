import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { MCQ_ERRORS, MCQ_LIMITS, TestDecision } from '../constants/mcq.constants';

/** Correct a pass or fail given by mistake; the candidate sees the reason. */
export class ChangeTestResultDto {
  @ApiProperty({ enum: TestDecision })
  @IsEnum(TestDecision, { message: MCQ_ERRORS.INVALID_DECISION })
  decision: TestDecision;

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: MCQ_ERRORS.REASON_REQUIRED })
  @MaxLength(MCQ_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}
