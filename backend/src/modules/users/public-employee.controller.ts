import { Controller, Get, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { EmployeeIdCardService } from './employee-id-card.service';

/** No login: opened by whoever scans the QR code on an employee's digital ID card. */
@ApiTags('Public')
@Controller('public/employees')
export class PublicEmployeeController {
  constructor(private readonly service: EmployeeIdCardService) {}

  @Public()
  @Get(':id')
  @ApiOperation({
    summary: 'Verify an employee from their ID card (public)',
    description:
      'Returns name, photo, code, designation and joining date. For someone who has left, only the name, ' +
      'employee code and isActive = false.',
  })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return await this.service.getPublicIdCard(id);
  }

  @Public()
  @Get(':id/photo')
  @ApiOperation({ summary: 'Photo shown on an active employee ID card (public)' })
  async getPhoto(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { content, contentType } = await this.service.getPhoto(id);
    res.set({
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
    });
    res.send(content);
  }
}
