import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class ChangeMcqQuestionStatusDto {
  @ApiProperty({ description: 'Inactive questions are not picked for new tests' })
  @IsBoolean()
  isActive: boolean;
}
