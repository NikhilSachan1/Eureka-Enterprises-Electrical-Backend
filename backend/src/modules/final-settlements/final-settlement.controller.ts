import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequiredPermission } from '../auth/decorators/required-permission.decorator';
import {
  FINAL_SETTLEMENT_PERMISSIONS,
  SETTLEMENT_ENTRY_KINDS,
  SettlementDocument,
  SettlementEntryKind,
  SettlementLedger,
} from './constants/final-settlement.constants';
import {
  CancelFinalSettlementDto,
  FinalSettlementNoteDto,
  GetFinalSettlementDto,
  SettleLedgerDto,
  StartFinalSettlementDto,
} from './dto';
import { FinalSettlementService } from './final-settlement.service';

@ApiTags('Full and Final Settlements')
@ApiBearerAuth('JWT-auth')
@Controller('final-settlements')
export class FinalSettlementController {
  constructor(private readonly service: FinalSettlementService) {}

  @Get()
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'All full and final settlements' })
  findAll(@Query() query: GetFinalSettlementDto, @GetUser('id') userId: string) {
    return this.service.findAll(query, userId);
  }

  @Get('candidates')
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Employees who are leaving and have no settlement yet' })
  candidates() {
    return this.service.candidates();
  }

  @Post()
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Start the settlement of an employee who is leaving' })
  start(@Body() dto: StartFinalSettlementDto, @GetUser('id') userId: string) {
    return this.service.start(dto, userId);
  }

  @Get(':id')
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'One settlement with its lines, clearance and history' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.service.findOne(id, userId);
  }

  @Get(':id/details')
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'The open items one by one, and the attendance of the exit month' })
  details(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.details(id);
  }

  @Get(`:id/documents/${SettlementDocument.RELIEVING_LETTER}`)
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.VIEW)
  @ApiOperation({ summary: 'A link to the relieving letter PDF' })
  relievingLetter(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.relievingLetter(id);
  }

  @Post(':id/cancel')
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.MANAGE)
  @ApiOperation({ summary: 'Cancel a draft; the employee still leaves' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelFinalSettlementDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.cancel(id, dto, userId);
  }

  @Post(':id/payslip')
  @RequiredPermission('payroll.generate')
  @ApiOperation({ summary: 'Make the payslip of the exit month, up to the last working day' })
  makePayslip(@Param('id', ParseUUIDPipe) id: string, @GetUser('id') userId: string) {
    return this.service.makePayslip(id, userId);
  }

  @Post(':id/expense-entries/:kind')
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.PAY)
  @ApiOperation({
    summary: 'Add the leave left, the notice or a salary correction to the expense ledger',
  })
  addToExpense(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind', new ParseEnumPipe(SETTLEMENT_ENTRY_KINDS)) kind: SettlementEntryKind,
    @GetUser('id') userId: string,
  ) {
    return this.service.addToExpense(id, kind, userId);
  }

  @Post(':id/ledgers/:ledger/settle')
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.PAY)
  @ApiOperation({ summary: 'Bring the expense or fuel ledger to 0 with one payment' })
  settleLedger(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ledger', new ParseEnumPipe(SettlementLedger)) ledger: SettlementLedger,
    @Body() dto: SettleLedgerDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.settleLedger(id, ledger, dto, userId);
  }

  @Post(':id/close')
  @RequiredPermission(FINAL_SETTLEMENT_PERMISSIONS.CLOSE)
  @ApiOperation({ summary: 'Close it once everything is settled, and archive the employee' })
  close(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FinalSettlementNoteDto,
    @GetUser('id') userId: string,
  ) {
    return this.service.close(id, dto, userId);
  }
}
