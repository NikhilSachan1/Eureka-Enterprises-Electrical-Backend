import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Months of the company P&L, both included; every month when left out. */
export class GetCompanyProfitabilityDto {
  @ApiPropertyOptional({ description: 'First month, YYYY-MM', example: '2026-04' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'fromMonth must be YYYY-MM' })
  fromMonth?: string;

  @ApiPropertyOptional({ description: 'Last month, YYYY-MM', example: '2027-03' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'toMonth must be YYYY-MM' })
  toMonth?: string;
}
