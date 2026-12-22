import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  RESIGNATION_ERRORS,
  RESIGNATION_LIMITS,
  ResignationReason,
} from '../constants/resignation.constants';
import { DAY_PATTERN } from './submit-resignation.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** HR enters a resignation for an employee who gave it outside the app. */
export class RecordResignationDto {
  @ApiProperty()
  @IsUUID()
  userId: string;

  @ApiProperty({ enum: ResignationReason })
  @IsEnum(ResignationReason)
  reason: ResignationReason;

  @ApiProperty({ example: 'Handed in a signed letter.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(RESIGNATION_LIMITS.NOTE_MAX_LENGTH)
  note: string;

  @ApiProperty({ example: '2026-12-18', description: 'The day the employee resigned' })
  @Matches(DAY_PATTERN, { message: RESIGNATION_ERRORS.INVALID_DATE })
  submittedOn: string;

  @ApiPropertyOptional({
    example: '2027-01-17',
    description: 'The last day asked for; the end of the notice period when left out',
  })
  @IsOptional()
  @Matches(DAY_PATTERN, { message: RESIGNATION_ERRORS.INVALID_DATE })
  requestedLastDate?: string;
}

/** End an employee's employment: this fixes the last working day and starts the settlement. */
export class TerminateEmployeeDto {
  @ApiProperty()
  @IsUUID()
  userId: string;

  @ApiProperty({ example: '2027-01-15' })
  @Matches(DAY_PATTERN, { message: RESIGNATION_ERRORS.INVALID_DATE })
  lastWorkingDate: string;

  @ApiProperty({ example: 'Absent without notice for 30 days.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(RESIGNATION_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}
