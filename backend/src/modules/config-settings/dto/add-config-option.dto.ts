import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsString, Length, ValidateIf } from 'class-validator';
import { CONFIG_OPTION_LIMITS, ConfigOptionKind } from '../constants/config-option.constants';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

export class AddConfigOptionDto {
  @ApiProperty({ enum: ConfigOptionKind, description: 'Which dropdown gets the new option' })
  @IsEnum(ConfigOptionKind)
  kind: ConfigOptionKind;

  @ApiProperty({
    description: 'Name shown in the dropdown, e.g. "Saraswat Bank", "Kanpur" or "kVA"',
  })
  @Transform(trimString)
  @IsString()
  @Length(CONFIG_OPTION_LIMITS.LABEL_MIN, CONFIG_OPTION_LIMITS.LABEL_MAX)
  label: string;

  @ApiProperty({
    required: false,
    description: 'For a city: the state key it belongs to, as the state dropdown gives it',
  })
  @Transform(trimString)
  @ValidateIf((dto: AddConfigOptionDto) => dto.kind === ConfigOptionKind.CITY)
  @IsString()
  @IsNotEmpty()
  state?: string;
}

export interface AddConfigOptionResult {
  message: string;
  kind: ConfigOptionKind;
  label: string;
  value: string;
  /** False when the option was already in the list; it is returned so the form can select it. */
  isNew: boolean;
}
