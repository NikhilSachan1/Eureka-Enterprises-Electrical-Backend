import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import {
  CANDIDATE_ID_PATTERNS,
  CANDIDATE_PROFILE_ERRORS,
  CANDIDATE_PROFILE_LIMITS,
} from '../../constants/candidate-profile.constants';
import { compactUpper, trimText } from './candidate-profile.transforms';

/** The salary account, as add-employee asks for it. */
export class UpdateCandidateBankDto {
  @ApiProperty({ description: 'A value from the bank names list', example: 'sbi' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_SHORT)
  bankName: string;

  @ApiProperty({ example: '12345678901' })
  @Transform(compactUpper)
  @Matches(CANDIDATE_ID_PATTERNS.ACCOUNT_NUMBER, {
    message: CANDIDATE_PROFILE_ERRORS.ACCOUNT_NUMBER,
  })
  accountNumber: string;

  @ApiProperty({ example: 'SBIN0001234' })
  @Transform(compactUpper)
  @Matches(CANDIDATE_ID_PATTERNS.IFSC, { message: CANDIDATE_PROFILE_ERRORS.IFSC })
  ifscCode: string;

  @ApiProperty({ example: 'Ravi Kumar' })
  @Transform(trimText)
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_SHORT)
  @Matches(CANDIDATE_ID_PATTERNS.HOLDER_NAME, { message: CANDIDATE_PROFILE_ERRORS.HOLDER_NAME })
  accountHolderName: string;
}
