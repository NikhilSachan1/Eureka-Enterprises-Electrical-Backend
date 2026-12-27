import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { BankTransferService } from './bank-transfer.service';
import {
  CreateAdvanceRefundDto,
  CreateAdvanceReceiptDto,
  CreateBankTransferDto,
  UpdateBankTransferDto,
  GetBankTransferDto,
} from './dto';
import { GetUser } from 'src/modules/auth/decorators/get-user.decorator';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';

@ApiTags('Bank Transfers')
@ApiBearerAuth('JWT-auth')
@Controller('bank-transfers')
export class BankTransferController {
  constructor(private readonly bankTransferService: BankTransferService) {}

  @Post()
  @RequiredPermission('financials.bank-transfers.create')
  @ApiOperation({
    summary:
      'Create a bank transfer (SALE: links to invoice; PURCHASE: links to book payment, auto-generates payment advice)',
  })
  create(@Body() dto: CreateBankTransferDto, @GetUser('id') userId: string) {
    return this.bankTransferService.create(dto, userId);
  }

  @Post('advance-refund')
  @RequiredPermission('financials.advance-payments.refund')
  @ApiOperation({
    summary:
      'Record an advance refund, linked to the advance: money a vendor sent back (received on the vendor side) or money we gave a contractor back (paid on the contractor side). Final on save; closes that much of the advance balance.',
  })
  createAdvanceRefund(@Body() dto: CreateAdvanceRefundDto, @GetUser('id') userId: string) {
    return this.bankTransferService.createAdvanceRefund(dto, userId);
  }

  @Post('advance-receipt')
  @RequiredPermission('financials.advance-payments.receive')
  @ApiOperation({
    summary:
      'Record money a contractor paid against a contractor advance: a bank transfer received on the contractor side, linked to the advance. Final on save.',
  })
  createAdvanceReceipt(@Body() dto: CreateAdvanceReceiptDto, @GetUser('id') userId: string) {
    return this.bankTransferService.createAdvanceReceipt(dto, userId);
  }

  @Get()
  @RequiredPermission('financials.bank-transfers.view-list')
  @ApiOperation({ summary: 'List bank transfers with filters and pagination' })
  findAll(
    @Query() query: GetBankTransferDto,
    @GetUser('id') userId: string,
    @GetUser('activeRole') activeRole?: string,
  ) {
    return this.bankTransferService.findAll(query, userId, activeRole);
  }

  @Get(':id')
  @RequiredPermission('financials.bank-transfers.view-detail')
  @ApiOperation({ summary: 'Get a single bank transfer by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.bankTransferService.findById(id);
  }

  @Patch(':id')
  @RequiredPermission('financials.bank-transfers.update')
  @ApiOperation({
    summary: 'Update a bank transfer (amount only editable for SALE side without payment advice)',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBankTransferDto,
    @GetUser('id') userId: string,
  ) {
    return this.bankTransferService.update(id, dto, userId);
  }

  @Delete(':id')
  @RequiredPermission('financials.bank-transfers.delete')
  @ApiOperation({ summary: 'Delete a bank transfer (must be unlocked first)' })
  remove(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.bankTransferService.remove(id, userId);
  }

  @Patch(':id/lock')
  @RequiredPermission('financials.bank-transfers.lock')
  @ApiOperation({ summary: 'Lock a bank transfer (admin only)' })
  lock(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.bankTransferService.lock(id, userId);
  }

  @Patch(':id/unlock')
  @RequiredPermission('financials.bank-transfers.lock')
  @ApiOperation({ summary: 'Unlock a bank transfer to allow edit/delete (admin only)' })
  unlock(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.bankTransferService.unlock(id, userId);
  }

  @Post(':id/regenerate-advice')
  @RequiredPermission('financials.payment-advices.regenerate')
  @ApiOperation({
    summary: 'Rebuild the payment advice PDF of a purchase bank transfer from current data',
  })
  regenerateAdvice(@Param('id', ParseUUIDPipe) id: string) {
    return this.bankTransferService.regenerateAdviceNow(id);
  }
}
