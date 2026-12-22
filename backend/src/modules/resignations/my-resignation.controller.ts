import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequiredPermission } from '../auth/decorators/required-permission.decorator';
import { RESIGNATION_PERMISSIONS } from './constants/resignation.constants';
import { SubmitResignationDto, WithdrawResignationDto } from './dto';
import { ResignationService } from './resignation.service';

/** The signed-in user's own resignation. */
@ApiTags('Resignations - Mine')
@ApiBearerAuth('JWT-auth')
@Controller('resignations/me')
@RequiredPermission(RESIGNATION_PERMISSIONS.SUBMIT_OWN)
export class MyResignationController {
  constructor(private readonly service: ResignationService) {}

  @Get()
  @ApiOperation({ summary: 'My resignation, the notice period, and what I can do now' })
  panel(@GetUser('id') userId: string) {
    return this.service.panelFor(userId);
  }

  @Post()
  @ApiOperation({ summary: 'Resign' })
  submit(@GetUser('id') userId: string, @Body() dto: SubmitResignationDto) {
    return this.service.submit(userId, dto);
  }

  @Post(':id/withdraw')
  @ApiOperation({ summary: 'Take my resignation back before HR decides' })
  withdraw(
    @GetUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WithdrawResignationDto,
  ) {
    return this.service.withdraw(userId, id, dto);
  }

  @Get(':id/letter')
  @ApiOperation({ summary: 'A link to my acceptance letter PDF' })
  letter(@GetUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.letterForEmployee(userId, id);
  }
}
