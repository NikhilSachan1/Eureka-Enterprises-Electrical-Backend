import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { MCQ_LIMITS } from '../constants/mcq.constants';

export class CancelTestDto {
  @ApiPropertyOptional({ description: 'For HR only' })
  @IsOptional()
  @IsString()
  @MaxLength(MCQ_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
