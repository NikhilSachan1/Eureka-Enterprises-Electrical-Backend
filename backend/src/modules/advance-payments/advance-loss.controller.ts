import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { AdvanceLossService } from './advance-loss.service';
import { CreateAdvanceLossDto, GetAdvanceLossDto } from './dto';
import { RejectDto } from 'src/modules/purchase-orders/dto/approval.dto';

/**
 * Vendor advance money booked as loss. Own permissions under Advance Payment: loss-create,
 * loss-approve, loss-reject (reject / reverse) and loss-delete; listing uses view-list.
 */
@ApiTags('Advance Losses')
@ApiBearerAuth('JWT-auth')
@Controller('advance-losses')
export class AdvanceLossController {
  constructor(private readonly lossService: AdvanceLossService) {}

  @Post()
  @RequiredPermission('financials.advance-payments.loss-create')
  @ApiOperation({
    summary: 'Book part of an advance balance as loss',
    description:
      'The money will not come back (reason required). At most the paid-but-unadjusted ' +
      'balance, less refunds / losses already recorded. Waits for approval.',
  })
  async create(
    @Request()
    { user: { id: createdBy, activeRole } }: { user: { id: string; activeRole?: string } },
    @Body() dto: CreateAdvanceLossDto,
  ) {
    return await this.lossService.create(dto, createdBy, activeRole);
  }

  @Get()
  @RequiredPermission('financials.advance-payments.view-list')
  @ApiOperation({ summary: 'List advance loss entries' })
  async findAll(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetAdvanceLossDto,
  ) {
    return await this.lossService.findAll(query, userId, activeRole);
  }

  @Get(':id')
  @RequiredPermission('financials.advance-payments.view-list')
  @ApiOperation({ summary: 'Get an advance loss entry by id' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return await this.lossService.findOne(id);
  }

  @Delete(':id')
  @RequiredPermission('financials.advance-payments.loss-delete')
  @ApiOperation({ summary: 'Delete a pending or rejected loss entry' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: deletedBy } }: { user: { id: string } },
  ) {
    return await this.lossService.remove(id, deletedBy);
  }

  @Post(':id/approve')
  @RequiredPermission('financials.advance-payments.loss-approve')
  @ApiOperation({
    summary: 'Approve a loss entry',
    description: 'Closes the advance balance by this amount. The balance is checked again here.',
  })
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: approvedBy } }: { user: { id: string } },
  ) {
    return await this.lossService.approve(id, approvedBy);
  }

  @Post(':id/reject')
  @RequiredPermission('financials.advance-payments.loss-reject')
  @ApiOperation({
    summary: 'Reject a loss entry (reason required)',
    description: 'On an approved loss this reverses it: the amount is open on the advance again.',
  })
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: rejectedBy } }: { user: { id: string } },
    @Body() dto: RejectDto,
  ) {
    return await this.lossService.reject(id, dto, rejectedBy);
  }
}
