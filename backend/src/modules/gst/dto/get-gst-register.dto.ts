import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsUUID,
  IsString,
  IsInt,
  Min,
  IsEnum,
  IsIn,
  IsDateString,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PartyType } from 'src/modules/common/financials/financial.constants';

export const GST_SETTLEMENT_FILTERS = ['NOT_HELD', 'PENDING', 'IN_PROCESS', 'SETTLED'] as const;
export type GstSettlementFilter = (typeof GST_SETTLEMENT_FILTERS)[number];

export class GetGstRegisterDto {
  @ApiPropertyOptional({ description: 'Filter by site ID' })
  @IsUUID()
  @IsOptional()
  siteId?: string;

  @ApiPropertyOptional({ description: 'Filter by invoice ID (the entries of one invoice)' })
  @IsUUID()
  @IsOptional()
  invoiceId?: string;

  @ApiPropertyOptional({ enum: PartyType, description: 'Filter by party type' })
  @IsEnum(PartyType)
  @IsOptional()
  partyType?: PartyType;

  @ApiPropertyOptional({ description: 'Filter by invoice month (YYYY-MM)' })
  @IsString()
  @IsOptional()
  month?: string;

  @ApiPropertyOptional({ description: 'Filter by financial year (e.g., "2526")' })
  @IsString()
  @IsOptional()
  financialYear?: string;

  @ApiPropertyOptional({ description: 'Filter by vendor ID' })
  @IsUUID()
  @IsOptional()
  vendorId?: string;

  @ApiPropertyOptional({ description: 'Filter by contractor ID' })
  @IsUUID()
  @IsOptional()
  contractorId?: string;

  @ApiPropertyOptional({ description: 'Filter by verification status', enum: ['true', 'false'] })
  @IsIn(['true', 'false'])
  @IsOptional()
  isVerified?: string;

  @ApiPropertyOptional({
    description:
      'Held GST settlement: NOT_HELD (moved with the invoice payment), PENDING (to release / ' +
      'receive), IN_PROCESS (release booked, transfer not done), SETTLED (released / received)',
    enum: GST_SETTLEMENT_FILTERS,
  })
  @IsIn(GST_SETTLEMENT_FILTERS)
  @IsOptional()
  settlementStatus?: GstSettlementFilter;

  @ApiPropertyOptional({ description: 'Date range start — invoice date (ISO, e.g. 2026-04-01)' })
  @IsDateString()
  @IsOptional()
  dateFrom?: string;

  @ApiPropertyOptional({ description: 'Date range end — invoice date (ISO, e.g. 2026-04-30)' })
  @IsDateString()
  @IsOptional()
  dateTo?: string;

  @ApiPropertyOptional({ description: 'Search by invoice number (partial, case-insensitive)' })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ description: 'Sort field', default: 'createdAt' })
  @IsString()
  @IsOptional()
  sortField?: string;

  @ApiPropertyOptional({ description: 'Sort order (ASC/DESC)', default: 'DESC' })
  @IsString()
  @IsOptional()
  sortOrder?: string;

  @ApiPropertyOptional({ description: 'Page number', default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @ApiPropertyOptional({ description: 'Page size', default: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  pageSize?: number;
}
