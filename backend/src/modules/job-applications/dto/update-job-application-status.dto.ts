import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  JobApplicationStatus,
  JOB_APPLICATION_HR_ERRORS,
  JOB_APPLICATION_NOTE_MAX_LENGTH,
} from '../constants/job-application.constants';

export class UpdateJobApplicationStatusDto {
  @ApiProperty({ enum: JobApplicationStatus, example: JobApplicationStatus.SHORTLISTED })
  @IsEnum(JobApplicationStatus, { message: JOB_APPLICATION_HR_ERRORS.INVALID_STATUS })
  status: JobApplicationStatus;

  @ApiPropertyOptional({ description: 'Why; required when rejecting' })
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_NOTE_MAX_LENGTH)
  note?: string;
}
