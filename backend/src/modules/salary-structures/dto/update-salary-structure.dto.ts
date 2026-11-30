import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Min, IsBoolean } from 'class-validator';
import { Type } from 'class-transformer';

export class UpdateSalaryStructureDto {
  // ==================== Earnings ====================
  @ApiProperty({ description: 'Basic salary', example: 25000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  basic?: number;

  @ApiProperty({ description: 'House Rent Allowance', example: 10000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  hra?: number;

  @ApiProperty({ description: 'Conveyance Allowance', example: 1600 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  conveyanceAllowance?: number;

  @ApiProperty({ description: 'Medical Allowance', example: 1250 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  medicalAllowance?: number;

  @ApiProperty({ description: 'Special Allowance', example: 5000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  specialAllowance?: number;

  // ==================== Deductions ====================

  @ApiProperty({ description: 'Tax Deducted at Source', example: 2000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  tds?: number;

  @ApiProperty({
    description: 'PF deducted for this employee (amounts come from the payroll rules)',
    example: true,
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  pfApplicable?: boolean;

  @ApiProperty({ description: 'Remarks', required: false })
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiProperty({ description: 'Reason for update', required: false })
  @IsOptional()
  @IsString()
  reason?: string;
}
