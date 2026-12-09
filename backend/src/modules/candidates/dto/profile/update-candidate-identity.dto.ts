import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';
import {
  CANDIDATE_ID_PATTERNS,
  CANDIDATE_PROFILE_ERRORS,
} from '../../constants/candidate-profile.constants';
import { compactUpper } from './candidate-profile.transforms';

/** Identity numbers, as add-employee asks for them. */
export class UpdateCandidateIdentityDto {
  @ApiProperty({ example: '234567890123' })
  @Transform(compactUpper)
  @Matches(CANDIDATE_ID_PATTERNS.AADHAR, { message: CANDIDATE_PROFILE_ERRORS.AADHAR })
  aadharNumber: string;

  @ApiProperty({ example: 'ABCDE1234F' })
  @Transform(compactUpper)
  @Matches(CANDIDATE_ID_PATTERNS.PAN, { message: CANDIDATE_PROFILE_ERRORS.PAN })
  panNumber: string;

  @ApiPropertyOptional({ example: 'K1234567' })
  @Transform(compactUpper)
  @IsOptional()
  @Matches(CANDIDATE_ID_PATTERNS.PASSPORT, { message: CANDIDATE_PROFILE_ERRORS.PASSPORT })
  passportNumber?: string | null;

  @ApiPropertyOptional({ example: 'MP0920190001234' })
  @Transform(compactUpper)
  @IsOptional()
  @Matches(CANDIDATE_ID_PATTERNS.DRIVING_LICENSE, {
    message: CANDIDATE_PROFILE_ERRORS.DRIVING_LICENSE,
  })
  drivingLicenseNumber?: string | null;

  @ApiPropertyOptional({ example: '3112345678' })
  @Transform(compactUpper)
  @IsOptional()
  @Matches(CANDIDATE_ID_PATTERNS.ESIC, { message: CANDIDATE_PROFILE_ERRORS.ESIC })
  esicNumber?: string | null;

  @ApiPropertyOptional({ example: '100123456789' })
  @Transform(compactUpper)
  @IsOptional()
  @Matches(CANDIDATE_ID_PATTERNS.UAN, { message: CANDIDATE_PROFILE_ERRORS.UAN })
  uanNumber?: string | null;
}
