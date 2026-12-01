import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsOptional, Min } from 'class-validator';

export class UpdateFoodAllowanceDto {
  @ApiProperty({
    description:
      "Employee's own monthly food allowance. null (or the company amount) = follow the company amount.",
    nullable: true,
    example: 9000,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  amount: number | null;
}

export class UpdateCompanyFoodAllowanceDto {
  @ApiProperty({ description: 'Company monthly food allowance', example: 10000 })
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiProperty({
    description: 'Date the amount applies from (today or later)',
    example: '2026-12-01',
  })
  @IsDateString()
  effectiveFrom: string;
}

export interface FoodAllowanceHistoryRow {
  id: string;
  amount: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  changedAt: string;
  changedByFirstName: string;
  changedByLastName: string;
  changedByEmployeeId: string | null;
}
