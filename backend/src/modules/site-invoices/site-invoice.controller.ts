import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Request,
  Res,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { RequiredPermission } from 'src/modules/auth/decorators/required-permission.decorator';
import { SiteInvoiceService } from './site-invoice.service';
import { DocumentNotifierService } from 'src/modules/notifications/document-notifier.service';
import {
  CreateSiteInvoiceDto,
  UpdateSiteInvoiceDto,
  GetSiteInvoiceDto,
  SettleAdvanceDto,
  GetInvoiceLedgerDto,
  GetTdsLedgerDto,
} from './dto';
import { InvoiceLedgerService } from './invoice-ledger.service';
import { LedgerExportFormat } from './constants/invoice-ledger.constants';
import { LedgerDocumentFile } from './types/invoice-ledger-pdf.types';
import { Response } from 'express';
import { PartyType } from 'src/modules/common/financials/financial.constants';
import {
  ApproveDto,
  RejectDto,
  UnlockRequestDto,
} from 'src/modules/purchase-orders/dto/approval.dto';

@ApiTags('Site Invoices')
@ApiBearerAuth('JWT-auth')
@Controller('site-invoices')
export class SiteInvoiceController {
  constructor(
    private readonly invoiceService: SiteInvoiceService,
    private readonly docs: DocumentNotifierService,
    private readonly ledgerService: InvoiceLedgerService,
  ) {}

  @Post()
  @RequiredPermission('financials.invoices.create')
  @ApiOperation({ summary: 'Create an Invoice (PENDING)' })
  async create(
    @Request()
    { user: { id: createdBy, activeRole } }: { user: { id: string; activeRole?: string } },
    @Body() dto: CreateSiteInvoiceDto,
  ) {
    const result = await this.invoiceService.create(dto, createdBy, activeRole);
    this.docs.notify('INVOICE', 'ADDED', result?.id, createdBy);
    return result;
  }

  @Get('dropdown')
  @RequiredPermission('financials.invoices.view-list')
  @ApiOperation({
    summary: 'Invoice dropdown for Book Payment or Bank Transfer creation',
    description:
      'forDocument=book-payment                    → PURCHASE invoices eligible for a new Book Payment.\n' +
      'forDocument=bank-transfer + partyType=PURCHASE → PURCHASE invoices booked but not yet paid.\n' +
      'forDocument=bank-transfer + partyType=SALE     → SALE invoices eligible for a new Bank Transfer.\n' +
      'Ineligible items are included with eligible=false and a human-readable reason.',
  })
  async getDropdown(
    @Query('siteId') siteId: string,
    @Query('forDocument') forDocument: 'book-payment' | 'bank-transfer',
    @Query('partyType') partyType?: 'PURCHASE' | 'SALE',
  ) {
    return await this.invoiceService.getDropdown(siteId, forDocument, partyType);
  }

  @Get('ledger/contractor')
  @RequiredPermission('ledger.contractor.view')
  @ApiOperation({
    summary: 'Contractor ledger — SALE invoices',
    description:
      'Invoice-wise ledger with CGST/SGST/IGST split, TDS, paid amount with transfer dates, ' +
      'outstanding, FY and quarter. `totals` covers every row matching the filters. ' +
      'Rejected invoices are always excluded. `insights` adds billed vs outstanding by month and the top 5 parties by outstanding.',
  })
  async getContractorLedger(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
  ) {
    return await this.ledgerService.getLedger(query, PartyType.SALE, userId, activeRole);
  }

  @Get('ledger/contractor/statement')
  @RequiredPermission('ledger.contractor.view')
  @ApiOperation({
    summary: 'Contractor account statement',
    description:
      'Marg / Tally style party ledger: every bill (gross), its TDS, receipt and GST receipt in ' +
      'date order with a running balance, plus opening, totals and closing. Same scope as the ' +
      'ledger balance (party, company, project, period); payment status and search do not apply.',
  })
  async getContractorStatement(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
  ) {
    return await this.ledgerService.getStatement(query, PartyType.SALE, userId, activeRole);
  }

