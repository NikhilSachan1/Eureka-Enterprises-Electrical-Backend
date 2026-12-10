import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import { MCQ_LIMITS } from '../constants/mcq.constants';

/** HR sets the test up each time it is sent; questions come at random from the bank. */
export class SendTestDto {
  @ApiProperty({ example: 20, description: 'Questions picked at random from the bank' })
  @IsInt()
  @Min(1)
  @Max(MCQ_LIMITS.MAX_QUESTIONS_PER_TEST)
  questionCount: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @Max(MCQ_LIMITS.MAX_MARKS_PER_QUESTION)
  marksPerQuestion: number;

  @ApiProperty({ example: 12, description: 'Marks needed to pass; a guide for HR' })
  @IsInt()
  @Min(0)
  passMarks: number;

  @ApiProperty({ example: 30 })
  @IsInt()
  @Min(MCQ_LIMITS.MIN_DURATION_MINUTES)
  @Max(MCQ_LIMITS.MAX_DURATION_MINUTES)
  durationMinutes: number;
}
