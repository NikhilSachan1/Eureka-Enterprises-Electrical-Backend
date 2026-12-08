import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { JobOpeningStatus, JOB_OPENING_DTO_ERRORS } from '../constants/job-opening.constants';

export class UpdateJobOpeningStatusDto {
  @ApiProperty({ enum: JobOpeningStatus, example: JobOpeningStatus.OPEN })
  @IsEnum(JobOpeningStatus, { message: JOB_OPENING_DTO_ERRORS.INVALID_STATUS })
  status: JobOpeningStatus;
}
