import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

/** Close (part of) an advance's open balance as a loss: the money will not come back. */
export class CreateAdvanceLossDto {
  @ApiProperty({ description: 'Advance whose open balance is closed as a loss' })
  @IsNotEmpty()
  @IsUUID()
  advancePaymentId: string;

  @ApiProperty({ description: 'Date the balance was closed', example: '2026-12-17' })
  @IsNotEmpty()
  @IsDateString()
  lossDate: string;

  @ApiProperty({ example: 9180 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'Amount must be greater than zero.' })
  amount: number;

  @ApiPropertyOptional({
    description: 'Storage key of the proof (upload first, then pass the key)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  fileKey?: string;

  @ApiPropertyOptional({ description: 'Original file name of the proof' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string;

  @ApiProperty({ description: 'Why the money is not coming back' })
  @IsString()
  @IsNotEmpty({ message: 'Reason is required for a loss entry.' })
  @MaxLength(2000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  remarks: string;
}
