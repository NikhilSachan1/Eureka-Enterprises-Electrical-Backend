import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import {
  DataSource,
  EntityManager,
  IsNull,
  ILike,
  In,
  Between,
  MoreThanOrEqual,
  LessThanOrEqual,
  Not,
  And,
  Equal,
  FindOperator,
} from 'typeorm';
import { BankTransferRepository } from './bank-transfer.repository';
import { BankTransferEntity } from './entities/bank-transfer.entity';
import {
  CreateAdvanceRefundDto,
  CreateAdvanceReceiptDto,
  CreateBankTransferDto,
  UpdateBankTransferDto,
  GetBankTransferDto,
} from './dto';
import {
  BANK_TRANSFER_ERRORS,
  BANK_TRANSFER_RESPONSES,
  BankTransferPaymentType,
} from './constants/bank-transfer.constants';
import {
  BookPaymentSourceType,
  PaymentTypeFilter,
} from 'src/modules/book-payments/constants/book-payment.constants';
import type { PaymentAdvicePdfData } from 'src/modules/payment-advices/payment-advice-pdf.service';
import { formatUser } from 'src/modules/common/financials/user-format.helper';
import { resolveReadableSiteFilter } from 'src/modules/common/financials/site-access.helper';
import { formatInr, roundInr } from 'src/modules/common/financials/amount-format.helper';
import { SiteInvoiceEntity } from 'src/modules/site-invoices/entities/site-invoice.entity';
import { AdvancePaymentEntity } from 'src/modules/advance-payments/entities/advance-payment.entity';
import { BookPaymentEntity } from 'src/modules/book-payments/entities/book-payment.entity';
import { BookPaymentService } from 'src/modules/book-payments/book-payment.service';
import { PurchaseOrderService } from 'src/modules/purchase-orders/purchase-order.service';
import { PurchaseOrderEntity } from 'src/modules/purchase-orders/entities/purchase-order.entity';
import {
  PartyType,
  FinancialApprovalStatus,
  getFinancialYear,
} from 'src/modules/common/financials/financial.constants';
import { DefaultPaginationValues } from 'src/utils/utility/constants/utility.constants';
import { PaymentAdviceService } from 'src/modules/payment-advices/payment-advice.service';
import { VendorEntity } from 'src/modules/vendors/entities/vendor.entity';
import { SiteEntity } from 'src/modules/sites/entities/site.entity';
import { CompanyBankAccountService } from 'src/modules/company-bank-accounts/company-bank-account.service';
import {
  ADVANCE_MONEY_MOVED_SQL,
  BankTransferDirection,
  advanceClosableBreakdown,
  applyAdvanceClosure,
  assertAdvanceApproved,
  assertAdvanceClosable,
  lockAdvanceForClosure,
} from 'src/modules/common/financials/advance-closure.helper';
import { buildListOrder } from 'src/modules/common/financials/list-order.helper';
import { parseSearchAmount } from 'src/modules/common/financials/list-search.helper';

type WhereObject = Record<string, any>;

/** A plain nested-relation object, as opposed to a leaf value or a TypeORM operator. */
const isPlainWhereObject = (value: unknown): value is WhereObject =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof FindOperator) &&
  !(value instanceof Date);

/**
 * The same condition on the invoice, expressed for both routes a transfer can take to reach it:
 * SALE holds `invoiceId` directly, PURCHASE reaches it through `bookPayment`.
 */
const onInvoice = (condition: WhereObject): WhereObject[] => [
  { invoice: condition },
  { bookPayment: { invoice: condition } },
];

/**
 * Payment-advice fields for a GST release: the advice carries only the held GST of the invoice —
 * no TDS, no holds — and says so. Spread over the regular advice data.
 */
const gstReleaseAdviceOverrides = (
  invoice: SiteInvoiceEntity | null,
  gstAmount: number,
): Partial<PaymentAdvicePdfData> => ({
  paymentType: 'GST_RELEASE',
  taxableAmount: Number(invoice?.taxableAmount ?? 0),
  gstAmount,
  gstPercentage:
    invoice?.gstPercentage !== undefined && invoice?.gstPercentage !== null
      ? Number(invoice.gstPercentage)
      : null,
  tdsDeductionAmount: 0,
  gstHoldAmount: 0,
  paymentHoldAmount: 0,
  paymentHoldReason: null,
});

@Injectable()
export class BankTransferService {
  constructor(
    private readonly bankTransferRepository: BankTransferRepository,
    private readonly bookPaymentService: BookPaymentService,
    private readonly purchaseOrderService: PurchaseOrderService,
    private readonly paymentAdviceService: PaymentAdviceService,
    private readonly companyBankAccountService: CompanyBankAccountService,
    private readonly dataSource: DataSource,
  ) {}

  /** Validates the paying company bank account, if one was supplied (throws if invalid). */
  private async validatePaidFromAccount(paidFromAccountId?: string): Promise<string | null> {
    if (!paidFromAccountId) return null;
    const account = await this.companyBankAccountService.findActiveOrFail(paidFromAccountId);
    return account.id;
  }