  @Get('ledger/contractor/tds')
  @RequiredPermission('ledger.tds.contractor.view')
  @ApiOperation({
    summary: 'Contractor TDS ledger',
    description:
      'Every TDS deducted on SALE invoices, one row per TDS register entry, with its 26AS ' +
      'verification; totals by status. Party, company, project, ' +
      'period (invoice date), search (invoice number) and TDS status filters; no ' +
      'opening or closing.',
  })
  async getContractorTdsLedger(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetTdsLedgerDto,
  ) {
    return await this.ledgerService.getTdsLedger(query, PartyType.SALE, userId, activeRole);
  }

  @Get('ledger/vendor/tds')
  @RequiredPermission('ledger.tds.vendor.view')
  @ApiOperation({
    summary: 'Vendor TDS ledger',
    description:
      'Same as the contractor TDS ledger, for PURCHASE invoices: TDS deducted, its challan deposit ' +
      '(date, UTR) and 26Q verification.',
  })
  async getVendorTdsLedger(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetTdsLedgerDto,
  ) {
    return await this.ledgerService.getTdsLedger(query, PartyType.PURCHASE, userId, activeRole);
  }

  @Get('ledger/vendor/statement')
  @RequiredPermission('ledger.vendor.view')
  @ApiOperation({
    summary: 'Vendor account statement',
    description: 'Same as the contractor account statement, for the vendor (PURCHASE) account.',
  })
  async getVendorStatement(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
  ) {
    return await this.ledgerService.getStatement(query, PartyType.PURCHASE, userId, activeRole);
  }

  @Get('ledger/contractor/statement/pdf')
  @RequiredPermission('ledger.contractor.export')
  @ApiOperation({
    summary: 'Contractor account statement PDF',
    description:
      'Every entry of the contractor account statement for the same filters (no paging), oldest ' +
      'first with the running Dr / Cr balance, opening, totals, closing and the authorised ' +
      'signatory block. Sent as the response body.',
  })
  async getContractorStatementPdf(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
    @Res() res: Response,
  ) {
    this.sendLedgerFile(
      res,
      await this.ledgerService.exportStatement(
        query,
        PartyType.SALE,
        LedgerExportFormat.PDF,
        userId,
        activeRole,
      ),
    );
  }

  @Get('ledger/contractor/statement/interactive')
  @RequiredPermission('ledger.contractor.export')
  @ApiOperation({
    summary: 'Contractor account statement as an interactive file',
    description:
      'Same entries as the account statement PDF, as one HTML file that opens in any browser. ' +
      'It filters them by financial year, quarter, date, voucher type and a search; the period ' +
      'filters move the opening and closing. It never shows entries that were not exported.',
  })
  async getContractorStatementInteractive(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
    @Res() res: Response,
  ) {
    this.sendLedgerFile(
      res,
      await this.ledgerService.exportStatement(
        query,
        PartyType.SALE,
        LedgerExportFormat.INTERACTIVE,
        userId,
        activeRole,
      ),
    );
  }

  @Get('ledger/vendor/statement/pdf')
  @RequiredPermission('ledger.vendor.export')
  @ApiOperation({
    summary: 'Vendor account statement PDF',
    description: 'Same as the contractor account statement PDF, for the vendor (PURCHASE) account.',
  })
  async getVendorStatementPdf(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
    @Res() res: Response,
  ) {
    this.sendLedgerFile(
      res,
      await this.ledgerService.exportStatement(
        query,
        PartyType.PURCHASE,
        LedgerExportFormat.PDF,
        userId,
        activeRole,
      ),
    );
  }

  @Get('ledger/vendor/statement/interactive')
  @RequiredPermission('ledger.vendor.export')
  @ApiOperation({
    summary: 'Vendor account statement as an interactive file',
    description:
      'Same as the contractor account statement interactive file, for the vendor account.',
  })
  async getVendorStatementInteractive(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
    @Res() res: Response,
  ) {
    this.sendLedgerFile(
      res,
      await this.ledgerService.exportStatement(
        query,
        PartyType.PURCHASE,
        LedgerExportFormat.INTERACTIVE,
        userId,
        activeRole,
      ),
    );
  }

