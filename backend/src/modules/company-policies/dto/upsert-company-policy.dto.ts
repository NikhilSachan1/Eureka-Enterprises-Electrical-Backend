import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  COMPANY_POLICY_ERRORS,
  COMPANY_POLICY_LIMITS,
} from '../constants/company-policy.constants';

export class CreateCompanyPolicyDto {
  @ApiProperty({ example: 'Leave Policy' })
  @IsString()
  @MinLength(1, { message: COMPANY_POLICY_ERRORS.TITLE_REQUIRED })
  @MaxLength(COMPANY_POLICY_LIMITS.TITLE_MAX_LENGTH)
  title: string;

  @ApiProperty({ description: 'Rich text (HTML) from the editor' })
  @IsString()
  @MinLength(1, { message: COMPANY_POLICY_ERRORS.CONTENT_REQUIRED })
  @MaxLength(COMPANY_POLICY_LIMITS.CONTENT_MAX_LENGTH)
  content: string;

  @ApiPropertyOptional({ description: 'Shown to employees and candidates; default true' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCompanyPolicyDto {
  @ApiProperty({ example: 'Leave Policy' })
  @IsString()
  @MinLength(1, { message: COMPANY_POLICY_ERRORS.TITLE_REQUIRED })
  @MaxLength(COMPANY_POLICY_LIMITS.TITLE_MAX_LENGTH)
  title: string;

  @ApiProperty({ description: 'Rich text (HTML) from the editor' })
  @IsString()
  @MinLength(1, { message: COMPANY_POLICY_ERRORS.CONTENT_REQUIRED })
  @MaxLength(COMPANY_POLICY_LIMITS.CONTENT_MAX_LENGTH)
  content: string;

  @ApiPropertyOptional({ description: 'What changed and why; kept in the history' })
  @IsOptional()
  @IsString()
  @MaxLength(COMPANY_POLICY_LIMITS.NOTE_MAX_LENGTH)
  note?: string;
}
