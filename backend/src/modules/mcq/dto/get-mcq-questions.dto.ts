import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { BaseGetDto } from 'src/utils/base-dto/base-get-dto';
import { McqAnswerType, McqLevel, McqQuestionSortFields } from '../constants/mcq.constants';

/**
 * Reads the raw query value: the global pipe's implicit conversion has already turned the
 * string 'false' into true by the time `value` arrives.
 */
const toBoolean = ({ obj, key }: { obj: Record<string, unknown>; key: string }): unknown => {
  const raw = obj[key];
  if (raw === 'true' || raw === true) return true;
  if (raw === 'false' || raw === false) return false;
  return raw;
};

export class GetMcqQuestionsDto extends BaseGetDto {
  @ApiPropertyOptional({ description: 'Search the question, its options or its explanation' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: McqAnswerType, description: 'One correct option, or several' })
  @IsOptional()
  @IsEnum(McqAnswerType)
  answerType?: McqAnswerType;

  @ApiPropertyOptional({ enum: McqLevel })
  @IsOptional()
  @IsEnum(McqLevel)
  level?: McqLevel;

  @ApiPropertyOptional({ enum: McqQuestionSortFields })
  @IsOptional()
  @IsEnum(McqQuestionSortFields)
  declare sortField?: string;
}
