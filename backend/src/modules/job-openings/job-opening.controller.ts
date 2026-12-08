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
import { JobOpeningService } from './job-opening.service';
import {
  CreateJobOpeningDto,
  GetJobOpeningDto,
  UpdateJobOpeningDto,
  UpdateJobOpeningStatusDto,
} from './dto';
import { JOB_OPENING_PERMISSIONS } from './constants/job-opening.constants';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';

@ApiTags('Recruitment - Job Openings')
@ApiBearerAuth('JWT-auth')
@Controller('job-openings')
export class JobOpeningController {
  constructor(private readonly service: JobOpeningService) {}

  @Post()
  @RequiredPermission(JOB_OPENING_PERMISSIONS.CREATE)
  @ApiOperation({ summary: 'Create a job opening (starts as DRAFT)' })
  create(@Body() dto: CreateJobOpeningDto, @GetUser('id') userId: string) {
    return this.service.create(dto, userId);
  }

  @Get()
  @RequiredPermission(JOB_OPENING_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'List job openings (all statuses)' })
  findAll(@Query() query: GetJobOpeningDto) {
    return this.service.findAll(query);
  }

  @Get(':id')
  @RequiredPermission(JOB_OPENING_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'Get a job opening by id' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findById(id);
  }

  @Patch(':id')
  @RequiredPermission(JOB_OPENING_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Update a job opening' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateJobOpeningDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.update(id, dto, userId);
  }

  @Patch(':id/status')
  @RequiredPermission(JOB_OPENING_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: 'Publish (OPEN), close (CLOSED) or reopen a job opening' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateJobOpeningStatusDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.updateStatus(id, dto.status, userId);
  }

  @Delete(':id')
  @RequiredPermission(JOB_OPENING_PERMISSIONS.DELETE)
  @ApiOperation({ summary: 'Delete a job opening' })
  remove(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.service.remove(id, userId);
  }
}