  @Get('ledger/contractor/pdf')
  @RequiredPermission('ledger.contractor.export')
  @ApiOperation({
    summary: 'Contractor ledger PDF',
    description:
      'Every SALE invoice matching the same filters as the contractor ledger (no paging), as a ' +
      'landscape PDF with totals and the authorised signatory block. Sent as the response body.',
  })
  async getContractorLedgerPdf(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
    @Res() res: Response,
  ) {
    this.sendLedgerFile(
      res,
      await this.ledgerService.exportLedger(
        query,
        PartyType.SALE,
        LedgerExportFormat.PDF,
        userId,
        activeRole,
      ),
    );
  }

  @Get('ledger/contractor/interactive')
  @RequiredPermission('ledger.contractor.export')
  @ApiOperation({
    summary: 'Contractor ledger as an interactive file',
    description:
      'Same invoices as the contractor ledger PDF, as one HTML file that opens in any browser. ' +
      'It filters those invoices by financial year, quarter, status, PO, invoice number and ' +
      'invoice date and works ' +
      'every figure out again; it never shows invoices that were not exported. Sent as a download.',
  })
  async getContractorLedgerInteractive(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
    @Res() res: Response,
  ) {
    this.sendLedgerFile(
      res,
      await this.ledgerService.exportLedger(
        query,
        PartyType.SALE,
        LedgerExportFormat.INTERACTIVE,
        userId,
        activeRole,
      ),
    );
  }

  @Get('ledger/vendor/pdf')
  @RequiredPermission('ledger.vendor.export')
  @ApiOperation({
    summary: 'Vendor ledger PDF',
    description: 'Same as the contractor ledger PDF, for vendor (PURCHASE) invoices.',
  })
  async getVendorLedgerPdf(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
    @Res() res: Response,
  ) {
    this.sendLedgerFile(
      res,
      await this.ledgerService.exportLedger(
        query,
        PartyType.PURCHASE,
        LedgerExportFormat.PDF,
        userId,
        activeRole,
      ),
    );
  }

  @Get('ledger/vendor/interactive')
  @RequiredPermission('ledger.vendor.export')
  @ApiOperation({
    summary: 'Vendor ledger as an interactive file',
    description: 'Same as the contractor interactive file, for vendor (PURCHASE) invoices.',
  })
  async getVendorLedgerInteractive(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
    @Res() res: Response,
  ) {
    this.sendLedgerFile(
      res,
      await this.ledgerService.exportLedger(
        query,
        PartyType.PURCHASE,
        LedgerExportFormat.INTERACTIVE,
        userId,
        activeRole,
      ),
    );
  }

  /** Sends a built ledger export straight to the browser as a download (nothing is stored). */
  private sendLedgerFile(res: Response, file: LedgerDocumentFile) {
    res.set({
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Content-Length': file.buffer.length,
    });
    res.send(file.buffer);
  }

  @Get('ledger/vendor')
  @RequiredPermission('ledger.vendor.view')
  @ApiOperation({
    summary: 'Vendor ledger — PURCHASE invoices',
    description: 'Same as the contractor ledger, for vendor (PURCHASE) invoices.',
  })
  async getVendorLedger(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetInvoiceLedgerDto,
  ) {
    return await this.ledgerService.getLedger(query, PartyType.PURCHASE, userId, activeRole);
  }

  @Get()
  @RequiredPermission('financials.invoices.view-list')
  async findAll(
    @Request() { user: { id: userId, activeRole } }: { user: { id: string; activeRole?: string } },
    @Query() query: GetSiteInvoiceDto,
  ) {
    return await this.invoiceService.findAll(query, userId, activeRole);
  }

