import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsNumber, IsOptional, Max, Min } from 'class-validator';
import {
  CANDIDATE_NOTICE_PERIOD_DAYS,
  CANDIDATE_PROFILE_LIMITS,
} from '../../constants/candidate-profile.constants';
import { emptyToNull } from './candidate-profile.transforms';

export class UpdateCandidateSalaryNoticeDto {
  @ApiPropertyOptional({ example: 480000, description: 'Annual CTC in rupees; not for freshers' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(CANDIDATE_PROFILE_LIMITS.MAX_CTC)
  currentCtc?: number | null;

  @ApiProperty({ example: 600000, description: 'Annual CTC in rupees' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(CANDIDATE_PROFILE_LIMITS.MAX_CTC)
  expectedCtc: number;

  @ApiProperty({ enum: CANDIDATE_NOTICE_PERIOD_DAYS })
  @IsIn([...CANDIDATE_NOTICE_PERIOD_DAYS])
  noticePeriodDays: number;

  @ApiProperty()
  @IsBoolean()
  isServingNotice: boolean;

  @ApiPropertyOptional({ example: '2027-01-31' })
  @Transform(emptyToNull)
  @IsOptional()
  @IsDateString()
  lastWorkingDay?: string | null;
}
