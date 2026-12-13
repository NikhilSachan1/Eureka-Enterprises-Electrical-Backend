import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { JOINING_LIMITS } from '../constants/joining.constants';

/** Send the joining letter of the accepted offer; the note shows with it. */
export class SendJoiningLetterDto {
  @ApiPropertyOptional({ example: 'Please bring your original certificates on the first day.' })
  @IsOptional()
  @IsString()
  @MaxLength(JOINING_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
