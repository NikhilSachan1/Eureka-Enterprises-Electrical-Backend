import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { JobOpeningService } from './job-opening.service';
import { GetPublicJobOpeningDto } from './dto';

/** No login and no custom headers: called by the portfolio careers page. */
@ApiTags('Public')
@Controller('public/careers')
export class PublicCareersController {
  constructor(private readonly service: JobOpeningService) {}

  @Public()
  @Get('jobs')
  @ApiOperation({ summary: 'List open jobs for the careers page (public)' })
  findAll(@Query() query: GetPublicJobOpeningDto) {
    return this.service.findPublic(query);
  }

  @Public()
  @Get('jobs/:id')
  @ApiOperation({ summary: 'Get one open job for the careers page (public)' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findPublicById(id);
  }
}
