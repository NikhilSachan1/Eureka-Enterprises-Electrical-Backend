import { PartialType } from '@nestjs/swagger';
import { CreateMcqQuestionDto } from './create-mcq-question.dto';

export class UpdateMcqQuestionDto extends PartialType(CreateMcqQuestionDto) {}
