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
 * The vendor paid (part of) an advance back. Saved as a vendor-side bank transfer received
 * (direction RECEIVED), linked to the advance. Guarded by its own permission,
 * financials.advance-payments.refund, not the bank-transfer create permission.
 */
export class CreateAdvanceRefundDto {
  @ApiProperty({ description: 'Advance the money belongs to' })
  @IsUUID()
  advancePaymentId: string;

  @ApiProperty({ description: 'UTR / reference of the money received' })
  @IsString()
  @IsNotEmpty()
  utrNumber: string;

  @ApiProperty({ description: 'Date the money was received', example: '2026-12-17' })
  @IsDateString()
  transferDate: string;

  @ApiProperty({ description: 'Amount received', example: 9180 })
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
