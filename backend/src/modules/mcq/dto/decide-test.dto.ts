import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { MCQ_ERRORS, MCQ_LIMITS, TestDecision } from '../constants/mcq.constants';

export class DecideTestDto {
  @ApiProperty({ enum: TestDecision })
  @IsEnum(TestDecision, { message: MCQ_ERRORS.INVALID_DECISION })
  decision: TestDecision;

  @ApiPropertyOptional({ description: 'For HR only' })
  @IsOptional()
  @IsString()
  @MaxLength(MCQ_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
