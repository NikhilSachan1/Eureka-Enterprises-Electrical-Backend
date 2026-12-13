import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { OFFER_LIMITS } from '../constants/offer.constants';

/** The terms of an offer. Salary is monthly, split like the salary structure. */
export class SendOfferDto {
  @ApiProperty({ example: 'Site Engineer' })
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

  @ApiProperty({ example: '2026-12-20', description: 'Last day the candidate can accept' })
  @IsDateString()
  validUntil: string;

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

  @ApiProperty({ example: 20000 })
  @IsNumber()
  @Min(0)
  @Max(OFFER_LIMITS.MAX_MONTHLY_AMOUNT)
  basicSalary: number;

  @ApiProperty({ example: 8000 })
  @IsNumber()
  @Min(0)
  @Max(OFFER_LIMITS.MAX_MONTHLY_AMOUNT)
  hra: number;

  @ApiProperty({ example: 12000 })
  @IsNumber()
  @Min(0)
  @Max(OFFER_LIMITS.MAX_MONTHLY_AMOUNT)
  specialAllowance: number;

  @ApiProperty()
  @IsBoolean()
  pfApplicable: boolean;

  @ApiPropertyOptional({ description: 'Benefits, conditions, documents to bring' })
  @IsOptional()
  @IsString()
  @MaxLength(OFFER_LIMITS.NOTE_MAX_LENGTH)
  terms?: string;

  @ApiPropertyOptional({ description: 'Revision only: what changed and why' })
  @IsOptional()
  @IsString()
  @MaxLength(OFFER_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
