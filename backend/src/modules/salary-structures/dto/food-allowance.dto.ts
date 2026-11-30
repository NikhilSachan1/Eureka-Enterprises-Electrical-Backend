import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Min } from 'class-validator';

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

  @ApiProperty({ description: 'Optional reason for the change.', required: false })
  @IsOptional()
  @IsString()
  remarks?: string;
}

export interface FoodAllowanceHistoryRow {
  id: string;
  amount: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  changedAt: string;
  remarks: string | null;
  changedByFirstName: string;
  changedByLastName: string;
  changedByEmployeeId: string | null;
}
