import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { MCQ_ERRORS, MCQ_LIMITS, McqLevel } from '../constants/mcq.constants';

export class CreateMcqQuestionDto {
  @ApiProperty({ example: 'What is the SI unit of electric current?' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MCQ_LIMITS.QUESTION_MAX_LENGTH)
  question: string;

  @ApiProperty({ example: ['Volt', 'Ampere', 'Ohm', 'Watt'], type: [String] })
  @IsArray()
  @ArrayMinSize(MCQ_LIMITS.MIN_OPTIONS, { message: MCQ_ERRORS.OPTION_COUNT })
  @ArrayMaxSize(MCQ_LIMITS.MAX_OPTIONS, { message: MCQ_ERRORS.OPTION_COUNT })
  @IsString({ each: true })
  @MaxLength(MCQ_LIMITS.OPTION_MAX_LENGTH, { each: true })
  options: string[];

  @ApiProperty({
    example: [1],
    type: [Number],
    description: 'Indexes of the correct options, from 0. One or more.',
  })
  @IsArray()
  @ArrayMinSize(1, { message: MCQ_ERRORS.CORRECT_OPTION })
  @ArrayMaxSize(MCQ_LIMITS.MAX_OPTIONS, { message: MCQ_ERRORS.CORRECT_OPTION })
  @IsInt({ each: true })
  @Min(0, { each: true })
  correctIndexes: number[];

  @ApiPropertyOptional({
    example: 'The ampere is the SI base unit of electric current.',
    description: 'Why the correct option is correct. Shown with the answers after submission.',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MCQ_LIMITS.EXPLANATION_MAX_LENGTH)
  explanation?: string | null;

  @ApiProperty({ enum: McqLevel, example: McqLevel.BASIC })
  @IsEnum(McqLevel, { message: MCQ_ERRORS.INVALID_LEVEL })
  level: McqLevel;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
