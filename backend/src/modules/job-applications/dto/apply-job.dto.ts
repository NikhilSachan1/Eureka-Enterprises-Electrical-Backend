import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class ApplyJobDto {
  @ApiProperty({ format: 'uuid', description: 'The open job to apply for' })
  @IsUUID('4', { message: 'Choose a valid job.' })
  jobOpeningId: string;
}
