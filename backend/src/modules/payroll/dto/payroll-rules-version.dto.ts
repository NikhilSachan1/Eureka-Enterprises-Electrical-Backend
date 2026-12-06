import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsObject, IsOptional, Max, Min } from 'class-validator';
import { PayrollRules } from '../types/payroll-engine.types';

export class SavePayrollRulesVersionDto {
  @ApiProperty({
    description: 'Date this rules version applies from (today or later)',
    example: '2027-04-01',
  })
  @IsDateString()
  effectiveFrom: string;

  @ApiProperty({
    description: 'PF, ESIC and salary split rules (checked by the payroll rules validator)',
  })
  @IsObject()
  rules: PayrollRules;
}

export class GetPayrollRulesVersionsDto {
  @ApiProperty({ required: false, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiProperty({ required: false, default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiProperty({
    required: false,
    example: '2026-04-01',
    description: 'Only versions still in force on or after this date',
  })
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiProperty({
    required: false,
    example: '2027-03-31',
    description: 'Only versions that start on or before this date',
  })
  @IsOptional()
  @IsDateString()
  toDate?: string;
}
