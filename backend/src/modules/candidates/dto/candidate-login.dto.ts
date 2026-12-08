import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { CANDIDATE_VALIDATION } from '../constants/candidate.constants';
import { CandidateEmailDto } from './candidate-email.dto';

export class CandidateLoginDto extends CandidateEmailDto {
  @ApiProperty({ example: 'Secret123' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_VALIDATION.PASSWORD_MAX_LENGTH)
  password: string;
}
