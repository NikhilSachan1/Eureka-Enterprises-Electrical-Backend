import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import {
  RESIGNATION_ERRORS,
  RESIGNATION_LIMITS,
  ResignationReason,
} from '../constants/resignation.constants';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class SubmitResignationDto {
  @ApiProperty({ enum: ResignationReason })
  @IsEnum(ResignationReason)
  reason: ResignationReason;

  @ApiProperty({ example: 'I am moving back to my home town.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(RESIGNATION_LIMITS.NOTE_MAX_LENGTH)
  note: string;

  @ApiProperty({ example: '2027-01-19', description: 'The last working day asked for' })
  @Matches(DAY_PATTERN, { message: RESIGNATION_ERRORS.INVALID_DATE })
  requestedLastDate: string;
}

export class WithdrawResignationDto {
  @ApiPropertyOptional({ example: 'I have decided to stay.' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(RESIGNATION_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