  /**
   * Create a bank transfer. For PURCHASE side, auto-generates a payment advice.
   */
  async create(dto: CreateBankTransferDto, createdBy: string) {
    // Validate party type constraints
    if (dto.partyType === PartyType.SALE) {
      if (!dto.invoiceId || dto.bookPaymentId) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.INVALID_PARTY_SALE);
      }
      return this.createSaleTransfer(dto, createdBy);
    } else {
      if (!dto.bookPaymentId || dto.invoiceId) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.INVALID_PARTY_PURCHASE);
      }
      return this.createPurchaseTransfer(dto, createdBy);
    }
  }

  /**
   * States the invoice figures, so the user can see the most they can transfer. On a contractor
   * invoice an advance settled against it has already brought that part in, so it is shown too.
   */
  private invoiceCeilingMessage(
    netPayable: number,
    paid: number,
    requested: number,
    advanceSettled = 0,
  ): string {
    const template =
      advanceSettled > 0
        ? BANK_TRANSFER_ERRORS.INVOICE_CEILING_EXCEEDED_SALE
        : BANK_TRANSFER_ERRORS.INVOICE_CEILING_EXCEEDED;
    return template
      .replace('{netPayable}', formatInr(netPayable))
      .replace('{paid}', formatInr(paid))
      .replace('{advance}', formatInr(advanceSettled))
      .replace('{remaining}', formatInr(Math.max(0, roundInr(netPayable - paid - advanceSettled))))
      .replace('{requested}', formatInr(requested));
  }

  /**
   * Refuses a contractor invoice receipt while money received as advance on the invoice's PO is
   * not settled yet. Receiving the invoice in full on top of an unsettled advance would count the
   * same work twice; the advance is settled against the invoice first (mirror of
   * BookPaymentService.assertNoUnsettledAdvance on the vendor side). Only money actually received
   * counts — an approved advance the contractor has not paid yet blocks nothing.
   */
  private async assertNoUnsettledContractorAdvance(poId: string, em: EntityManager) {
    if (!poId) return;
    const rows: { advanceNumber: string; balance: string }[] = await em.query(
      `SELECT x."advanceNumber", x.balance FROM (
          SELECT ap."advanceNumber", ap."advanceDate", ap."createdAt",
                 LEAST(ap.amount, COALESCE((
                   SELECT SUM(m."transferAmount") FROM (${ADVANCE_MONEY_MOVED_SQL}) m
                    WHERE m."advancePaymentId" = ap.id), 0)) - ap."settledAmount" AS balance
            FROM advance_payments ap
           WHERE ap."poId" = $1 AND ap."partyType" = 'SALE'
             AND ap."deletedAt" IS NULL AND ap."approvalStatus" = 'APPROVED'
        ) x
       WHERE x.balance > 0.005
       ORDER BY x."advanceDate" ASC, x."createdAt" ASC`,
      [poId],
    );
    if (rows.length === 0) return;
    const balance = rows.reduce((sum, r) => sum + Number(r.balance), 0);
    throw new BadRequestException(
      BANK_TRANSFER_ERRORS.PO_HAS_UNSETTLED_ADVANCE.replace(
        '{balance}',
        formatInr(balance),
      ).replace('{advances}', rows.map((r) => r.advanceNumber).join(', ')),
    );
  }

  /**
   * SALE side: transfer linked to invoice, ceiling check
   * Σ(transferAmount) + advance settled ≤ invoice net receivable.
   * GST is excluded — tracked in the GST register and settled separately.
   * TDS is captured at invoice level (invoice.tdsAmount) — not tracked per transfer.
   */
  private async createSaleTransfer(dto: CreateBankTransferDto, createdBy: string) {
    return await this.dataSource.transaction(async (em) => {
      // Lock invoice
      const invoice = await em
        .getRepository(SiteInvoiceEntity)
        .createQueryBuilder('inv')
        .setLock('pessimistic_write')
        .where('inv.id = :id', { id: dto.invoiceId })
        .andWhere('inv."deletedAt" IS NULL')
        .getOne();

      if (!invoice) throw new NotFoundException(BANK_TRANSFER_ERRORS.INVOICE_NOT_FOUND);
      if (invoice.partyType !== PartyType.SALE) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.INVOICE_NOT_SALE_SIDE);
      }
      if (invoice.approvalStatus !== FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.INVOICE_NOT_APPROVED);
      }

      // Ceiling: isGstHold=true → taxable−tds; isGstHold=false → taxable+gst−tds
      const invoiceNetPayable = invoice.isGstHold
        ? Number(invoice.taxableAmount) - Number(invoice.tdsAmount ?? 0)
        : Number(invoice.taxableAmount) +
          Number(invoice.gstAmount ?? 0) -
          Number(invoice.tdsAmount ?? 0);
      await this.assertNoUnsettledContractorAdvance(invoice.poId, em);
      // A contractor advance settled against the invoice has already brought that part in.
      const advanceSettled = Number(invoice.advanceSettledAmount ?? 0);
      const existingPaid = await this.bankTransferRepository.sumByInvoice(dto.invoiceId, em);
      if (
        roundInr(existingPaid + advanceSettled + Number(dto.transferAmount)) >
        roundInr(invoiceNetPayable)
      ) {
        throw new BadRequestException(
          this.invoiceCeilingMessage(
            invoiceNetPayable,
            existingPaid,
            Number(dto.transferAmount),
            advanceSettled,
          ),
        );
      }

      const financialYear = getFinancialYear(dto.transferDate);
      const paidFromAccountId = await this.validatePaidFromAccount(dto.paidFromAccountId);

      const created = await this.bankTransferRepository.create(
        {
          partyType: PartyType.SALE,
          direction: BankTransferDirection.RECEIVED,
          invoiceId: dto.invoiceId,
          bookPaymentId: null,
          siteId: invoice.siteId,
          contractorId: invoice.contractorId,
          vendorId: null,
          poId: invoice.poId,
          utrNumber: dto.utrNumber,
          transferDate: new Date(dto.transferDate),
          transferAmount: dto.transferAmount,
          financialYear,
          proofFileKey: dto.proofFileKey ?? null,
          proofFileName: dto.proofFileName ?? null,
          remarks: dto.remarks ?? null,
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: createdBy,
          approvalAt: new Date(),
          // Like every transfer: locked on creation, an admin unlocks it to edit / delete.
          isLocked: true,
          createdBy,
          paidFromAccountId,
        },
        em,
      );

      // Update invoice paidTotal + PO paidTotal
      await em
        .getRepository(SiteInvoiceEntity)
        .update({ id: invoice.id }, { paidTotal: () => `"paidTotal" + ${dto.transferAmount}` });
      await this.purchaseOrderService.adjustRollups(
        invoice.poId,
        { paidTotal: dto.transferAmount, lastPaymentAt: new Date() },
        em,
      );

      return {
        message: BANK_TRANSFER_RESPONSES.CREATED,
        id: created.id,
        tdsNote: BANK_TRANSFER_RESPONSES.TDS_AT_INVOICE,
      };
    });
  }

  /**
   * SALE side: the client pays the GST it had withheld on one of our invoices. Runs inside the
   * GST service's transaction, which has already checked the entry (held, not yet received).
   * Recorded as a GST bank transfer — outside the invoice's payment ceiling and paidTotal; the
   * caller links it to the GST register entry, which is what marks the GST received.
   */
  async recordGstReceiptWithin(
    em: EntityManager,
    params: {
      invoiceId: string;
      gstAmount: number;
      utrNumber: string;
      transferDate: string;
      proofFileKey?: string | null;
      proofFileName?: string | null;
      remarks?: string | null;
      createdBy: string;
    },
  ): Promise<BankTransferEntity> {
    const invoice = await em
      .getRepository(SiteInvoiceEntity)
      .findOne({ where: { id: params.invoiceId, deletedAt: IsNull() } });
    if (!invoice) throw new NotFoundException(BANK_TRANSFER_ERRORS.INVOICE_NOT_FOUND);
    if (invoice.partyType !== PartyType.SALE) {
      throw new BadRequestException(BANK_TRANSFER_ERRORS.INVOICE_NOT_SALE_SIDE);
    }
    if (invoice.approvalStatus !== FinancialApprovalStatus.APPROVED) {
      throw new BadRequestException(BANK_TRANSFER_ERRORS.INVOICE_NOT_APPROVED);
    }

    return await this.bankTransferRepository.create(
      {
        partyType: PartyType.SALE,
        direction: BankTransferDirection.RECEIVED,
        paymentType: BankTransferPaymentType.GST,
        invoiceId: invoice.id,
        bookPaymentId: null,
        siteId: invoice.siteId,
        contractorId: invoice.contractorId,
        vendorId: null,
        poId: invoice.poId,
        utrNumber: params.utrNumber,
        transferDate: new Date(params.transferDate),
        transferAmount: Number(Number(params.gstAmount).toFixed(2)),
        financialYear: getFinancialYear(params.transferDate),
        proofFileKey: params.proofFileKey ?? null,
        proofFileName: params.proofFileName ?? null,
        remarks: params.remarks ?? null,
        approvalStatus: FinancialApprovalStatus.APPROVED,
        approvalBy: params.createdBy,
        approvalAt: new Date(),
        isLocked: true,
        createdBy: params.createdBy,
      },
      em,
    );
  }

  /**
   * PURCHASE side: transfer linked to book payment (1:1), exact amount match.
   * Auto-generates a payment advice in the same transaction.
   */
  private async createPurchaseTransfer(dto: CreateBankTransferDto, createdBy: string) {
    return await this.dataSource.transaction(async (em) => {
      // Lock book payment
      const bp = await this.bookPaymentService.findOneForUpdate(dto.bookPaymentId, em);
      if (!bp) throw new NotFoundException(BANK_TRANSFER_ERRORS.BOOK_PAYMENT_NOT_FOUND);

      // Book payment must be approved before creating a transfer
      if (bp.approvalStatus !== FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.BOOK_PAYMENT_NOT_APPROVED);
      }

      // Check 1:1 constraint
      const existsTransfer = await this.bankTransferRepository.existsByBookPaymentId(
        dto.bookPaymentId,
        em,
      );
      if (existsTransfer) {
        throw new ConflictException(BANK_TRANSFER_ERRORS.BOOK_PAYMENT_HAS_TRANSFER);
      }

      // transferAmount must equal paymentTotalAmount − paymentHoldAmount
      const expectedTransfer = Number(
        (Number(bp.paymentTotalAmount) - Number(bp.paymentHoldAmount ?? 0)).toFixed(2),
      );
      if (Number(dto.transferAmount.toFixed(2)) !== expectedTransfer) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.AMOUNT_MISMATCH_PURCHASE);
      }

      const financialYear = getFinancialYear(dto.transferDate);
      const paidFromAccountId = await this.validatePaidFromAccount(dto.paidFromAccountId);
      // Held GST released to the vendor — outside invoice / PO paidTotal, settled via the register.
      const isGstRelease = bp.sourceType === BookPaymentSourceType.GST_RELEASE;

      const created = await this.bankTransferRepository.create(
        {
          partyType: PartyType.PURCHASE,
          direction: BankTransferDirection.PAID,
          paymentType: isGstRelease ? BankTransferPaymentType.GST : BankTransferPaymentType.REGULAR,
          invoiceId: null,
          bookPaymentId: dto.bookPaymentId,
          siteId: bp.siteId,
          contractorId: null,
          vendorId: bp.vendorId,
          poId: bp.poId,
          utrNumber: dto.utrNumber,
          transferDate: new Date(dto.transferDate),
          transferAmount: dto.transferAmount,
          financialYear,
          proofFileKey: dto.proofFileKey ?? null,
          proofFileName: dto.proofFileName ?? null,
          remarks: dto.remarks ?? null,
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: createdBy,
          approvalAt: new Date(),
          isLocked: true,
          createdBy,
          paidFromAccountId,
        },
        em,
      );

      // Mark book payment as having a transfer
      await this.bookPaymentService.markHasTransfer(bp.id, true, em);

      if (isGstRelease) {
        // The GST entry booked against this payment is now released.
        await em.query(
          `UPDATE gst_register_entries
              SET "gstBankTransferId" = $1, "updatedAt" = NOW()
            WHERE "gstBookPaymentId" = $2 AND "deletedAt" IS NULL`,
          [created.id, bp.id],
        );
      } else {
        // Only an invoice booking rolls up onto an invoice. An advance booking has no invoice
        // (invoiceId is null), and TypeORM drops a null condition from `where` — so looking it up
        // returned an arbitrary invoice and this transfer was added to that invoice's paidTotal.
        if (bp.invoiceId) {
          const invoice = await em.getRepository(SiteInvoiceEntity).findOne({
            where: { id: bp.invoiceId, deletedAt: IsNull() },
          });
          if (invoice) {
            await em
              .getRepository(SiteInvoiceEntity)
              .update(
                { id: invoice.id },
                { paidTotal: () => `"paidTotal" + ${dto.transferAmount}` },
              );
          }
        }

        // Update PO paidTotal
        await this.purchaseOrderService.adjustRollups(
          bp.poId,
          { paidTotal: dto.transferAmount, lastPaymentAt: new Date() },
          em,
        );
      }

      // Fetch vendor, site, invoice/advance, and PO details for PDF. An advance-backed booking has
      // no invoice — the advance takes its place on the document.
      const [vendor, site, invoiceForPdf, poForPdf, advanceForPdf] = await Promise.all([
        em.getRepository(VendorEntity).findOne({ where: { id: bp.vendorId } }),
        em.getRepository(SiteEntity).findOne({ where: { id: bp.siteId }, relations: ['company'] }),
        bp.invoiceId
          ? em
              .getRepository(SiteInvoiceEntity)
              .findOne({ where: { id: bp.invoiceId, deletedAt: IsNull() } })
          : Promise.resolve(null),
        em.getRepository(PurchaseOrderEntity).findOne({ where: { id: bp.poId } }),
        bp.advancePaymentId
          ? em
              .getRepository(AdvancePaymentEntity)
              .findOne({ where: { id: bp.advancePaymentId, deletedAt: IsNull() } })
          : Promise.resolve(null),
      ]);

      // Auto-generate payment advice (§5.1.9)
      const derivedPayHold = (() => {
        if (!invoiceForPdf) return 0;
        const netPayable = invoiceForPdf.isGstHold
          ? Number(invoiceForPdf.taxableAmount) - Number(invoiceForPdf.tdsAmount ?? 0)
          : Number(invoiceForPdf.taxableAmount) +
            Number(invoiceForPdf.gstAmount ?? 0) -
            Number(invoiceForPdf.tdsAmount ?? 0);
        // An advance settled against the invoice was already paid — it is not held back.
        return Math.max(
          0,
          netPayable -
            Number(invoiceForPdf.advanceSettledAmount ?? 0) -
            Number(invoiceForPdf.paidTotal ?? 0),
        );
      })();
      const advice = await this.paymentAdviceService.createForBankTransfer(
        created.id,
        created.siteId,
        created.vendorId,
        financialYear,
        createdBy,
        em,
        {
          vendorName: vendor?.name ?? 'Unknown',
          vendorEmail: vendor?.email ?? '',
          vendorGstNumber: vendor?.gstNumber ?? null,
          vendorAddress: vendor?.fullAddress ?? null,
          vendorCity: vendor?.city ?? null,
          vendorBankName: vendor?.bankName ?? null,
          vendorAccountNumber: vendor?.accountNumber ?? null,
          vendorIfscCode: vendor?.ifscCode ?? null,
          vendorAccountHolderName: vendor?.accountHolderName ?? null,
          siteName: site?.name ?? 'Unknown',
          companyName: (site as any)?.company?.name ?? 'Eureka Enterprises',
          companyLogoKey: (site as any)?.company?.logo ?? null,
          companyAddress: (site as any)?.company?.fullAddress ?? null,
          companyGstNumber: (site as any)?.company?.gstNumber ?? null,
          utrNumber: dto.utrNumber,
          transferDate: dto.transferDate,
          transferAmount: dto.transferAmount,
          taxableAmount: Number(bp.taxableAmount),
          gstAmount: Number(bp.gstAmount),
          tdsDeductionAmount: Number(invoiceForPdf?.tdsAmount ?? 0),
          paymentTotalAmount: Number(bp.paymentTotalAmount),
          gstHoldAmount: invoiceForPdf?.isGstHold ? Number(invoiceForPdf.gstAmount) : 0,
          paymentHoldAmount: derivedPayHold,
          paymentHoldReason: bp.paymentHoldReason ?? null,
          invoiceTaxableAmount: Number(invoiceForPdf?.taxableAmount ?? 0),
          invoiceGstAmount: Number(invoiceForPdf?.gstAmount ?? 0),
          invoiceTdsAmount: Number(invoiceForPdf?.tdsAmount ?? 0),
          invoicePaidTotal: Number(invoiceForPdf?.paidTotal ?? 0),
          invoiceNumber: invoiceForPdf?.invoiceNumber ?? null,
          invoiceDate: invoiceForPdf?.invoiceDate
            ? String(invoiceForPdf.invoiceDate).split('T')[0]
            : null,
          poNumber: poForPdf?.poNumber ?? null,
          advanceNumber: advanceForPdf?.advanceNumber ?? null,
          ...(isGstRelease ? gstReleaseAdviceOverrides(invoiceForPdf, Number(bp.gstAmount)) : {}),
        },
        new Date(dto.transferDate),
      );

      return {
        message: BANK_TRANSFER_RESPONSES.CREATED,
        id: created.id,
        paymentAdviceId: advice.id,
        paymentAdviceReference: advice.referenceNumber,
        pdfNote: BANK_TRANSFER_RESPONSES.PDF_GENERATING,
      };
    });
  }

  /**
   * An advance refund: the money of an advance going back the way it came —
   *  - vendor advance (PURCHASE, received): the vendor sent part of it back;
   *  - contractor advance (SALE, paid): we gave part of it back to the contractor.
   * Final once saved, like every transfer (locked; an admin unlocks it to edit or delete). It
   * closes that much of the advance's balance — never more than moved and not yet adjusted,
   * refunded or booked as loss / retained. No payment advice, and the invoice / PO paid totals are
   * not touched.
   */
  async createAdvanceRefund(dto: CreateAdvanceRefundDto, createdBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const advance = await lockAdvanceForClosure(em, dto.advancePaymentId);
      assertAdvanceApproved(advance);
      const amount = roundInr(Number(dto.transferAmount));
      const breakdown = await advanceClosableBreakdown(em, advance, { countPendingLoss: true });
      assertAdvanceClosable(advance, breakdown, amount);
      const isSale = advance.partyType === PartyType.SALE;

      const paidFromAccountId = await this.validatePaidFromAccount(dto.paidFromAccountId);
      const created = await this.bankTransferRepository.create(
        {
          partyType: isSale ? PartyType.SALE : PartyType.PURCHASE,
          direction: isSale ? BankTransferDirection.PAID : BankTransferDirection.RECEIVED,
          paymentType: BankTransferPaymentType.REGULAR,
          advancePaymentId: advance.id,
          invoiceId: null,
          bookPaymentId: null,
          siteId: advance.siteId,
          contractorId: isSale ? advance.contractorId : null,
          vendorId: isSale ? null : advance.vendorId,
          poId: advance.poId,
          utrNumber: dto.utrNumber,
          transferDate: new Date(dto.transferDate),
          transferAmount: amount,
          financialYear: getFinancialYear(dto.transferDate),
          proofFileKey: dto.proofFileKey ?? null,
          proofFileName: dto.proofFileName ?? null,
          remarks: dto.remarks ?? null,
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: createdBy,
          approvalAt: new Date(),
          isLocked: true,
          createdBy,
          paidFromAccountId,
        },
        em,
      );
      await applyAdvanceClosure(em, advance, amount);

      return { message: BANK_TRANSFER_RESPONSES.REFUND_CREATED, id: created.id };
    });
  }

  /**
   * SALE, received, linked to a contractor advance: money the contractor paid ahead of any invoice.
   * Final once saved (locked). At most the advance amount less what is already received. It rolls
   * up onto the PO's paidTotal like any receipt, but onto no invoice — an invoice takes it only when
   * the advance is settled against it.
   */
  async createAdvanceReceipt(dto: CreateAdvanceReceiptDto, createdBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const advance = await lockAdvanceForClosure(em, dto.advancePaymentId);
      if (advance.partyType !== PartyType.SALE) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.ADVANCE_NOT_CONTRACTOR);
      }
      if (advance.approvalStatus !== FinancialApprovalStatus.APPROVED) {
        throw new BadRequestException(
          BANK_TRANSFER_ERRORS.ADVANCE_NOT_APPROVED_FOR_RECEIPT.replace(
            '{status}',
            String(advance.approvalStatus).toLowerCase(),
          ),
        );
      }

      const amount = roundInr(Number(dto.transferAmount));
      const [row]: { total: string }[] = await em.query(
        `SELECT COALESCE(SUM(m."transferAmount"), 0) AS total
           FROM (${ADVANCE_MONEY_MOVED_SQL}) m WHERE m."advancePaymentId" = $1`,
        [advance.id],
      );
      const received = Number(row?.total ?? 0);
      const remaining = roundInr(Number(advance.amount) - received);
      if (amount > remaining) {
        throw new BadRequestException(
          BANK_TRANSFER_ERRORS.ADVANCE_RECEIPT_EXCEEDS.replace(
            '{advanceNumber}',
            advance.advanceNumber,
          )
            .replace('{amount}', formatInr(Number(advance.amount)))
            .replace('{received}', formatInr(received))
            .replace('{remaining}', formatInr(Math.max(0, remaining)))
            .replace('{requested}', formatInr(amount)),
        );
      }

      const paidFromAccountId = await this.validatePaidFromAccount(dto.paidFromAccountId);
      const created = await this.bankTransferRepository.create(
        {
          partyType: PartyType.SALE,
          direction: BankTransferDirection.RECEIVED,
          paymentType: BankTransferPaymentType.REGULAR,
          advancePaymentId: advance.id,
          invoiceId: null,
          bookPaymentId: null,
          siteId: advance.siteId,
          contractorId: advance.contractorId,
          vendorId: null,
          poId: advance.poId,
          utrNumber: dto.utrNumber,
          transferDate: new Date(dto.transferDate),
          transferAmount: amount,
          financialYear: getFinancialYear(dto.transferDate),
          proofFileKey: dto.proofFileKey ?? null,
          proofFileName: dto.proofFileName ?? null,
          remarks: dto.remarks ?? null,
          approvalStatus: FinancialApprovalStatus.APPROVED,
          approvalBy: createdBy,
          approvalAt: new Date(),
          isLocked: true,
          createdBy,
          paidFromAccountId,
        },
        em,
      );
      // Same as a vendor advance payment: the PO has received this much.
      await this.purchaseOrderService.adjustRollups(
        advance.poId,
        { paidTotal: amount, lastPaymentAt: new Date() },
        em,
      );

      return { message: BANK_TRANSFER_RESPONSES.ADVANCE_RECEIPT_CREATED, id: created.id };
    });
  }

  /**
   * An advance refund: linked to an advance and moving money the opposite way to its side (back
   * from a vendor, or back to a contractor).
   */
  private isAdvanceRefund(bt: BankTransferEntity): boolean {
    if (!bt.advancePaymentId) return false;
    return bt.partyType === PartyType.SALE
      ? bt.direction === BankTransferDirection.PAID
      : bt.direction === BankTransferDirection.RECEIVED;
  }

  /** Money a contractor paid against a contractor advance (no invoice yet). */
  private isContractorAdvanceReceipt(bt: BankTransferEntity): boolean {
    return (
      bt.partyType === PartyType.SALE &&
      bt.direction === BankTransferDirection.RECEIVED &&
      !!bt.advancePaymentId &&
      !bt.invoiceId
    );
  }

  async findAll(query: GetBankTransferDto, userId: string, activeRole?: string) {
    const {
      companyId,
      siteId,
      partyType,
      invoiceId,
      bookPaymentId,
      contractorId,
      vendorId,
      financialYear,
      dateFrom,
      dateTo,
      search,
      poNumber,
      invoiceNumber,
      paidFromAccountId,
      paidFromAccountName,
      hasPaidFromAccount,
      paymentType,
      direction,
      sortField = DefaultPaginationValues.SORT_FIELD,
      sortOrder = DefaultPaginationValues.SORT_ORDER,
      page = DefaultPaginationValues.PAGE,
      pageSize = DefaultPaginationValues.PAGE_SIZE,
    } = query;

    const where: any = { deletedAt: IsNull() };
    if (companyId?.length) where.site = { companyId: In(companyId) };
    const siteIds = await resolveReadableSiteFilter(this.dataSource, userId, activeRole, siteId);
    if (siteIds?.length === 0) return { records: [], totalRecords: 0 };
    if (siteIds) where.siteId = In(siteIds);
    if (partyType) where.partyType = partyType;
    if (direction) where.direction = direction;
    if (invoiceId) where.invoiceId = invoiceId;
    if (bookPaymentId) where.bookPaymentId = bookPaymentId;
    if (contractorId?.length) where.contractorId = In(contractorId);
    if (vendorId?.length) where.vendorId = In(vendorId);
    if (financialYear) where.financialYear = financialYear;
    if (dateFrom && dateTo) where.transferDate = Between(dateFrom, dateTo);
    else if (dateFrom) where.transferDate = MoreThanOrEqual(dateFrom);
    else if (dateTo) where.transferDate = LessThanOrEqual(dateTo);
    if (paidFromAccountId) where.paidFromAccountId = paidFromAccountId;
    if (paidFromAccountName)
      where.paidFromAccount = { accountName: ILike(`%${paidFromAccountName}%`) };
    if (hasPaidFromAccount === true) where.paidFromAccountId = Not(IsNull());
    else if (hasPaidFromAccount === false) where.paidFromAccountId = IsNull();
    // Anything reached through the invoice has two routes, and a transfer only ever has one of
    // them: SALE carries `invoiceId` directly, PURCHASE leaves it null and hangs the invoice off
    // `bookPayment`. Filtering only on `invoice` therefore matched nothing on the PURCHASE side.
    let branches: WhereObject[] = [where];
    if (invoiceNumber) {
      branches = this.expand(branches, onInvoice({ invoiceNumber: ILike(`%${invoiceNumber}%`) }));
    }
    if (poNumber) {
      branches = this.expand(
        branches,
        onInvoice({ jmc: { po: { poNumber: ILike(`%${poNumber}%`) } } }),
      );
    }

    // `search` is the single free-text box: UTR number, payment-advice reference, invoice, JMC or
    // PO number (either route), advance number (an advance booking's transfer) or the amount. TypeORM ANDs the keys within one where-object, so an OR has to be an
    // array of objects — and every other filter is copied into each branch, otherwise it silently
    // stops applying to part of the union.
    if (search?.trim()) {
      const term = ILike(`%${search.trim()}%`);
      const amount = parseSearchAmount(search);
      branches = this.expand(branches, [
        { utrNumber: term },
        { paymentAdvice: { referenceNumber: term } },
        ...onInvoice({ invoiceNumber: term }),
        // The invoice's JMC and its PO.
        ...onInvoice({ jmc: { jmcNumber: term } }),
        ...onInvoice({ jmc: { po: { poNumber: term } } }),
        { bookPayment: { advancePayment: { advanceNumber: term } } },
        { bookPayment: { advancePayment: { po: { poNumber: term } } } },
        // An advance refund names its advance directly.
        { advancePayment: { advanceNumber: term } },
        { advancePayment: { po: { poNumber: term } } },
        ...(amount === null ? [] : [{ transferAmount: Equal(amount) }]),
      ]);
    }

    // Payment type: GST transfers carry paymentType GST; the rest are told apart by their
    // booking. A SALE receipt has no booking and is always an invoice payment.
    if (paymentType === PaymentTypeFilter.GST) {
      branches = this.expand(branches, [{ paymentType: 'GST' }]);
    } else if (paymentType === PaymentTypeFilter.ADVANCE) {
      branches = this.expand(branches, [
        { paymentType: 'REGULAR', bookPayment: { sourceType: BookPaymentSourceType.ADVANCE } },
        // Advance money the vendor sent back.
        { paymentType: 'REGULAR', advancePaymentId: Not(IsNull()) },
      ]);
    } else if (paymentType === PaymentTypeFilter.INVOICE) {
      branches = this.expand(branches, [
        // A SALE receipt (no booking) — not an advance refund, which has no booking either.
        { paymentType: 'REGULAR', bookPaymentId: IsNull(), advancePaymentId: IsNull() },
        { paymentType: 'REGULAR', bookPayment: { sourceType: BookPaymentSourceType.INVOICE } },
      ]);
    }

    const finalWhere = branches.length === 1 ? branches[0] : branches;

    const [records, totalRecords] = await Promise.all([
      this.bankTransferRepository.findAll({
        where: finalWhere,
        order: buildListOrder(sortField, sortOrder),
        skip: (page - 1) * pageSize,
        take: pageSize,
        relations: [
          'invoice',
          'invoice.jmc',
          'invoice.jmc.po',
          'bookPayment',
          'bookPayment.invoice',
          'bookPayment.invoice.jmc',
          'bookPayment.invoice.jmc.po',
          'bookPayment.advancePayment',
          'bookPayment.advancePayment.po',
          'advancePayment',
          'advancePayment.po',
          'site',
          'site.company',
          'contractor',
          'vendor',
          'paymentAdvice',
          'paidFromAccount',
          'createdByUser',
          'updatedByUser',
          'approvalByUser',
        ],
      }),
      this.bankTransferRepository.count({ where: finalWhere }),
    ]);

    return {
      records: records.map((bt) => ({
        ...bt,
        createdByUser: formatUser(bt.createdByUser),
        updatedByUser: formatUser(bt.updatedByUser),
        approvalByUser: formatUser(bt.approvalByUser),
      })),
      totalRecords,
    };
  }

  /**
   * Combines every existing branch with every new alternative, so N filters that each have
   * several possible routes produce the full set of OR branches rather than losing one.
   */
  private expand(bases: WhereObject[], alternatives: WhereObject[]): WhereObject[] {
    return bases.flatMap((base) => alternatives.map((alt) => this.mergeWhere(base, alt)));
  }

  /**
   * Deep-merges two where-fragments. Relation sub-objects are merged rather than overwritten
   * (two fragments both touching `invoice` must combine), and two operators landing on the same
   * leaf are And()-ed so an explicit filter is never silently replaced by a search term.
   */
  private mergeWhere(a: WhereObject, b: WhereObject): WhereObject {
    const merged: WhereObject = { ...a };
    for (const [key, value] of Object.entries(b)) {
      const existing = merged[key];
      if (existing === undefined) {
        merged[key] = value;
      } else if (isPlainWhereObject(existing) && isPlainWhereObject(value)) {
        merged[key] = this.mergeWhere(existing, value);
      } else {
        merged[key] = And(existing as FindOperator<unknown>, value as FindOperator<unknown>);
      }
    }
    return merged;
  }

  async findById(id: string) {
    const bt = await this.bankTransferRepository.findOne({
      where: { id, deletedAt: IsNull() },
      relations: [
        'invoice',
        'invoice.jmc',
        'invoice.jmc.po',
        'bookPayment',
        'bookPayment.invoice',
        'bookPayment.invoice.jmc',
        'bookPayment.invoice.jmc.po',
        'bookPayment.advancePayment',
        'bookPayment.advancePayment.po',
        'advancePayment',
        'advancePayment.po',
        'site',
        'site.company',
        'contractor',
        'vendor',
        'paymentAdvice',
        'paidFromAccount',
        'createdByUser',
        'updatedByUser',
        'approvalByUser',
      ],
    });
    if (!bt) throw new NotFoundException(BANK_TRANSFER_ERRORS.NOT_FOUND);
    return {
      ...bt,
      createdByUser: formatUser(bt.createdByUser),
      updatedByUser: formatUser(bt.updatedByUser),
      approvalByUser: formatUser(bt.approvalByUser),
    };
  }

  async update(id: string, dto: UpdateBankTransferDto, updatedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const bt = await this.bankTransferRepository.findOne(
        { where: { id, deletedAt: IsNull() } },
        em,
      );
      if (!bt) throw new NotFoundException(BANK_TRANSFER_ERRORS.NOT_FOUND);

      if (bt.isLocked) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.LOCKED);
      }

      if (this.isAdvanceRefund(bt) && dto.transferAmount !== undefined) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.REFUND_CANNOT_CHANGE_AMOUNT);
      }
      if (this.isContractorAdvanceReceipt(bt) && dto.transferAmount !== undefined) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.ADVANCE_RECEIPT_CANNOT_CHANGE_AMOUNT);
      }
      // PURCHASE side: amount is fixed (1:1 with book payment — must equal paymentTotalAmount)
      if (bt.partyType === PartyType.PURCHASE && dto.transferAmount !== undefined) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.CANNOT_CHANGE_AMOUNT_PURCHASE);
      }

      const isGstPayment = bt.paymentType === BankTransferPaymentType.GST;
      // A GST payment always moves the full held GST of its invoice.
      if (
        isGstPayment &&
        dto.transferAmount !== undefined &&
        Number(dto.transferAmount) !== Number(bt.transferAmount)
      ) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.CANNOT_CHANGE_AMOUNT_GST);
      }

      // SALE side: re-check ceiling if transferAmount changed
      if (bt.partyType === PartyType.SALE && !isGstPayment && dto.transferAmount !== undefined) {
        const invoice = await em.getRepository(SiteInvoiceEntity).findOne({
          where: { id: bt.invoiceId, deletedAt: IsNull() },
        });
        if (!invoice) throw new NotFoundException(BANK_TRANSFER_ERRORS.INVOICE_NOT_FOUND);

        const oldTransfer = Number(bt.transferAmount);
        const newTransfer = dto.transferAmount;
        // Ceiling: isGstHold=true → taxable−tds; isGstHold=false → taxable+gst−tds
        const invoiceNetPayable = invoice.isGstHold
          ? Number(invoice.taxableAmount) - Number(invoice.tdsAmount ?? 0)
          : Number(invoice.taxableAmount) +
            Number(invoice.gstAmount ?? 0) -
            Number(invoice.tdsAmount ?? 0);

        const existingPaid = await this.bankTransferRepository.sumByInvoice(bt.invoiceId, em);
        const advanceSettled = Number(invoice.advanceSettledAmount ?? 0);
        const adjustedPaid = existingPaid - oldTransfer + newTransfer;
        if (roundInr(adjustedPaid + advanceSettled) > roundInr(invoiceNetPayable)) {
          throw new BadRequestException(
            this.invoiceCeilingMessage(
              invoiceNetPayable,
              existingPaid - oldTransfer,
              newTransfer,
              advanceSettled,
            ),
          );
        }

        const delta = newTransfer - oldTransfer;
        if (delta !== 0) {
          await em
            .getRepository(SiteInvoiceEntity)
            .update({ id: bt.invoiceId }, { paidTotal: () => `"paidTotal" + ${delta}` });
          await this.purchaseOrderService.adjustRollups(bt.poId, { paidTotal: delta }, em);
        }
      }

      await this.bankTransferRepository.update(
        { id },
        {
          ...dto,
          transferDate: dto.transferDate ? new Date(dto.transferDate) : undefined,
          isLocked: true,
          updatedBy,
        } as Partial<BankTransferEntity>,
        em,
      );

      // Regenerate PDF if any field shown on the advice changed
      const pdfAffected =
        dto.utrNumber !== undefined ||
        dto.transferDate !== undefined ||
        dto.transferAmount !== undefined;
      if (pdfAffected) await this.regenerateAdvice(id, bt, dto, em);

      return { message: BANK_TRANSFER_RESPONSES.UPDATED };
    });
  }

  /**
   * Corrects the UTR, transfer date and paid-from account of a transfer that was recorded with a
   * mistake (from a paid payment sheet line). Unlike update(), it works on a locked transfer and
   * leaves the lock as it is; amounts never change. The date has to stay in the transfer's
   * financial year (the table is split by it).
   */
  async correctPaymentDetails(
    id: string,
    values: { utrNumber?: string | null; transferDate?: string; paidFromAccountId?: string | null },
    updatedBy: string,
    em: EntityManager,
  ) {
    const bt = await this.bankTransferRepository.findOne(
      { where: { id, deletedAt: IsNull() } },
      em,
    );
    if (!bt) throw new NotFoundException(BANK_TRANSFER_ERRORS.NOT_FOUND);
    if (values.transferDate && getFinancialYear(values.transferDate) !== bt.financialYear) {
      throw new BadRequestException(BANK_TRANSFER_ERRORS.CANNOT_CHANGE_FINANCIAL_YEAR);
    }
    const paidFromAccountId =
      values.paidFromAccountId === undefined
        ? undefined
        : await this.validatePaidFromAccount(values.paidFromAccountId ?? undefined);

    await this.bankTransferRepository.update(
      { id },
      {
        ...(values.utrNumber !== undefined ? { utrNumber: values.utrNumber } : {}),
        ...(values.transferDate ? { transferDate: new Date(values.transferDate) } : {}),
        ...(paidFromAccountId !== undefined ? { paidFromAccountId } : {}),
        updatedBy,
      } as Partial<BankTransferEntity>,
      em,
    );
    if (values.utrNumber !== undefined || values.transferDate) {
      await this.regenerateAdvice(
        id,
        bt,
        { utrNumber: values.utrNumber ?? undefined, transferDate: values.transferDate },
        em,
      );
    }
  }

  /** Rebuilds the payment advice PDF of a PURCHASE transfer after its UTR / date / amount changed. */
  private async regenerateAdvice(
    id: string,
    bt: BankTransferEntity,
    values: { utrNumber?: string; transferDate?: string; transferAmount?: number },
    em: EntityManager,
  ) {
    if (bt.partyType !== PartyType.PURCHASE || this.isAdvanceRefund(bt)) return;
    const pdfData = await this.buildAdvicePdfData(bt, values, em);
    this.paymentAdviceService.regeneratePdfAsync(id, pdfData);
  }

  /**
   * On-demand "Regenerate advice": rebuilds the advice PDF of a PURCHASE transfer from the current
   * data and waits for it. Same reference number and file path — only the content is refreshed.
   */
  async regenerateAdviceNow(id: string) {
    const bt = await this.bankTransferRepository.findOne({ where: { id, deletedAt: IsNull() } });
    if (!bt) throw new NotFoundException(BANK_TRANSFER_ERRORS.NOT_FOUND);
    if (bt.partyType !== PartyType.PURCHASE || this.isAdvanceRefund(bt)) {
      throw new BadRequestException(BANK_TRANSFER_ERRORS.ADVICE_ONLY_PURCHASE);
    }

    const pdfData = await this.buildAdvicePdfData(bt, {}, this.dataSource.manager);
    const { referenceNumber } = await this.paymentAdviceService.regeneratePdf(id, pdfData);
    return {
      message: BANK_TRANSFER_RESPONSES.ADVICE_REGENERATED.replace(
        '{referenceNumber}',
        referenceNumber,
      ),
    };
  }

  /** Everything the advice PDF prints, read fresh for a transfer (values override the stored ones). */
  private async buildAdvicePdfData(
    bt: BankTransferEntity,
    values: { utrNumber?: string; transferDate?: string; transferAmount?: number },
    em: EntityManager,
  ): Promise<PaymentAdvicePdfData> {
    const [vendor, site, bp] = await Promise.all([
      em.getRepository(VendorEntity).findOne({ where: { id: bt.vendorId } }),
      em.getRepository(SiteEntity).findOne({ where: { id: bt.siteId }, relations: ['company'] }),
      bt.bookPaymentId
        ? em.getRepository(BookPaymentEntity).findOne({ where: { id: bt.bookPaymentId } })
        : Promise.resolve(null),
    ]);

    // Fetch invoice / advance + PO for reference numbers and invoice-level TDS
    const [invoiceForPdf, poForPdf, advanceForPdf] = await Promise.all([
      bp?.invoiceId
        ? em
            .getRepository(SiteInvoiceEntity)
            .findOne({ where: { id: bp.invoiceId, deletedAt: IsNull() } })
        : Promise.resolve(null),
      bp?.poId
        ? em.getRepository(PurchaseOrderEntity).findOne({ where: { id: bp.poId } })
        : Promise.resolve(null),
      // An advance booking has no invoice — the advance names the document instead.
      bp?.advancePaymentId
        ? em
            .getRepository(AdvancePaymentEntity)
            .findOne({ where: { id: bp.advancePaymentId, deletedAt: IsNull() } })
        : Promise.resolve(null),
    ]);

    return {
      referenceNumber: '', // overridden by PaymentAdviceService with the advice's own number
      generatedAt: new Date(),
      financialYear: bt.financialYear,
      vendorName: vendor?.name ?? 'Unknown',
      vendorEmail: vendor?.email ?? '',
      vendorGstNumber: vendor?.gstNumber ?? null,
      vendorAddress: vendor?.fullAddress ?? null,
      vendorCity: vendor?.city ?? null,
      vendorBankName: vendor?.bankName ?? null,
      vendorAccountNumber: vendor?.accountNumber ?? null,
      vendorIfscCode: vendor?.ifscCode ?? null,
      vendorAccountHolderName: vendor?.accountHolderName ?? null,
      siteName: site?.name ?? 'Unknown',
      companyName: (site as any)?.company?.name ?? 'Eureka Enterprises',
      companyLogoKey: (site as any)?.company?.logo ?? null,
      companyAddress: (site as any)?.company?.fullAddress ?? null,
      companyGstNumber: (site as any)?.company?.gstNumber ?? null,
      utrNumber: values.utrNumber ?? bt.utrNumber,
      transferDate: values.transferDate ?? String(bt.transferDate).split('T')[0],
      transferAmount: values.transferAmount ?? Number(bt.transferAmount),
      taxableAmount: bp ? Number(bp.taxableAmount) : 0,
      gstAmount: bp ? Number(bp.gstAmount) : 0,
      tdsDeductionAmount: invoiceForPdf ? Number(invoiceForPdf.tdsAmount) : 0,
      paymentTotalAmount: bp ? Number(bp.paymentTotalAmount) : 0,
      gstHoldAmount: invoiceForPdf?.isGstHold ? Number(invoiceForPdf.gstAmount) : 0,
      paymentHoldAmount: (() => {
        if (!invoiceForPdf) return 0;
        const netPayable = invoiceForPdf.isGstHold
          ? Number(invoiceForPdf.taxableAmount) - Number(invoiceForPdf.tdsAmount ?? 0)
          : Number(invoiceForPdf.taxableAmount) +
            Number(invoiceForPdf.gstAmount ?? 0) -
            Number(invoiceForPdf.tdsAmount ?? 0);
        // Same as on create: a settled advance was already paid, it is not a hold.
        return Math.max(
          0,
          netPayable -
            Number(invoiceForPdf.advanceSettledAmount ?? 0) -
            Number(invoiceForPdf.paidTotal ?? 0),
        );
      })(),
      paymentHoldReason: bp?.paymentHoldReason ?? null,
      invoiceTaxableAmount: invoiceForPdf ? Number(invoiceForPdf.taxableAmount) : 0,
      invoiceGstAmount: invoiceForPdf ? Number(invoiceForPdf.gstAmount) : 0,
      invoiceTdsAmount: invoiceForPdf ? Number(invoiceForPdf.tdsAmount) : 0,
      invoicePaidTotal: invoiceForPdf ? Number(invoiceForPdf.paidTotal) : 0,
      invoiceNumber: invoiceForPdf?.invoiceNumber ?? null,
      invoiceDate: invoiceForPdf?.invoiceDate
        ? String(invoiceForPdf.invoiceDate).split('T')[0]
        : null,
      poNumber: poForPdf?.poNumber ?? null,
      advanceNumber: advanceForPdf?.advanceNumber ?? null,
      ...(bp?.sourceType === BookPaymentSourceType.GST_RELEASE
        ? gstReleaseAdviceOverrides(invoiceForPdf, Number(bp.gstAmount))
        : {}),
    };
  }

  async remove(id: string, deletedBy: string) {
    return await this.dataSource.transaction(async (em) => {
      const bt = await this.bankTransferRepository.findOne(
        { where: { id, deletedAt: IsNull() } },
        em,
      );
      if (!bt) throw new NotFoundException(BANK_TRANSFER_ERRORS.NOT_FOUND);

      if (bt.isLocked) {
        throw new BadRequestException(BANK_TRANSFER_ERRORS.LOCKED);
      }

      // A contractor advance receipt: whatever the advance has had settled, refunded or retained must
      // still be covered by the money received without this one. Then the PO gives it back.
      if (this.isContractorAdvanceReceipt(bt)) {
        const advance = await lockAdvanceForClosure(em, bt.advancePaymentId);
        const [row]: { total: string }[] = await em.query(
          `SELECT COALESCE(SUM(m."transferAmount"), 0) AS total
             FROM (${ADVANCE_MONEY_MOVED_SQL}) m WHERE m."advancePaymentId" = $1`,
          [advance.id],
        );
        const remainingAfter = roundInr(Number(row?.total ?? 0) - Number(bt.transferAmount));
        if (roundInr(Number(advance.settledAmount)) > remainingAfter) {
          throw new BadRequestException(
            BANK_TRANSFER_ERRORS.ADVANCE_RECEIPT_SETTLED.replace(
              '{advanceNumber}',
              advance.advanceNumber,
            )
              .replace('{settled}', formatInr(Number(advance.settledAmount)))
              .replace('{remainingAfter}', formatInr(Math.max(0, remainingAfter))),
          );
        }
        await this.purchaseOrderService.adjustRollups(
          bt.poId,
          { paidTotal: -Number(bt.transferAmount) },
          em,
        );
        await this.bankTransferRepository.update({ id }, { deletedBy }, em);
        await this.bankTransferRepository.softDelete({ id }, em);
        return { message: BANK_TRANSFER_RESPONSES.DELETED };
      }

      // An advance refund: the amount opens on its advance again. Nothing else was rolled up.
      if (this.isAdvanceRefund(bt)) {
        if (bt.advancePaymentId) {
          const advance = await lockAdvanceForClosure(em, bt.advancePaymentId);
          await applyAdvanceClosure(em, advance, -Number(bt.transferAmount));
        }
        await this.bankTransferRepository.update({ id }, { deletedBy }, em);
        await this.bankTransferRepository.softDelete({ id }, em);
        return { message: BANK_TRANSFER_RESPONSES.DELETED };
      }

      // An advance can only be settled up to what was transferred for it. Removing this transfer
      // must not leave more settled than paid — the settlement has to be reversed first.
      if (bt.bookPaymentId) {
        const [adv]: { advanceNumber: string; settled: string; paid: string }[] = await em.query(
          `SELECT ap."advanceNumber", ap."settledAmount" AS settled,
                  (SELECT COALESCE(SUM(t."transferAmount"), 0)
                     FROM bank_transfers t
                     JOIN book_payments b ON b.id = t."bookPaymentId"
                    WHERE b."advancePaymentId" = ap.id
                      AND b."deletedAt" IS NULL AND b."approvalStatus" <> 'REJECTED'
                      AND t."deletedAt" IS NULL AND t."approvalStatus" <> 'REJECTED') AS paid
             FROM book_payments bp
             JOIN advance_payments ap ON ap.id = bp."advancePaymentId"
            WHERE bp.id = $1`,
          [bt.bookPaymentId],
        );
        if (
          adv &&
          roundInr(Number(adv.settled)) > roundInr(Number(adv.paid) - Number(bt.transferAmount))
        ) {
          throw new BadRequestException(
            BANK_TRANSFER_ERRORS.ADVANCE_SETTLED_ON_TRANSFER.replace(
              '{advanceNumber}',
              adv.advanceNumber,
            ).replace('{settled}', formatInr(Number(adv.settled))),
          );
        }
      }

      // Cascade soft-delete payment advice if it exists
      await em.query(
        `UPDATE payment_advices SET "deletedAt" = NOW(), "deletedBy" = $2
         WHERE "bankTransferId" = $1 AND "deletedAt" IS NULL`,
        [id, deletedBy],
      );

      // Reverse rollups
      const poRollbackAmount = Number(bt.transferAmount);

      if (bt.paymentType === BankTransferPaymentType.GST) {
        // A GST payment never touched paidTotal. Its GST entry goes back a step: "release in
        // process" while the GST book payment still exists (purchase), "receipt pending" (sale).
        if (bt.bookPaymentId) {
          await this.bookPaymentService.markHasTransfer(bt.bookPaymentId, false, em);
        }
        await em.query(
          `UPDATE gst_register_entries
              SET "gstBankTransferId" = NULL, "updatedAt" = NOW()
            WHERE "gstBankTransferId" = $1`,
          [id],
        );
        await this.bankTransferRepository.update({ id }, { deletedBy }, em);
        await this.bankTransferRepository.softDelete({ id }, em);
        return { message: BANK_TRANSFER_RESPONSES.DELETED };
      }

      if (bt.partyType === PartyType.SALE && bt.invoiceId) {
        await em
          .getRepository(SiteInvoiceEntity)
          .update({ id: bt.invoiceId }, { paidTotal: () => `"paidTotal" - ${poRollbackAmount}` });
      } else if (bt.partyType === PartyType.PURCHASE && bt.bookPaymentId) {
        await this.bookPaymentService.markHasTransfer(bt.bookPaymentId, false, em);
        // Get invoice from book payment
        const bp = await em.getRepository(BookPaymentEntity).findOne({
          where: { id: bt.bookPaymentId },
        });
        // Same as on create: an advance booking has no invoice to take the amount back from, and
        // updating by a null id would not be limited to one invoice.
        if (bp?.invoiceId) {
          await em
            .getRepository(SiteInvoiceEntity)
            .update({ id: bp.invoiceId }, { paidTotal: () => `"paidTotal" - ${poRollbackAmount}` });
        }
      }

      await this.purchaseOrderService.adjustRollups(bt.poId, { paidTotal: -poRollbackAmount }, em);

      await this.bankTransferRepository.update({ id }, { deletedBy }, em);
      await this.bankTransferRepository.softDelete({ id }, em);

      return { message: BANK_TRANSFER_RESPONSES.DELETED };
    });
  }

  async lock(id: string, updatedBy: string) {
    const bt = await this.bankTransferRepository.findOne({ where: { id, deletedAt: IsNull() } });
    if (!bt) throw new NotFoundException(BANK_TRANSFER_ERRORS.NOT_FOUND);
    if (bt.isLocked) throw new BadRequestException(BANK_TRANSFER_ERRORS.ALREADY_LOCKED);
    await this.bankTransferRepository.update({ id }, {
      isLocked: true,
      updatedBy,
    } as Partial<BankTransferEntity>);
    return { message: BANK_TRANSFER_RESPONSES.LOCKED };
  }

  async unlock(id: string, updatedBy: string) {
    const bt = await this.bankTransferRepository.findOne({ where: { id, deletedAt: IsNull() } });
    if (!bt) throw new NotFoundException(BANK_TRANSFER_ERRORS.NOT_FOUND);
    if (!bt.isLocked) throw new BadRequestException(BANK_TRANSFER_ERRORS.ALREADY_UNLOCKED);
    await this.bankTransferRepository.update({ id }, {
      isLocked: false,
      updatedBy,
    } as Partial<BankTransferEntity>);
    return { message: BANK_TRANSFER_RESPONSES.UNLOCKED };
  }
}
