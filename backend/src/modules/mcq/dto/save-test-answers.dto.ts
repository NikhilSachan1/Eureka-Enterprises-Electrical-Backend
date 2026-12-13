import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional } from 'class-validator';
import { TestAnswers } from '../mcq.types';

export class SaveTestAnswersDto {
  @ApiPropertyOptional({
    description: 'Question id → chosen option indexes (from 0). Left out when nothing is answered.',
    example: { '4f6c…': [1], '9a2e…': [0, 2] },
  })
  @IsOptional()
  @IsObject()
  answers?: TestAnswers;
}
