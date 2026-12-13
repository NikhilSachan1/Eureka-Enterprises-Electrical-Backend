import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { OFFER_ERRORS, OFFER_LIMITS } from '../constants/offer.constants';

/**
 * The terms of an accepted offer as they should be now, with the reason. Only what differs is
 * recorded as a change. Salary cannot change here: that needs a new offer.
 */
export class AmendOfferDto {
  @ApiProperty({ example: 'SITE_ENGINEER', description: 'Code from the designation list' })
  @IsString()
  @MinLength(1)
  @MaxLength(OFFER_LIMITS.DESIGNATION_MAX_LENGTH)
  designation: string;

  @ApiPropertyOptional({ example: 'Noida office' })
  @IsOptional()
  @IsString()
  @MaxLength(OFFER_LIMITS.LOCATION_MAX_LENGTH)
  workLocation?: string;

  @ApiProperty({ example: '2027-01-05' })
  @IsDateString()
  joiningDate: string;

  @ApiProperty()
  @IsBoolean()
  isProbation: boolean;

  @ApiPropertyOptional({ example: 6 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(OFFER_LIMITS.MAX_PROBATION_MONTHS)
  probationMonths?: number;

  @ApiPropertyOptional({ example: 15, description: 'Notice period during probation' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(OFFER_LIMITS.MAX_NOTICE_DAYS)
  probationNoticeDays?: number;

  @ApiProperty({ example: 30, description: 'Notice period once confirmed' })
  @IsInt()
  @Min(0)
  @Max(OFFER_LIMITS.MAX_NOTICE_DAYS)
  noticePeriodDays: number;

  @ApiProperty({ description: 'Why the terms change; the candidate sees it' })
  @IsString()
  @MinLength(1, { message: OFFER_ERRORS.REASON_REQUIRED })
  @MaxLength(OFFER_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}
