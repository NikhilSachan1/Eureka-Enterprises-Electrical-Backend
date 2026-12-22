import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  RESIGNATION_ERRORS,
  RESIGNATION_LIMITS,
  ShortNoticeAction,
} from '../constants/resignation.constants';
import { DAY_PATTERN } from './submit-resignation.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** The terms of leaving; used to accept, and to change them afterwards. */
export class AcceptResignationDto {
  @ApiProperty({ example: '2027-01-19' })
  @Matches(DAY_PATTERN, { message: RESIGNATION_ERRORS.INVALID_DATE })
  lastWorkingDate: string;

  @ApiProperty({ example: 30, description: 'The notice period the employee owes' })
  @IsInt()
  @Min(0)
  @Max(RESIGNATION_LIMITS.MAX_NOTICE_DAYS)
  noticeDays: number;

  @ApiPropertyOptional({
    enum: ShortNoticeAction,
    description: 'Required when the notice period is not fully served',
  })
  @IsOptional()
  @IsEnum(ShortNoticeAction)
  shortNoticeAction?: ShortNoticeAction;

  @ApiPropertyOptional({ description: 'Shown to the employee' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(RESIGNATION_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}

/** The same terms, changed after acceptance: a reason is required. */
export class ChangeResignationDto extends AcceptResignationDto {
  @ApiProperty({ example: 'Handover needs one more week.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(RESIGNATION_LIMITS.NOTE_MAX_LENGTH)
  declare note: string;
}

/** Reject a resignation, or cancel an accepted one. */
export class ResignationReasonDto {
  @ApiProperty({ example: 'Agreed on a new role; the employee stays.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(RESIGNATION_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}
