import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PatchPayrollDto } from './patch-payroll.dto';

/** New amounts of one DRAFT payslip (only the changed ones). */
export class BulkEditPayrollItemDto extends PatchPayrollDto {
  @ApiProperty({ description: 'Payroll ID' })
  @IsUUID('4')
  id: string;
}

export class BulkEditPayrollDto {
  @ApiProperty({ type: [BulkEditPayrollItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BulkEditPayrollItemDto)
  items: BulkEditPayrollItemDto[];

  @ApiProperty({ description: 'Reason for the change, logged on every payslip', required: false })
  @IsOptional()
  @IsString()
  remarks?: string;
}