  @Get(':id')
  @RequiredPermission('financials.invoices.view-detail')
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return await this.invoiceService.findById(id);
  }

  @Patch(':id')
  @RequiredPermission('financials.invoices.update')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: updatedBy } }: { user: { id: string } },
    @Body() dto: UpdateSiteInvoiceDto,
  ) {
    const result = await this.invoiceService.update(id, dto, updatedBy);
    this.docs.notify('INVOICE', 'EDITED', id, updatedBy);
    return result;
  }

  @Delete(':id')
  @RequiredPermission('financials.invoices.delete')
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: deletedBy } }: { user: { id: string } },
  ) {
    const before = await this.docs.snapshot('INVOICE', id);
    const result = await this.invoiceService.remove(id, deletedBy);
    this.docs.notify('INVOICE', 'DELETED', before, deletedBy);
    return result;
  }

  @Post(':id/approve')
  @RequiredPermission('financials.invoices.approve')
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: approvedBy } }: { user: { id: string } },
    @Body() dto: ApproveDto,
  ) {
    const result = await this.invoiceService.approve(id, dto, approvedBy);
    this.docs.notify('INVOICE', 'APPROVED', id, approvedBy);
    return result;
  }

  @Post(':id/reject')
  @RequiredPermission('financials.invoices.revert')
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: rejectedBy } }: { user: { id: string } },
    @Body() dto: RejectDto,
  ) {
    const result = await this.invoiceService.reject(id, dto, rejectedBy);
    this.docs.notify('INVOICE', 'REJECTED', id, rejectedBy, dto.reason);
    return result;
  }

  @Post(':id/advance-settlements')
  @RequiredPermission('financials.advance-payments.settle')
  @ApiOperation({
    summary: 'Settle a chosen advance against this invoice',
    description:
      'Manual and explicit — nothing settles on its own. Both documents must be APPROVED and share ' +
      'the same PO. The amount may be partial; it must not exceed the advance balance or the ' +
      "invoice's remaining due (net payable − already settled − already booked).",
  })
  async settleAdvance(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: actor } }: { user: { id: string } },
    @Body() dto: SettleAdvanceDto,
  ) {
    return await this.invoiceService.settleAdvance(id, dto, actor);
  }

  @Delete(':id/advance-settlements/:settlementId')
  @RequiredPermission('financials.advance-payments.settle')
  @ApiOperation({
    summary: 'Reverse one advance settlement on this invoice',
    description:
      "Restores that advance's balance and reduces the invoice's settled amount. Allowed while the " +
      'invoice is approved and locked — this is what a user does before requesting an unlock.',
  })
  async unsettleAdvance(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('settlementId', ParseUUIDPipe) settlementId: string,
    @Request() { user: { id: actor } }: { user: { id: string } },
  ) {
    return await this.invoiceService.unsettleAdvance(id, settlementId, actor);
  }

  @Delete(':id/advance-settlements')
  @RequiredPermission('financials.advance-payments.settle')
  @ApiOperation({ summary: 'Reverse every advance settlement on this invoice' })
  async unsettleAllAdvances(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: actor } }: { user: { id: string } },
  ) {
    return await this.invoiceService.unsettleAdvance(id, null, actor);
  }

  @Post(':id/unlock-request')
  @RequiredPermission('financials.invoices.unlock')
  async requestUnlock(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: requestedBy } }: { user: { id: string } },
    @Body() dto: UnlockRequestDto,
  ) {
    const result = await this.invoiceService.requestUnlock(id, dto, requestedBy);
    this.docs.notify('INVOICE', 'UNLOCK_REQUESTED', id, requestedBy, dto.reason);
    return result;
  }

  @Post(':id/unlock-grant')
  @RequiredPermission('financials.invoices.unlock-grant')
  async grantUnlock(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: grantedBy } }: { user: { id: string } },
  ) {
    const before = await this.docs.snapshot('INVOICE', id);
    const result = await this.invoiceService.grantUnlock(id, grantedBy);
    this.docs.notify('INVOICE', 'UNLOCK_GRANTED', before, grantedBy);
    return result;
  }

  @Post(':id/unlock-reject')
  @RequiredPermission('financials.invoices.unlock-request-reject')
  @ApiOperation({ summary: 'Reject unlock request — admin (invoice stays locked)' })
  async rejectUnlock(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() { user: { id: rejectedBy } }: { user: { id: string } },
  ) {
    const before = await this.docs.snapshot('INVOICE', id);
    const result = await this.invoiceService.rejectUnlock(id, rejectedBy);
    this.docs.notify('INVOICE', 'UNLOCK_REJECTED', before, rejectedBy);
    return result;
  }
}
