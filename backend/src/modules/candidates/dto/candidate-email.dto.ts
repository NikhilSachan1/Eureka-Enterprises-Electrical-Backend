import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, MaxLength } from 'class-validator';
import { CANDIDATE_VALIDATION } from '../constants/candidate.constants';

/** Emails are compared in lower case. */
export const toLowerEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class CandidateEmailDto {
  @ApiProperty({ example: 'rahul.sharma@example.com' })
  @Transform(toLowerEmail)
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_VALIDATION.EMAIL_MAX_LENGTH)
  email: string;
}
