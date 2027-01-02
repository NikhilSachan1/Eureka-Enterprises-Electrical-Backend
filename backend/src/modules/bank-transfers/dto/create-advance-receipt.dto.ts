import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

/**
 * The contractor paid (part of) a contractor advance. Saved as a contractor-side bank transfer
 * received (direction RECEIVED), linked to the advance — there is no invoice yet. Guarded by its
 * own permission, financials.advance-payments.receive, not the bank-transfer create permission.
 */
export class CreateAdvanceReceiptDto {
  @ApiProperty({ description: 'Contractor advance the money belongs to (must be approved)' })
  @IsUUID()
  advancePaymentId: string;

  @ApiProperty({ description: 'UTR / reference of the money received' })
  @IsString()
  @IsNotEmpty()
  utrNumber: string;

  @ApiProperty({ description: 'Date the money was received', example: '2026-12-17' })
  @IsDateString()
  transferDate: string;

  @ApiProperty({ description: 'Amount received', example: 50000 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  transferAmount: number;

  @ApiProperty({ description: 'Company bank account the money came into' })
  @IsUUID()
  paidFromAccountId: string;

  @ApiPropertyOptional({ description: 'Proof file key (upload first)' })
  @IsString()
  @IsOptional()
  proofFileKey?: string;

  @ApiPropertyOptional({ description: 'Proof file name' })
  @IsString()
  @IsOptional()
  proofFileName?: string;

  @ApiPropertyOptional({ description: 'Remarks' })
  @IsString()
  @IsOptional()
  remarks?: string;
}
