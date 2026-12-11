import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { OFFER_ERRORS, OFFER_LIMITS } from '../constants/offer.constants';

/** What the candidate asks for instead. */
export class CounterOfferDto {
  @ApiProperty({ example: 45000, description: 'Monthly gross wanted' })
  @IsNumber()
  @Min(1)
  @Max(OFFER_LIMITS.MAX_MONTHLY_AMOUNT)
  expectedGross: number;

  @ApiPropertyOptional({ example: '2027-01-15' })
  @IsOptional()
  @IsDateString()
  joiningDate?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1, { message: OFFER_ERRORS.MESSAGE_REQUIRED })
  @MaxLength(OFFER_LIMITS.NOTE_MAX_LENGTH)
  message: string;
}
