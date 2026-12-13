import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { OFFER_ERRORS, OFFER_LIMITS } from '../constants/offer.constants';

/** Withdraw (HR), keep after a counter (HR) or decline (candidate): a reason is required. */
export class OfferReasonDto {
  @ApiProperty()
  @IsString()
  @MinLength(1, { message: OFFER_ERRORS.REASON_REQUIRED })
  @MaxLength(OFFER_LIMITS.NOTE_MAX_LENGTH)
  reason: string;
}
