import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  JOB_APPLICATION_HR_ERRORS,
  JOB_APPLICATION_NOTE_MAX_LENGTH,
} from '../constants/job-application.constants';

/** Why a rejected application is reopened; the candidate sees it. */
export class ReopenJobApplicationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: JOB_APPLICATION_HR_ERRORS.REASON_REQUIRED })
  @MaxLength(JOB_APPLICATION_NOTE_MAX_LENGTH)
  reason: string;
}
