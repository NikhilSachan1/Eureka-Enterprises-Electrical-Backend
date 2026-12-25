import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { MCQ_CSV_COLUMNS, MCQ_CSV_OPTIONAL_COLUMNS, MCQ_LIMITS } from '../constants/mcq.constants';

export class ImportMcqQuestionsDto {
  @ApiProperty({
    description: `CSV text. Header: ${MCQ_CSV_COLUMNS.join(
      ',',
    )}, optionally followed by ${MCQ_CSV_OPTIONAL_COLUMNS.join(' and ')}.`,
    example: `${[...MCQ_CSV_COLUMNS, ...MCQ_CSV_OPTIONAL_COLUMNS].join(
      ',',
    )}\n"What is the SI unit of current?",Volt,Ampere,Ohm,Watt,B,"The ampere is the SI unit of current.",Basic`,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MCQ_LIMITS.IMPORT_MAX_LENGTH)
  csv: string;
}
