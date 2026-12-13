import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { BaseGetDto } from 'src/utils/base-dto/base-get-dto';
import {
  JobEmploymentType,
  JobOpeningSortFields,
  JobOpeningStatus,
  JOB_OPENING_DTO_ERRORS,
} from '../constants/job-opening.constants';

export class GetJobOpeningDto extends BaseGetDto {
  @ApiPropertyOptional({ description: 'Search title, designation or location' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: JobOpeningStatus })
  @IsOptional()
  @IsEnum(JobOpeningStatus, { message: JOB_OPENING_DTO_ERRORS.INVALID_STATUS })
  status?: JobOpeningStatus;

  @ApiPropertyOptional({ enum: JobEmploymentType })
  @IsOptional()
  @IsEnum(JobEmploymentType, { message: JOB_OPENING_DTO_ERRORS.INVALID_EMPLOYMENT_TYPE })
  employmentType?: JobEmploymentType;

  @ApiPropertyOptional({ enum: JobOpeningSortFields })
  @IsOptional()
  @IsEnum(JobOpeningSortFields, { message: JOB_OPENING_DTO_ERRORS.INVALID_SORT_FIELD })
  declare sortField?: string;
}

/** Careers page query: always OPEN jobs, so no status filter. */
export class GetPublicJobOpeningDto extends BaseGetDto {
  @ApiPropertyOptional({ description: 'Search title, designation or location' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: JobEmploymentType })
  @IsOptional()
  @IsEnum(JobEmploymentType, { message: JOB_OPENING_DTO_ERRORS.INVALID_EMPLOYMENT_TYPE })
  employmentType?: JobEmploymentType;
}
