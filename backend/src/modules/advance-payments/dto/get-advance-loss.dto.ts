import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsArray, IsDateString, IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';
import { BaseGetDto } from 'src/utils/base-dto/base-get-dto';
import {
  FinancialApprovalStatus,
  PartyType,
} from 'src/modules/common/financials/financial.constants';

/** `?x=a` arrives as a string and `?x=a&x=b` as an array; both become an array. */
function toArray(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  return Array.isArray(value) ? value : [value as string];
}

export class GetAdvanceLossDto extends BaseGetDto {
  @ApiPropertyOptional({ description: 'Filter by one or more sites', type: [String] })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  siteId?: string[];

  @ApiPropertyOptional({ description: 'Filter by one or more companies', type: [String] })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  companyId?: string[];

  @ApiPropertyOptional({
    enum: PartyType,
    description: 'PURCHASE = vendor advances, SALE = contractor advances',
  })
  @IsOptional()
  @IsEnum(PartyType)
  partyType?: PartyType;

  @ApiPropertyOptional({ description: 'Filter by one or more contractors', type: [String] })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  contractorId?: string[];

  @ApiPropertyOptional({ description: 'Filter by one or more vendors', type: [String] })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  vendorId?: string[];

  @ApiPropertyOptional({ description: 'Filter by advance' })
  @IsOptional()
  @IsUUID()
  advancePaymentId?: string;

  @ApiPropertyOptional({ description: 'Search by PO number (partial, case-insensitive)' })
  @IsOptional()
  @IsString()
  poNumber?: string;

  @ApiPropertyOptional({ enum: FinancialApprovalStatus, isArray: true })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsEnum(FinancialApprovalStatus, { each: true })
  approvalStatus?: FinancialApprovalStatus[];

  @ApiPropertyOptional({ description: 'Loss date from (inclusive)' })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({ description: 'Loss date to (inclusive)' })
  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @ApiPropertyOptional({ description: 'Search advance number / PO number' })
  @IsOptional()
  @IsString()
  search?: string;
}
