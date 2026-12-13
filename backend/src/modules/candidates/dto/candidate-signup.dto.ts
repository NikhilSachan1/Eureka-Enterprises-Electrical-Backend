import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CANDIDATE_ERRORS, CANDIDATE_VALIDATION } from '../constants/candidate.constants';
import { CandidateEmailDto } from './candidate-email.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CandidateSignupDto extends CandidateEmailDto {
  @ApiProperty({ example: 'Rahul' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_VALIDATION.NAME_MAX_LENGTH)
  firstName: string;

  @ApiProperty({ example: 'Sharma' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_VALIDATION.NAME_MAX_LENGTH)
  lastName: string;

  @ApiProperty({ example: '9876543210' })
  @Transform(trim)
  @IsString()
  @Matches(CANDIDATE_VALIDATION.PHONE_PATTERN, { message: CANDIDATE_ERRORS.PHONE_PATTERN })
  phone: string;

  @ApiProperty({ example: 'Secret123' })
  @IsString()
  @MinLength(CANDIDATE_VALIDATION.PASSWORD_MIN_LENGTH)
  @MaxLength(CANDIDATE_VALIDATION.PASSWORD_MAX_LENGTH)
  @Matches(CANDIDATE_VALIDATION.PASSWORD_PATTERN, { message: CANDIDATE_ERRORS.PASSWORD_PATTERN })
  password: string;
}
