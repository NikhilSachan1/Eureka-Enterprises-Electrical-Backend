import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { PayrollService } from './payroll.service';
import {
  GenerateBulkPayrollDto,
  GetPayrollDto,
  GetPayrollRulesDto,
  GetPayrollMonthSummaryDto,
  GetPayrollBankReportDto,
  BulkCancelPayrollDto,
  BulkUpdatePayrollStatusDto,
  EditPayrollPaymentDto,
  PatchPayrollDto,
  BulkEditPayrollDto,
  SavePayrollRulesVersionDto,
  GetPayrollRulesVersionsDto,
} from './dto';
import { PayrollRulesService } from './payroll-rules.service';
import { SalaryBankReportService } from './bank-report/salary-bank-report.service';
import { PAYROLL_RESPONSES, PAYROLL_STATUS_PERMISSIONS } from './constants/payroll.constants';
import { ManagedUsersService } from '../user-delegations/managed-users.service';
import { PayrollUserInterceptor } from './interceptors/payroll-user.interceptor';
import {
  RequiredAnyPermission,
  RequiredPermission,
} from 'src/modules/auth/decorators/required-permission.decorator';

@ApiTags('Payroll')
@ApiBearerAuth('JWT-auth')
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly payrollService: PayrollService,
    private readonly payrollRulesService: PayrollRulesService,
    private readonly managedUsersService: ManagedUsersService,
    private readonly salaryBankReportService: SalaryBankReportService,
  ) {}

  @Post('generate-bulk')
  @RequiredPermission('payroll.generate')
  @ApiOperation({
    summary: 'Generate payroll for a month',
    description:
      'Creates DRAFT payroll for the given employees (or all eligible) for a month that is over, using the payroll rules version in force on the 1st of that month. Each employee needs final attendance for every employed day and no pending leave; those who do not are reported with the reason. Existing payroll is never recalculated: cancel it and generate again.',
  })
  async generateBulkPayroll(@Body() dto: GenerateBulkPayrollDto, @Request() req: any) {
    return await this.payrollService.generateBulkPayroll(dto, req?.user?.id);
  }

  @Post('bulk-cancel')
  @RequiredPermission('payroll.cancel')
  @ApiOperation({
    summary: 'Bulk cancel payroll',
    description: 'Cancels payroll records (not paid ones). Cancelling unlocks the month.',
  })
  @ApiBody({ type: BulkCancelPayrollDto })
  async bulkCancel(@Body() dto: BulkCancelPayrollDto, @Request() req: any) {
    const result = await this.payrollService.bulkCancel(dto.payrollIds, req?.user?.id, dto.reason);
    return {
      message: PAYROLL_RESPONSES.BULK_CANCELLED.replace(
        '{success}',
        String(result.success),
      ).replace('{failed}', String(result.failed)),
      ...result,
    };
  }

  @Post('bulk-edit')
  @RequiredPermission('payroll.edit')
  @ApiOperation({
    summary: 'Edit many DRAFT payslips at once',
    description:
      'Same as PATCH /payroll/:id for each item (only DRAFT, totals recalculated, each change ' +
      'logged with the shared reason). One failing payslip does not stop the others.',
  })
  @ApiBody({ type: BulkEditPayrollDto })
  async bulkEdit(@Body() dto: BulkEditPayrollDto, @Request() req: any) {
    const result = await this.payrollService.bulkEdit(dto, req?.user?.id);
    return {
      message: PAYROLL_RESPONSES.BULK_EDITED.replace('{success}', String(result.success)).replace(
        '{failed}',
        String(result.failed),
      ),
      ...result,
    };
  }

  @Post('bulk-status-update')
  @RequiredAnyPermission('payroll.approve', 'payroll.paid')
  @ApiOperation({
    summary: 'Bulk update payroll status',
    description: 'Moves payroll along DRAFT → APPROVED → PAID.',
  })
  @ApiBody({ type: BulkUpdatePayrollStatusDto })
  async bulkUpdateStatus(@Body() dto: BulkUpdatePayrollStatusDto, @Request() req: any) {
    const permission = PAYROLL_STATUS_PERMISSIONS[dto.targetStatus];
    if (!permission) {
      throw new BadRequestException(`Unsupported target status: ${dto.targetStatus}`);
    }
    await this.managedUsersService.assertPermission(req.user.id, req.user.activeRole, permission);
    const result = await this.payrollService.bulkUpdateStatus(
      dto.payrollIds,
      dto.targetStatus,
      req?.user?.id,
      { paidFromAccountId: dto.paidFromAccountId, paidOn: dto.paidOn },
    );
    return {
      message: PAYROLL_RESPONSES.BULK_STATUS_UPDATED.replace(
        '{success}',
        String(result.success),
      ).replace('{failed}', String(result.failed)),
      ...result,
    };
  }

  @Post('payment-details')
  @RequiredPermission('payroll.paid')
  @ApiOperation({
    summary: 'Correct payment details of paid payslips',
    description:
      'Changes the bank account and paid-on date of payslips that are already paid. Amounts and status stay as they are; the change is logged with a reason.',
  })
  @ApiBody({ type: EditPayrollPaymentDto })
  async editPaymentDetails(@Body() dto: EditPayrollPaymentDto, @Request() req: any) {
    const result = await this.payrollService.editPaymentDetails(
      dto.payrollIds,
      { paidFromAccountId: dto.paidFromAccountId, paidOn: dto.paidOn },
      dto.reason,
      req?.user?.id,
    );
    return {
      message: PAYROLL_RESPONSES.PAYMENT_EDITED.replace(
        '{success}',
        String(result.success),
      ).replace('{failed}', String(result.failed)),
      ...result,
    };
  }

  @Get()
  @ApiOperation({
    summary: 'Get all payroll records',
    description: 'Paginated payroll list. Employees and drivers see only their own.',
  })
  @UseInterceptors(PayrollUserInterceptor)
  async findAll(@Query() query: GetPayrollDto) {
    return await this.payrollService.findAll(query);
  }

  @Get('month-summary')
  @RequiredAnyPermission('payroll.generate', 'payroll.edit', 'payroll.approve', 'payroll.paid')
  @ApiOperation({
    summary: 'Where the payroll of a month stands',
    description:
      'Eligible employees, who has no payroll yet, payslips per status (with hand-edited drafts) and the net payable, for the generate → review → approve → pay flow of the payslip screen.',
  })
  async getMonthSummary(@Query() query: GetPayrollMonthSummaryDto) {
    return await this.payrollService.getMonthSummary(query.month, query.year);
  }

  @Get('bank-report')
  @RequiredPermission('payroll.download-monthly-report')
  @ApiOperation({
    summary: 'Salary bank report of a month (PDF)',
    description:
      'Salary transfer letter for the bank: the company debit account (default active company bank account), every approved or paid payslip of the month with the employee bank account and IFSC, the total and the total in words. Drafts are left out and counted in a note.',
  })
  @ApiProduces('application/pdf')
  async downloadBankReport(@Query() query: GetPayrollBankReportDto, @Res() res: Response) {
    const { pdfBuffer, filename } = await this.salaryBankReportService.generate(
      query.month,
      query.year,
      query.accountId,
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': pdfBuffer.length,
    });
    res.end(pdfBuffer);
  }

  @Get('rules')
  @ApiOperation({
    summary: 'Payroll rules in force',
    description:
      'PF / ESIC rules version in force on a date (default today). The salary screens use it to preview deductions.',
  })
  async getRules(@Query() query: GetPayrollRulesDto) {
    return await this.payrollService.getRules(query.date);
  }

  @Get('rules/versions')
  @ApiOperation({
    summary: 'Payroll rules versions (paginated)',
    description:
      'Versions newest first with period, status (current / upcoming / past) and payroll usage. Rule values are fetched per version.',
  })
  async getRulesVersions(@Query() query: GetPayrollRulesVersionsDto) {
    return await this.payrollRulesService.listVersions(
      query.page ?? 1,
      query.limit ?? 10,
      query.fromDate ?? null,
      query.toDate ?? null,
    );
  }

  @Get('rules/versions/:id')
  @ApiOperation({
    summary: 'One payroll rules version',
    description: 'Its rules, period, status and usage, plus the rules of the version before it.',
  })
  async getRulesVersion(@Param('id') id: string) {
    return await this.payrollRulesService.getVersion(id);
  }

  @Post('rules/versions')
  @RequiredPermission('payroll-rules.manage')
  @ApiOperation({
    summary: 'Add a payroll rules version',
    description:
      'Starts on its effective date (today or later) and runs until the next version starts.',
  })
  async createRulesVersion(@Body() dto: SavePayrollRulesVersionDto, @Request() req: any) {
    return await this.payrollRulesService.createVersion(dto, req?.user?.id, req.timezone);
  }

  @Patch('rules/versions/:id')
  @RequiredPermission('payroll-rules.manage')
  @ApiOperation({
    summary: 'Edit an upcoming payroll rules version',
    description: 'Only a version that has not started and no payroll has used.',
  })
  async updateRulesVersion(
    @Param('id') id: string,
    @Body() dto: SavePayrollRulesVersionDto,
    @Request() req: any,
  ) {
    return await this.payrollRulesService.updateVersion(id, dto, req?.user?.id, req.timezone);
  }

  @Delete('rules/versions/:id')
  @RequiredPermission('payroll-rules.manage')
  @ApiOperation({
    summary: 'Remove an upcoming payroll rules version',
    description: 'Only a version that has not started and no payroll has used.',
  })
  async deleteRulesVersion(@Param('id') id: string, @Request() req: any) {
    return await this.payrollRulesService.deleteVersion(id, req?.user?.id);
  }

  @Get(':id/timeline')
  @ApiOperation({
    summary: 'Activity timeline of a payroll (generated, edited, approved, paid, cancelled)',
  })
  async timeline(@Param('id') id: string, @Request() req: any) {
    return await this.payrollService.getTimeline(id, req?.user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get payroll by ID' })
  async findOne(@Param('id') id: string, @Request() req: any) {
    return await this.payrollService.findOneFor(id, req?.user);
  }

  @Patch(':id')
  @RequiredPermission('payroll.edit')
  @ApiOperation({
    summary: 'Edit a DRAFT payslip',
    description:
      'Manually override individual salary components on a DRAFT payslip. ' +
      'Only DRAFT records can be edited. Totals are recalculated automatically. ' +
      'Every changed field is logged in manualOverrides with the original value.',
  })
  async patch(@Param('id') id: string, @Body() dto: PatchPayrollDto, @Request() req: any) {
    return await this.payrollService.patchPayroll(id, dto, req?.user?.id);
  }

  @Get(':id/payslip')
  @ApiOperation({ summary: 'Download payslip PDF' })
  @ApiProduces('application/pdf')
  async downloadPayslip(@Param('id') id: string, @Request() req: any, @Res() res: Response) {
    await this.payrollService.findOneFor(id, req?.user);
    const { pdfBuffer, filename } = await this.payrollService.generatePayslipPdf(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': pdfBuffer.length,
    });
    res.end(pdfBuffer);
  }
}
