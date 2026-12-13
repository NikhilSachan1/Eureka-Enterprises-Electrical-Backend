import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { McqQuestionService } from './mcq-question.service';
import {
  ChangeMcqQuestionStatusDto,
  CreateMcqQuestionDto,
  GetMcqQuestionsDto,
  ImportMcqQuestionsDto,
  UpdateMcqQuestionDto,
} from './dto';
import { MCQ_PERMISSIONS } from './constants/mcq.constants';
import { JOB_APPLICATION_PERMISSIONS } from '../job-applications/constants/job-application.constants';
import { McqBankSize } from './mcq.types';

@ApiTags('Recruitment - MCQ Questions')
@ApiBearerAuth('JWT-auth')
@Controller('mcq/questions')
export class McqQuestionController {
  constructor(private readonly service: McqQuestionService) {}

  @Get()
  @RequiredPermission(MCQ_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'List the question bank' })
  findAll(@Query() query: GetMcqQuestionsDto) {
    return this.service.findAll(query);
  }

  @Post('import')
  @RequiredPermission(MCQ_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Import questions from CSV text (all or nothing)' })
  import(@Body() dto: ImportMcqQuestionsDto, @GetUser('id') userId: string) {
    return this.service.import(dto, userId);
  }

  @Get('bank-size')
  @RequiredPermission(JOB_APPLICATION_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Active questions in the bank, for the send-test form' })
  bankSize(): Promise<McqBankSize> {
    return this.service.bankSize();
  }

  @Get(':id')
  @RequiredPermission(MCQ_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'Get a question' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findById(id);
  }

  @Post()
  @RequiredPermission(MCQ_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Add a question' })
  create(@Body() dto: CreateMcqQuestionDto, @GetUser('id') userId: string) {
    return this.service.create(dto, userId);
  }

  @Patch(':id')
  @RequiredPermission(MCQ_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Edit a question (tests already sent keep their copy)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMcqQuestionDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.update(id, dto, userId);
  }

  @Patch(':id/status')
  @RequiredPermission(MCQ_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Switch a question on or off for new tests' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeMcqQuestionStatusDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.changeStatus(id, dto, userId);
  }

  @Delete(':id')
  @RequiredPermission(MCQ_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Delete a question' })
  remove(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.service.remove(id, userId);
  }
}
