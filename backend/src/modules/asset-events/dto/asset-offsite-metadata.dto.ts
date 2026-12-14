import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { AssetEventTypes } from 'src/modules/asset-masters/constants/asset-masters.constants';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/**
 * `metadata` of SENT_FOR_REPAIR: who repairs the asset, where, and what is wrong with it.
 * The company is free text; there is no vendor master for repair shops.
 */
export class SendForRepairMetadataDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  repairCompany: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  state: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  issueDescription: string;
}

/**
 * `metadata` of EXTERNAL_HANDOVER: the person outside the portal who gets the asset, and their company.
 * Who gave it is the event's `createdBy` (the holder, or office staff when the asset is at the office).
 */
export class ExternalHandoverMetadataDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  recipientName: string;

  @Transform(trim)
  @IsString()
  @Matches(/^\d{10}$/, { message: 'recipientContact must be a 10-digit phone number' })
  recipientContact: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  companyName: string;

  @Transform(trimOrUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remark?: string;
}

/** `metadata` of REPAIR_RETURNED / EXTERNAL_RETURNED: an optional note on the condition it came back in. */
export class OffsiteReturnMetadataDto {
  @Transform(trimOrUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remark?: string;
}

export const OFFSITE_METADATA_DTOS: Partial<
  Record<
    AssetEventTypes,
    new () => SendForRepairMetadataDto | ExternalHandoverMetadataDto | OffsiteReturnMetadataDto
  >
> = {
  [AssetEventTypes.SENT_FOR_REPAIR]: SendForRepairMetadataDto,
  [AssetEventTypes.EXTERNAL_HANDOVER]: ExternalHandoverMetadataDto,
  [AssetEventTypes.REPAIR_RETURNED]: OffsiteReturnMetadataDto,
  [AssetEventTypes.EXTERNAL_RETURNED]: OffsiteReturnMetadataDto,
};
