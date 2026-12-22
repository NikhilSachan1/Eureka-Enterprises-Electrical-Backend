import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequiredPermission } from '../auth/decorators/required-permission.decorator';
import { RESIGNATION_PERMISSIONS } from './constants/resignation.constants';
import {
  AcceptResignationDto,
  ChangeResignationDto,
  GetResignationDto,
  RecordResignationDto,
  ResignationReasonDto,
  TerminateEmployeeDto,
} from './dto';
import { ResignationService } from './resignation.service';

@ApiTags('Resignations')
@ApiBearerAuth('JWT-auth')
@Controller('resignations')
export class ResignationController {
  constructor(private readonly service: ResignationService) {}

  @Get()
  @RequiredPermission(RESIGNATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'All resignations' })
  findAll(@Query() query: GetResignationDto, @GetUser('id') userId: string) {
    return this.service.findAll(query, userId);
  }

  // Before ":id", which would match it.
  @Get('candidates')
  @RequiredPermission(RESIGNATION_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Active employees with no exit open' })
  candidates(@GetUser('id') userId: string) {
    return this.service.candidates(userId);
  }

  @Post()
  @RequiredPermission(RESIGNATION_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Record a resignation the employee gave outside the app' })
  record(@Body() dto: RecordResignationDto, @GetUser('id') userId: string) {
    return this.service.record(dto, userId);
  }

  @Post('terminate')
  @RequiredPermission(RESIGNATION_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Terminate an employee; the settlement draft starts' })
  terminate(@Body() dto: TerminateEmployeeDto, @GetUser('id') userId: string) {
    return this.service.terminate(dto, userId);
  }

  @Get(':id')
  @RequiredPermission(RESIGNATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'One resignation with its history' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.service.findOne(id, userId);
  }

  @Get(':id/letter')
  @RequiredPermission(RESIGNATION_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'A link to the acceptance letter PDF' })
  letter(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.letterForHr(id);
  }

  @Post(':id/accept')
  @RequiredPermission(RESIGNATION_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Accept, and fix the last working day' })
  accept(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptResignationDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.accept(id, dto, userId);
  }

  @Post(':id/reject')
  @RequiredPermission(RESIGNATION_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Do not accept; the employee stays' })
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResignationReasonDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.reject(id, dto, userId);
  }

  @Post(':id/change')
  @RequiredPermission(RESIGNATION_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Change the last working day or the notice decision' })
  change(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeResignationDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.change(id, dto, userId);
  }

  @Post(':id/cancel')
  @RequiredPermission(RESIGNATION_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Cancel an accepted resignation; the employee stays' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResignationReasonDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.cancel(id, dto, userId);
  }
}
