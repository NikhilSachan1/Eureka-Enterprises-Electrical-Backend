import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CANDIDATE_PROFILE_LIMITS } from '../../constants/candidate-profile.constants';
import { emptyToNull, trimText } from './candidate-profile.transforms';

export class CandidateEducationItemDto {
  @ApiProperty({ description: 'A value from the degrees list', example: 'btech' })
  @IsString()
  @IsNotEmpty()
  degree: string;

  @ApiProperty({ description: 'A value from the branches list', example: 'ele_elec_eng' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_SHORT)
  branch: string;

  @ApiProperty({ example: 'SGSITS Indore' })
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_MEDIUM)
  institution: string;

  @ApiProperty({ example: 2020 })
  @IsInt()
  @Min(CANDIDATE_PROFILE_LIMITS.EARLIEST_PASSING_YEAR)
  @Max(new Date().getFullYear() + CANDIDATE_PROFILE_LIMITS.FUTURE_PASSING_YEARS)
  passingYear: number;

  @ApiProperty({ example: 72.5, description: 'Percentage; convert CGPA before entering' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  scorePercent: number;
}

export class CandidateExperienceItemDto {
  @ApiProperty({ example: 'Siemens Ltd' })
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_MEDIUM)
  company: string;

  @ApiProperty({ example: 'Testing Engineer' })
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.TEXT_SHORT)
  designation: string;

  @ApiProperty({ example: '2021-07-01' })
  @IsDateString()
  startDate: string;

  @ApiPropertyOptional({ example: '2023-03-31' })
  @Transform(emptyToNull)
  @IsOptional()
  @IsDateString()
  endDate?: string | null;

  @ApiProperty()
  @IsBoolean()
  isCurrent: boolean;

  @ApiPropertyOptional()
  @Transform(emptyToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CANDIDATE_PROFILE_LIMITS.RESPONSIBILITIES_MAX_LENGTH)
  responsibilities?: string | null;
}

export class UpdateCandidateEducationExperienceDto {
  @ApiProperty()
  @IsBoolean()
  isFresher: boolean;

  @ApiProperty({ type: [CandidateEducationItemDto], description: 'The most recent degree' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CANDIDATE_PROFILE_LIMITS.MAX_EDUCATION)
  @ValidateNested({ each: true })
  @Type(() => CandidateEducationItemDto)
  education: CandidateEducationItemDto[];

  @ApiPropertyOptional({
    type: [CandidateExperienceItemDto],
    description: 'The most recent job; leave out for a fresher',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CANDIDATE_PROFILE_LIMITS.MAX_EXPERIENCE)
  @ValidateNested({ each: true })
  @Type(() => CandidateExperienceItemDto)
  experience?: CandidateExperienceItemDto[];

  @ApiPropertyOptional({ example: 4, description: 'Total whole years; needed unless a fresher' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(CANDIDATE_PROFILE_LIMITS.MAX_TOTAL_EXPERIENCE_YEARS)
  totalExperienceYears?: number | null;

  @ApiProperty({ example: ['Relay testing', 'AutoCAD'] })
  @Transform(({ value }) =>
    Array.isArray(value)
      ? [...new Set(value.map((skill) => (typeof skill === 'string' ? skill.trim() : skill)))]
      : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CANDIDATE_PROFILE_LIMITS.MAX_SKILLS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(CANDIDATE_PROFILE_LIMITS.SKILL_MAX_LENGTH, { each: true })
  skills: string[];
}
