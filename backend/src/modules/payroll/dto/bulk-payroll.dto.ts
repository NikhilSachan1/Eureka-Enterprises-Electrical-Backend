import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { PayrollStatus } from '../constants/payroll.constants';

export class BulkCancelPayrollDto {
  @ApiProperty({
    description: 'Array of payroll IDs to cancel',
    example: ['uuid-1', 'uuid-2'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  payrollIds: string[];

  @ApiProperty({
    description: 'Reason for cancellation',
    required: false,
  })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class BulkUpdatePayrollStatusDto {
  @ApiProperty({
    description: 'Array of payroll IDs to update',
    example: ['uuid-1', 'uuid-2'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  payrollIds: string[];

  @ApiProperty({
    description:
      'Next status for existing rows. DRAFT→GENERATED or DRAFT→APPROVED here — do not use generate-bulk for that (it creates rows and errors if they already exist). CANCELLED: use bulk-cancel.',
    enum: [
      PayrollStatus.DRAFT,
      PayrollStatus.GENERATED,
      PayrollStatus.APPROVED,
      PayrollStatus.PAID,
    ],
    example: PayrollStatus.GENERATED,
  })
  @IsEnum(PayrollStatus)
  targetStatus: PayrollStatus;

  @ApiProperty({
    description: 'Company bank account the salary was paid from (required for PAID)',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  paidFromAccountId?: string;

  @ApiProperty({
    description: 'Date the salary was paid on, YYYY-MM-DD (required for PAID)',
    required: false,
    example: '2026-12-05',
  })
  @IsOptional()
  @IsDateString()
  paidOn?: string;
}

/** Corrects the bank account / paid-on date of payslips that are already paid. */
export class EditPayrollPaymentDto {
  @ApiProperty({ description: 'Paid payroll IDs to correct', example: ['uuid-1'] })
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  payrollIds: string[];

  @ApiProperty({ description: 'Company bank account the salary was actually paid from' })
  @IsUUID()
  paidFromAccountId: string;

  @ApiProperty({
    description: 'Date the salary was actually paid on, YYYY-MM-DD',
    example: '2026-12-05',
  })
  @IsDateString()
  paidOn: string;

  @ApiProperty({ description: 'Why the payment details are being changed' })
  @IsString()
  @IsNotEmpty()
  reason: string;
}
