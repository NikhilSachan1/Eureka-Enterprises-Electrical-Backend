import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { BaseGetDto } from 'src/utils/base-dto/base-get-dto';
import {
  JobApplicationStatus,
  JOB_APPLICATION_HR_ERRORS,
} from '../constants/job-application.constants';

export class GetJobApplicationsDto extends BaseGetDto {
  @ApiPropertyOptional({ description: 'Search candidate name, email or mobile' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: JobApplicationStatus })
  @IsOptional()
  @IsEnum(JobApplicationStatus, { message: JOB_APPLICATION_HR_ERRORS.INVALID_STATUS })
  status?: JobApplicationStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  jobOpeningId?: string;
}
