import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PartyType } from 'src/modules/common/financials/financial.constants';

/**
 * Record an advance against a PO, before any JMC/invoice exists: paid to a vendor (PURCHASE PO) or
 * received from a contractor (SALE PO). The PO decides the side.
 *
 * `advanceNumber` is supplied by the caller rather than generated here — the number comes off the
 * paperwork the business already has, so the system records it instead of inventing its own. It
 * must be globally unique; no format is imposed.
 *
 * There is no taxable / GST / TDS split: an advance carries a single final amount.
 */
export class CreateAdvancePaymentDto {
  @ApiProperty({ description: 'Advance number. Must be unique across all advances.' })
  @IsNotEmpty()
  @IsString()
  @MaxLength(30)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  advanceNumber: string;

  @ApiProperty({
    description:
      'PO this advance is against (must be APPROVED). A PURCHASE PO gives a vendor advance, a SALE PO a contractor advance.',
  })
  @IsNotEmpty()
  @IsUUID()
  poId: string;

  @ApiPropertyOptional({
    enum: PartyType,
    description: 'Side the caller expects; refused when the PO is on the other side.',
  })
  @IsOptional()
  @IsEnum(PartyType)
  partyType?: PartyType;

  @ApiProperty({ description: 'Date the advance was paid', example: '2026-09-05' })
  @IsNotEmpty()
  @IsDateString()
  advanceDate: string;

  @ApiProperty({ description: 'Final amount paid. No tax breakup.', example: 50000 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'Advance amount must be greater than zero.' })
  amount: number;

  @ApiPropertyOptional({
    description:
      "The vendor's own reference number for the advance. Optional — many vendors do not issue one.",
    example: 'ADV/2026/0042',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  vendorAdvanceNumber?: string;

  @ApiPropertyOptional({
    description:
      "Storage key of the vendor's temporary/'kind of' invoice justifying the advance. Upload the file first, then pass its key — same as site invoices.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  fileKey?: string;

  @ApiPropertyOptional({ description: 'Original file name of the attachment' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string;

  @ApiPropertyOptional({ description: 'Free-text remarks' })
  @IsOptional()
  @IsString()
  remarks?: string;
}
