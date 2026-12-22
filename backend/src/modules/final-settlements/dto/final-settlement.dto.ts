import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { BaseGetDto } from 'src/utils/base-dto/base-get-dto';
import {
  ExitType,
  FINAL_SETTLEMENT_ERRORS,
  FINAL_SETTLEMENT_LIMITS,
  FinalSettlementStatus,
} from '../constants/final-settlement.constants';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class GetFinalSettlementDto extends BaseGetDto {
  @ApiPropertyOptional({ description: 'Search employee name or code' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: FinalSettlementStatus })
  @IsOptional()
  @IsEnum(FinalSettlementStatus)
  status?: FinalSettlementStatus;

  @ApiPropertyOptional({ enum: ExitType })
  @IsOptional()
  @IsEnum(ExitType)
  exitType?: ExitType;
}

/** Start the settlement of an employee who already has a last working day. */
export class StartFinalSettlementDto {
  @ApiProperty()
  @IsUUID()
  userId: string;
}

export class FinalSettlementNoteDto {
  @ApiPropertyOptional()
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(FINAL_SETTLEMENT_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}

export class CancelFinalSettlementDto {
  @ApiProperty({ example: 'Started for the wrong employee.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(FINAL_SETTLEMENT_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}

/** One payment that brings the expense or fuel ledger to 0. */
export class SettleLedgerDto {
  @ApiProperty({ description: 'The balance on the page: + to the employee, − from them' })
  @IsNumber({ maxDecimalPlaces: 2 })
  amount: number;

  @ApiProperty({ description: 'Company bank account the money went out of (or came into)' })
  @IsUUID()
  paidFromAccountId: string;

  @ApiProperty({ example: '2027-01-20' })
  @Matches(DAY_PATTERN, { message: FINAL_SETTLEMENT_ERRORS.INVALID_DATE })
  paidOn: string;

  @ApiPropertyOptional()
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(FINAL_SETTLEMENT_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
