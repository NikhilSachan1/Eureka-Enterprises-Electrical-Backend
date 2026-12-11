import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  ApplicationSkipStage,
  JOB_APPLICATION_HR_ERRORS,
  JOB_APPLICATION_NOTE_MAX_LENGTH,
} from '../constants/job-application.constants';

/** Skip the MCQ test or the interviews; the reason stays in the history. */
export class SkipJobApplicationStageDto {
  @ApiProperty({ enum: ApplicationSkipStage })
  @IsEnum(ApplicationSkipStage)
  stage: ApplicationSkipStage;

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: JOB_APPLICATION_HR_ERRORS.REASON_REQUIRED })
  @MaxLength(JOB_APPLICATION_NOTE_MAX_LENGTH)
  reason: string;
}
