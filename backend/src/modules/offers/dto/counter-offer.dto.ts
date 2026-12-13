import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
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
import { OFFER_ERRORS, OFFER_LIMITS } from '../constants/offer.constants';

/**
 * The changes the candidate asks for: salary, joining date, notice period, or anything else in
 * the message. Every part is optional except the message.
 */
export class CounterOfferDto {
  @ApiPropertyOptional({ example: 45000, description: 'Monthly gross wanted' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(OFFER_LIMITS.MAX_MONTHLY_AMOUNT)
  expectedGross?: number;

  @ApiPropertyOptional({ example: 60, description: 'Notice period wanted after confirmation' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(OFFER_LIMITS.MAX_NOTICE_DAYS)
  noticePeriodDays?: number;

  @ApiPropertyOptional({ example: '2027-01-15' })
  @IsOptional()
  @IsDateString()
  joiningDate?: string;

  @ApiProperty({ description: 'Anything else to change, and why' })
  @IsString()
  @MinLength(1, { message: OFFER_ERRORS.MESSAGE_REQUIRED })
  @MaxLength(OFFER_LIMITS.NOTE_MAX_LENGTH)
  message: string;
}
