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
 * Advance money sent back the other way, linked to the advance:
 *  - vendor advance: the vendor paid (part of) it back — a vendor-side bank transfer RECEIVED;
 *  - contractor advance: we gave (part of) it back — a contractor-side bank transfer PAID.
 * Guarded by its own permission, financials.advance-payments.refund, not the bank-transfer create
 * permission.
 */
export class CreateAdvanceRefundDto {
  @ApiProperty({ description: 'Advance the money belongs to' })
  @IsUUID()
  advancePaymentId: string;

  @ApiProperty({ description: 'UTR / reference of the money received' })
  @IsString()
  @IsNotEmpty()
  utrNumber: string;

  @ApiProperty({ description: 'Date the money was received / paid back', example: '2026-12-17' })
  @IsDateString()
  transferDate: string;

  @ApiProperty({ description: 'Amount received / paid back', example: 9180 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  transferAmount: number;

  @ApiProperty({ description: 'Company bank account the money came into / went out of' })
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
