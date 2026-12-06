import { ApiProperty } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { BaseGetDto } from 'src/utils/base-dto/base-get-dto';
import { PayrollStatus } from '../constants/payroll.constants';

const FINANCIAL_YEAR_PATTERN = /^\d{4}-\d{4}$/;
const FINANCIAL_YEAR_MESSAGE = 'financialYear must look like 2026-2027';

export class GetPayrollDto extends BaseGetDto {
  @ApiProperty({ description: 'Filter by user ID', required: false })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiProperty({ description: 'Filter by month', required: false })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(12)
  @Type(() => Number)
  month?: number;

  @ApiProperty({ description: 'Filter by year', required: false })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  year?: number;

  @ApiProperty({ description: 'Filter by status', enum: PayrollStatus, required: false })
  @IsOptional()
  @IsEnum(PayrollStatus)
  status?: PayrollStatus;

  @ApiProperty({
    example: '2026-2027',
    required: false,
    description: 'Only payrolls of this financial year (April to March)',
  })
  @IsOptional()
  @Matches(FINANCIAL_YEAR_PATTERN, { message: FINANCIAL_YEAR_MESSAGE })
  financialYear?: string;
}

export class GetPayrollMonthSummaryDto {
  @ApiProperty({ description: 'Month (1-12)', example: 11 })
  @IsNumber()
  @Min(1)
  @Max(12)
  @Type(() => Number)
  month: number;

  @ApiProperty({ description: 'Year', example: 2026 })
  @IsNumber()
  @Min(2020)
  @Type(() => Number)
  year: number;
}

export class GetPayrollBankReportDto extends GetPayrollMonthSummaryDto {
  @ApiProperty({
    description:
      'Company bank account the salaries are paid from (default: the default active account)',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  accountId?: string;
}

export class GetPayrollRulesDto {
  @ApiProperty({ description: 'Date (YYYY-MM-DD); default today', required: false })
  @IsOptional()
  @IsDateString()
  date?: string;
}
