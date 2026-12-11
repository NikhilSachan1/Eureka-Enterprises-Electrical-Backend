import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { JOINING_LIMITS } from '../constants/joining.constants';

/**
 * The candidate reported on their joining day: they become an employee. The employee type is not
 * asked: it follows the job's employment type and the offer's probation.
 */
export class MarkJoinedDto {
  @ApiPropertyOptional({ example: 'Reported at the Jhansi office at 9:30.' })
  @IsOptional()
  @IsString()
  @MaxLength(JOINING_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
