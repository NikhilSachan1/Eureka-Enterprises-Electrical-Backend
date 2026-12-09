import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { CANDIDATE_ERRORS, CANDIDATE_VALIDATION } from '../../constants/candidate.constants';
import {
  CANDIDATE_PROFILE_ERRORS,
  CANDIDATE_PROFILE_LIMITS,
} from '../../constants/candidate-profile.constants';
import { emptyToNull, trimText } from './candidate-profile.transforms';

/** Same fields as an employee's personal details. */
export class UpdateCandidatePersonalDto {
  @ApiProperty({ example: 'Ramesh Sharma' })
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_SHORT)
  fatherName: string;

  @ApiProperty({ example: '1998-04-21' })
  @IsDateString()
  dateOfBirth: string;

  @ApiProperty({ description: 'A value from the genders list', example: 'male' })
  @IsString()
  @IsNotEmpty()
  gender: string;

  @ApiProperty({ description: 'A value from the blood groups list', example: 'b_posi' })
  @IsString()
  @IsNotEmpty()
  bloodGroup: string;

  @ApiProperty({ example: '9876500000' })
  @Transform(trimText)
  @Matches(CANDIDATE_VALIDATION.PHONE_PATTERN, { message: CANDIDATE_ERRORS.PHONE_PATTERN })
  emergencyContactNumber: string;

  @ApiProperty({ example: '12-B' })
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_SHORT)
  houseNumber: string;

  @ApiProperty({ example: 'Shanti Nagar' })
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_MEDIUM)
  streetName: string;

  @ApiPropertyOptional({ example: 'Near City Hospital' })
  @Transform(emptyToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_MEDIUM)
  landmark?: string | null;

  @ApiProperty({
    description: 'A state from the geography configuration',
    example: 'Madhya Pradesh',
  })
  @IsString()
  @IsNotEmpty()
  state: string;

  @ApiProperty({ example: 'Indore' })
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_SHORT)
  city: string;

  @ApiProperty({ example: '452001' })
  @Transform(trimText)
  @Matches(CANDIDATE_PROFILE_LIMITS.PINCODE_PATTERN, { message: CANDIDATE_PROFILE_ERRORS.PINCODE })
  pincode: string;
}
