import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsOptional,
  IsArray,
  IsUUID,
  IsString,
  IsInt,
  Min,
  IsEnum,
  IsDateString,
  IsBoolean,
} from 'class-validator';
import { PartyType } from 'src/modules/common/financials/financial.constants';
import { PaymentTypeFilter } from 'src/modules/book-payments/constants/book-payment.constants';
import { BankTransferDirection } from 'src/modules/common/financials/advance-closure.helper';

function toArray(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  return Array.isArray(value) ? value : [value as string];
}

export class GetBankTransferDto {
  @ApiPropertyOptional({ type: [String], description: 'Filter by one or more company IDs' })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  companyId?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Filter by one or more site IDs' })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  siteId?: string[];

  @ApiPropertyOptional({ enum: PartyType, description: 'Filter by party type' })
  @IsEnum(PartyType)
  @IsOptional()
  partyType?: PartyType;

  @ApiPropertyOptional({ description: 'Filter by invoice ID' })
  @IsUUID()
  @IsOptional()
  invoiceId?: string;

  @ApiPropertyOptional({ description: 'Filter by book payment ID' })
  @IsUUID()
  @IsOptional()
  bookPaymentId?: string;

  @ApiPropertyOptional({ type: [String], description: 'Filter by one or more contractor IDs' })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  contractorId?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Filter by one or more vendor IDs' })
  @Transform(({ value }) => toArray(value))
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  vendorId?: string[];

  @ApiPropertyOptional({ description: 'Filter by financial year (e.g., "2526")' })
  @IsString()
  @IsOptional()
  financialYear?: string;

  @ApiPropertyOptional({
    description: 'Date range start on transferDate (ISO date string, inclusive)',
  })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({
    description: 'Date range end on transferDate (ISO date string, inclusive)',
  })
  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @ApiPropertyOptional({
    description:
      'Free-text search — matches UTR number, payment-advice reference number, invoice, JMC, PO or advance number, or the exact amount',
  })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ description: 'Search by parent PO number (partial, case-insensitive)' })
  @IsString()
  @IsOptional()
  poNumber?: string;

  @ApiPropertyOptional({
    description: 'Search by parent invoice number (partial, case-insensitive)',
  })
  @IsString()
  @IsOptional()
  invoiceNumber?: string;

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

  @ApiPropertyOptional({
    enum: PaymentTypeFilter,
    description:
      'INVOICE = invoice payment, ADVANCE = advance (vendor), GST = held GST released / received',
  })
  @IsEnum(PaymentTypeFilter)
  @IsOptional()
  paymentType?: PaymentTypeFilter;

  @ApiPropertyOptional({
    enum: BankTransferDirection,
    description: 'PAID (debit, money out) or RECEIVED (credit, money in)',
  })
  @IsEnum(BankTransferDirection)
  @IsOptional()
  direction?: BankTransferDirection;

  @ApiPropertyOptional({ description: 'Filter by the paying company bank account id' })
  @IsUUID()
  @IsOptional()
  paidFromAccountId?: string;

  @ApiPropertyOptional({
    description: 'Filter by paying company bank account name (partial match)',
  })
  @IsString()
  @IsOptional()
  paidFromAccountName?: string;

  @ApiPropertyOptional({
    description:
      'true = only transfers with a paying account linked; false = only ones without one',
  })
  @Transform(({ value, key, obj }) => {
    const raw = obj?.[key] ?? value;
    if (raw === false || raw === 'false') return false;
    if (raw === true || raw === 'true') return true;
    return undefined;
  })
  @IsBoolean()
  @IsOptional()
  hasPaidFromAccount?: boolean;
}
