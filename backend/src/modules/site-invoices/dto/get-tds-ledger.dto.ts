import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsArray, IsIn, IsOptional } from 'class-validator';
import { GetInvoiceLedgerDto } from './get-invoice-ledger.dto';
import { TDS_LEDGER_STATUSES, TdsLedgerStatus } from '../constants/tds-ledger.constants';

/**
 * TDS ledger filters: the ledger's own (party, company, project, period on the invoice date,
 * search on the invoice number) plus where the TDS stands. Payment status does not apply.
 */
export class GetTdsLedgerDto extends GetInvoiceLedgerDto {
  @ApiPropertyOptional({ enum: TDS_LEDGER_STATUSES, isArray: true })
  @Transform(({ value }) =>
    value === undefined || value === null || value === ''
      ? undefined
      : Array.isArray(value)
      ? value
      : [value],
  )
  @IsOptional()
  @IsArray()
  @IsIn(TDS_LEDGER_STATUSES, { each: true })
  tdsStatus?: TdsLedgerStatus[];
}
