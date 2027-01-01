import { PaymentAdviceService } from 'src/modules/payment-advices/payment-advice.service';
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { PaymentSheetRepository } from './payment-sheet.repository';
import { PaymentSheetEntity } from './entities/payment-sheet.entity';
import { PaymentSheetItemEntity } from './entities/payment-sheet-item.entity';
import {
  CreatePaymentSheetDto,
  AddPaymentSheetItemsDto,
  UpdatePaymentSheetDto,
  PaymentSheetItemInputDto,
  EditItemAmountDto,
  StageActionDto,
  PayItemDto,
  EditItemPaymentDto,
  QueryPaymentSheetDto,
  VerifyItemsDto,
  UnverifyItemsDto,
} from './dto';
import {
  PaymentSheetStatus,
  PaymentSheetItemStatus,
  BeneficiaryType,
  PaymentSourceType,
  PaymentSheetStage,
  StageAction,
  ItemHistoryAction,
  ApprovalStageConfig,
  DEFAULT_APPROVAL_FLOW,
  PAYMENT_SHEET_CONFIG,
  PAYMENT_SHEET_DEFAULTS,
  PAYMENT_SHEET_ERRORS,
  PAYMENT_SHEET_RESPONSES,
  DIRECT_PAYMENT_SHEET,
} from './constants/payment-sheet.constants';
import {
  DirectExpenseReimburseInput,
  DirectFuelReimburseInput,
  DirectSettlement,
  DirectSheetDraft,
  DirectSheetRecord,
  DirectSheetResult,
} from './payment-sheet-direct.types';
import { CreateBankTransferDto } from 'src/modules/bank-transfers/dto';
import { BankSnapshot } from './entities/payment-sheet-item.entity';
import {
  userExpensePendingQuery,
  userFuelPendingQuery,
  usersExpensePendingQuery,
  usersFuelPendingQuery,
  sheetSettlementEntryQuery,
  bookPaymentsTransferableQuery,
  bookPaymentInvoiceDetailQuery,
  correctSettlementEntryQuery,
  correctWalletRechargeQuery,
  companyAccountLabelsQuery,
} from './queries/payment-sheet.queries';
import { ExpenseTrackerService } from 'src/modules/expense-tracker/expense-tracker.service';
import { FuelExpenseService } from 'src/modules/fuel-expense/fuel-expense.service';
import { BankTransferService } from 'src/modules/bank-transfers/bank-transfer.service';
import { PetroCardWalletService } from 'src/modules/petro-card-wallet/petro-card-wallet.service';
import { PETRO_CARD_WALLET_ERRORS } from 'src/modules/petro-card-wallet/constants/petro-card-wallet.constants';
import { EmailService } from 'src/modules/common/email/email.service';
import { PaymentSheetPdfService } from './payment-sheet-pdf.service';
import { DateTimeService } from 'src/utils/datetime/datetime.service';
import { PartyType, getFinancialYear } from 'src/modules/common/financials/financial.constants';
import { formatInr } from 'src/modules/common/financials/amount-format.helper';
import { EntrySourceType } from 'src/utils/master-constants/master-constants';
import { SortOrder } from 'src/utils/utility/constants/utility.constants';
import { NotificationService } from 'src/modules/notifications/notification.service';
import { NotificationEvents } from 'src/modules/notifications/notification.events';

export interface ActingUser {
  id: string;
  activeRole: string;
}

const SUPER_ADMIN = 'SUPER_ADMIN';

@Injectable()
export class PaymentSheetService {
  private readonly logger = new Logger(PaymentSheetService.name);

  constructor(
    private readonly repo: PaymentSheetRepository,
    private readonly dataSource: DataSource,
    private readonly expenseService: ExpenseTrackerService,
    private readonly fuelService: FuelExpenseService,
    private readonly bankTransferService: BankTransferService,
    private readonly petroCardWalletService: PetroCardWalletService,
    private readonly emailService: EmailService,
    private readonly pdfService: PaymentSheetPdfService,
    private readonly notificationService: NotificationService,
    private readonly paymentAdviceService: PaymentAdviceService,
    private readonly dateTimeService: DateTimeService,
  ) {}

  // ─────────────────────────── config / stage helpers ───────────────────────────

  private async getApprovalFlow(em?: EntityManager): Promise<ApprovalStageConfig[]> {
    try {
      const rows = await this.repo.raw(
        `
        SELECT cs.value AS value
        FROM config_settings cs
        JOIN configurations c ON c.id = cs."configId"
        WHERE c.key = $1 AND cs."isActive" = true AND cs."deletedAt" IS NULL
        ORDER BY cs."createdAt" DESC
        LIMIT 1
        `,
        [PAYMENT_SHEET_CONFIG.APPROVAL_FLOW_KEY],
        em,
      );
      const value = rows?.[0]?.value;
      const parsed = typeof value === 'string' ? JSON.parse(value) : value;
      if (Array.isArray(parsed) && parsed.length) return parsed as ApprovalStageConfig[];
    } catch (e) {
      this.logger.warn(`Falling back to default approval flow: ${e}`);
    }
    return DEFAULT_APPROVAL_FLOW;
  }

  private stageConfig(flow: ApprovalStageConfig[], stage: string | null) {
    return flow.find((s) => s.stage === stage) ?? null;
  }

  private nextStage(flow: ApprovalStageConfig[], stage: string | null): ApprovalStageConfig | null {
    const idx = flow.findIndex((s) => s.stage === stage);
    if (idx < 0 || idx + 1 >= flow.length) return null;
    return flow[idx + 1];
  }

  /** Throws unless the acting user owns the sheet's current stage. */
  private assertStageAuthority(
    flow: ApprovalStageConfig[],
    sheet: PaymentSheetEntity,
    user: ActingUser,
  ): ApprovalStageConfig {
    const cfg = this.stageConfig(flow, sheet.currentStage);
    if (!cfg) throw new BadRequestException(PAYMENT_SHEET_ERRORS.NOT_EDITABLE_STAGE);
    if (user.activeRole !== cfg.role && user.activeRole !== SUPER_ADMIN) {
      throw new ForbiddenException(PAYMENT_SHEET_ERRORS.NOT_EDITABLE_STAGE);
    }
    return cfg;
  }

  private async generateSheetNumber(financialYear: string, em: EntityManager): Promise<string> {
    // Base the sequence on the MAX existing number INCLUDING soft-deleted rows — the unique
    // constraint on sheetNumber spans all rows, so a count()-of-non-deleted approach collides
    // after a soft-delete (count drops but the number is still taken). Match the trailing digits
    // so it stays correct regardless of the prefix/format.
    const rows = await this.repo.raw(
      `SELECT COALESCE(MAX(CAST(substring("sheetNumber" from '\\d+$') AS INTEGER)), 0) AS maxseq
       FROM payment_sheets WHERE "financialYear" = $1`,
      [financialYear],
      em,
    );
    const seq = String(Number(rows?.[0]?.maxseq ?? 0) + 1).padStart(4, '0');
    return `${PAYMENT_SHEET_DEFAULTS.SHEET_NUMBER_PREFIX}/${financialYear}/${seq}`;
  }

  // ─────────────────────────── verification helpers ───────────────────────────

  private stageIndex(flow: ApprovalStageConfig[], stage: string | null): number {
    return flow.findIndex((s) => s.stage === stage);
  }

  /** True if the item is verified by a stage LATER than the actor's current stage. */
  private async isEditLocked(
    itemId: string,
    currentStage: string | null,
    flow: ApprovalStageConfig[],
    em?: EntityManager,
  ): Promise<boolean> {
    const actorIdx = this.stageIndex(flow, currentStage);
    if (actorIdx < 0) return false;
    const rows = await this.repo.findVerifications({ where: { itemId } }, em);
    return rows.some((v) => {
      const vIdx = this.stageIndex(flow, v.stage);
      return vIdx > actorIdx;
    });
  }

  private async assertNotEditLocked(
    itemId: string,
    currentStage: string | null,
    flow: ApprovalStageConfig[],
    em?: EntityManager,
  ) {
    if (await this.isEditLocked(itemId, currentStage, flow, em)) {
      throw new ForbiddenException(PAYMENT_SHEET_ERRORS.EDIT_LOCKED_VERIFIED);
    }
  }

  /** Idempotently record a verification row for (item, stage). */
  private async upsertVerification(
    item: PaymentSheetItemEntity,
    stage: string,
    userId: string,
    em: EntityManager,
  ): Promise<boolean> {
    const existing = await this.repo.findVerification({ where: { itemId: item.id, stage } }, em);
    if (existing) return false;
    await this.repo.createVerification(
      {
        itemId: item.id,
        paymentSheetId: item.paymentSheetId,
        stage,
        verifiedBy: userId,
        createdBy: userId,
      },
      em,
    );
    return true;
  }

  /** After a reviewer edits a line, their edit counts as their own verification (Q3). */
  private async autoVerifyOnEdit(
    item: PaymentSheetItemEntity,
    sheet: PaymentSheetEntity,
    flow: ApprovalStageConfig[],
    user: ActingUser,
    em: EntityManager,
  ) {
    const cfg = this.stageConfig(flow, sheet.currentStage);
    if (cfg?.verifyItems && sheet.currentStage) {
      await this.upsertVerification(item, sheet.currentStage, user.id, em);
    }
  }

  // ─────────────────────────── live pending recompute ───────────────────────────

  /**
   * An expense/fuel line raised while the balance was <= 0. Its amount is an advance, not a share of
   * pending, so the pending checks do not apply. Read from pendingSnapshot rather than the live
   * balance, which can turn positive before the line is paid. Other lines always snapshot > 0, and
   * sync-to-latest never rewrites an advance line's snapshot.
   */
  private isAdvanceLine(item: PaymentSheetItemEntity): boolean {
    return (
      (item.sourceType === PaymentSourceType.EXPENSE ||
        item.sourceType === PaymentSourceType.FUEL_EXPENSE) &&
      Number(item.pendingSnapshot) <= 0
    );
  }

  /** Employee expense/fuel lines may be paid above their pending; the excess goes out as advance. */
  private allowsExcessOverPending(item: PaymentSheetItemEntity): boolean {
    return (
      item.beneficiaryType === BeneficiaryType.USER &&
      (item.sourceType === PaymentSourceType.EXPENSE ||
        item.sourceType === PaymentSourceType.FUEL_EXPENSE)
    );
  }

  /**
   * The part of the line that must still be backed by live pending. On an employee line only the
   * share up to pendingSnapshot settles dues; anything above it is advance and needs no backing.
   */
  /** States the pending amount, so the user can see the most a line may carry. */
  private exceedsPendingMessage(pending: number, requested: number): string {
    return PAYMENT_SHEET_ERRORS.AMOUNT_EXCEEDS_PENDING.replace(
      /\{pending\}/g,
      formatInr(Math.max(0, pending)),
    ).replace('{requested}', formatInr(requested));
  }

  private pendingBackedAmount(item: PaymentSheetItemEntity, amount: number): number {
    if (this.isAdvanceLine(item)) return 0;
    if (this.allowsExcessOverPending(item)) {
      return Math.min(amount, Number(item.pendingSnapshot));
    }
    return amount;
  }

  /** Amount above pendingSnapshot on an employee settlement line (0 when none). */
  private excessOverPending(item: PaymentSheetItemEntity, amount: number): number {
    if (this.isAdvanceLine(item) || !this.allowsExcessOverPending(item)) return 0;
    return Math.max(0, Number((amount - Number(item.pendingSnapshot)).toFixed(2)));
  }

  /**
   * True when dues this employee line was meant to clear were settled elsewhere since it was added.
   * Paying it then hands out an advance, so the accountant has to confirm it.
   */
  private needsAdvanceConfirm(item: PaymentSheetItemEntity, balance: number): boolean {
    if (!this.allowsExcessOverPending(item)) return false;
    const backed = this.pendingBackedAmount(item, Number(item.currentAmount));
    return backed > Math.max(0, balance) + 0.01;
  }

  /**
   * Checks the confirmation for needsAdvanceConfirm(). It is tied to the balance the user saw, so a
   * payment made in between is not silently added to. A line whose earlier attempt reached the
   * ledger but not the sheet looks the same here, and must not be paid twice.
   */
  private async assertAdvanceConfirmed(
    item: PaymentSheetItemEntity,
    sheetNumber: string,
    balance: number,
    confirmedBalance?: number,
  ) {
    const table = item.sourceType === PaymentSourceType.EXPENSE ? 'expenses' : 'fuel_expenses';
    const { query, params } = sheetSettlementEntryQuery(table, item.userId as string, sheetNumber);
    const existing = await this.repo.raw(query, params);
    if (existing?.length) {
      throw new BadRequestException(
        PAYMENT_SHEET_ERRORS.ALREADY_IN_LEDGER.replace('{sheet}', sheetNumber),
      );
    }
    if (confirmedBalance == null || Math.abs(confirmedBalance - balance) > 0.01) {
      throw new BadRequestException(
        PAYMENT_SHEET_ERRORS.ADVANCE_CONFIRM_REQUIRED.replace(
          '{pending}',
          formatInr(Math.max(0, balance)),
        ).replace('{amount}', formatInr(Number(item.currentAmount))),
      );
    }
  }

  /**
   * Today's balance (negative = advance held) of each unpaid employee line, by item id. A paid line
   * keeps the balance stamped on it at payment; a rejected line keeps the one it was added at.
   */
  private async liveBalances(items: PaymentSheetItemEntity[]): Promise<Map<string, number>> {
    const open = items.filter(
      (i) =>
        this.allowsExcessOverPending(i) &&
        (i.itemStatus === PaymentSheetItemStatus.PENDING ||
          i.itemStatus === PaymentSheetItemStatus.HOLD),
    );
    const load = async (
      sourceType: PaymentSourceType,
      build: typeof usersExpensePendingQuery,
    ): Promise<Array<[string, number]>> => {
      const lines = open.filter((i) => i.sourceType === sourceType);
      if (!lines.length) return [];
      const { query, params } = build([...new Set(lines.map((i) => i.userId as string))]);
      const rows = await this.repo.raw(query, params);
      const byUser = new Map<string, number>(rows.map((r: any) => [r.userId, Number(r.pending)]));
      return lines.map((i) => [i.id, byUser.get(i.userId as string) ?? 0]);
    };
    const [expense, fuel] = await Promise.all([
      load(PaymentSourceType.EXPENSE, usersExpensePendingQuery),
      load(PaymentSourceType.FUEL_EXPENSE, usersFuelPendingQuery),
    ]);
    return new Map([...expense, ...fuel]);
  }

  /** Ledger text written on the settlement entry when a line is paid from a sheet. */
  private settlementDescription(sheetNumber: string, isAdvance: boolean, excess: number): string {
    if (isAdvance) return `Advance paid via Payment Sheet ${sheetNumber}`;
    if (excess > 0) {
      return `Settled via Payment Sheet ${sheetNumber} (includes advance of ${excess.toFixed(2)})`;
    }
    return `Settled via Payment Sheet ${sheetNumber}`;
  }

  private assertAdvanceAmountsSet(items: PaymentSheetItemEntity[]) {
    const hasUnsetAdvance = items.some(
      (i) =>
        i.itemStatus !== PaymentSheetItemStatus.REJECTED &&
        this.isAdvanceLine(i) &&
        Number(i.currentAmount) <= 0,
    );
    if (hasUnsetAdvance) {
      throw new BadRequestException(PAYMENT_SHEET_ERRORS.ADVANCE_AMOUNT_REQUIRED);
    }
  }

  private async computeLivePending(
    item: PaymentSheetItemEntity,
    em?: EntityManager,
  ): Promise<number> {
    if (item.sourceType === PaymentSourceType.EXPENSE && item.userId) {
      const { query, params } = userExpensePendingQuery(item.userId);
      const r = await this.repo.raw(query, params, em);
      return Math.max(0, Number(r?.[0]?.pending ?? 0));
    }
    if (item.sourceType === PaymentSourceType.FUEL_EXPENSE && item.userId) {
      const { query, params } = userFuelPendingQuery(item.userId);
      const r = await this.repo.raw(query, params, em);
      return Math.max(0, Number(r?.[0]?.pending ?? 0));
    }
    // A wallet top-up settles nothing, so there is no external figure to re-check against. Its own
    // amount is the ceiling — without this it would fall through to the vendor branch, find no
    // allocations, return 0, and every wallet line would fail to pay.
    if (item.sourceType === PaymentSourceType.PETRO_CARD_WALLET) {
      return Number(item.currentAmount);
    }
    // Vendor: Σ transferable of still-un-transferred, approved allocations.
    const allocations = await this.repo.findAllocations(
      { where: { itemId: item.id, deletedAt: IsNull() } },
      em,
    );
    if (!allocations.length) return 0;
    const ids = allocations.map((a) => a.bookPaymentId);
    const { query, params } = bookPaymentsTransferableQuery(ids);
    const rows = await this.repo.raw(query, params, em);
    return rows
      .filter((r: any) => r.hasTransfer === false && r.approvalStatus === 'APPROVED')
      .reduce((s: number, r: any) => s + Number(r.transferable), 0);
  }

  // ─────────────────────────── item building ───────────────────────────

  private async buildItem(
    sheetId: string,
    input: PaymentSheetItemInputDto,
    createdBy: string,
    em: EntityManager,
  ): Promise<{
    item: PaymentSheetItemEntity;
    allocations: Array<{ bookPaymentId: string; allocatedAmount: number }>;
  }> {
    if (input.beneficiaryType === BeneficiaryType.WALLET) {
      if (input.sourceType !== PaymentSourceType.PETRO_CARD_WALLET) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.WALLET_SOURCE_MISMATCH);
      }
      if (!input.rechargeId) {
        throw new BadRequestException(PETRO_CARD_WALLET_ERRORS.RECHARGE_ID_REQUIRED);
      }
      // The line is created first so the recharge has an id to be claimed by, then the claim runs
      // and fails the whole transaction if that recharge is not outstanding — which is also what
      // stops two sheets picking up the same top-up.
      const item = await this.repo.createItem(
        {
          paymentSheetId: sheetId,
          beneficiaryType: BeneficiaryType.WALLET,
          userId: null,
          vendorId: null,
          sourceType: PaymentSourceType.PETRO_CARD_WALLET,
          pendingSnapshot: 0,
          requestedAmount: 0,
          currentAmount: 0,
          // No beneficiary, so nothing to snapshot. The PDF renders this case by name instead.
          bankSnapshot: null,
          itemStatus: PaymentSheetItemStatus.PENDING,
          createdBy,
        },
        em,
      );

      // The amount comes from the recharge, never from the request body: the initiator picks what
      // was raised, so a line cannot quietly ask for more than the wallet was ever promised.
      const amount = await this.petroCardWalletService.claimForPaymentSheetItem(
        { rechargeId: input.rechargeId, paymentSheetItemId: item.id, updatedBy: createdBy },
        em,
      );
      await this.repo.updateItem(
        { id: item.id },
        { pendingSnapshot: amount, requestedAmount: amount, currentAmount: amount },
        em,
      );
      item.pendingSnapshot = amount;
      item.requestedAmount = amount;
      item.currentAmount = amount;

      return { item, allocations: [] };
    }

    if (input.beneficiaryType === BeneficiaryType.VENDOR) {
      if (input.sourceType !== PaymentSourceType.VENDOR_PAYMENT) {
        throw new BadRequestException('Vendor items must use sourceType VENDOR_PAYMENT');
      }
      const ids = input.bookPaymentIds ?? [];
      if (!ids.length) throw new BadRequestException('bookPaymentIds required for a vendor item');

      const { query, params } = bookPaymentsTransferableQuery(ids);
      const rows = await this.repo.raw(query, params, em);
      if (rows.length !== ids.length) {
        throw new BadRequestException('One or more book payments not found');
      }
      let pending = 0;
      const allocations: Array<{ bookPaymentId: string; allocatedAmount: number }> = [];
      for (const r of rows) {
        if (r.vendorId !== input.vendorId) {
          throw new BadRequestException('A book payment does not belong to this vendor');
        }
        if (r.approvalStatus !== 'APPROVED' || r.hasTransfer !== false) {
          throw new BadRequestException(
            'A book payment is not eligible (must be approved & un-transferred)',
          );
        }
        const transferable = Number(r.transferable);
        pending += transferable;
        allocations.push({ bookPaymentId: r.bookPaymentId, allocatedAmount: transferable });
      }
      // Vendor amount is allocation-based and DERIVED from the selected book payments.
      // requestedAmount is optional for vendors; if the client sends it, treat it as a
      // checksum and reject a mismatch (catches stale UI).
      if (input.requestedAmount !== undefined && input.requestedAmount !== null) {
        if (Math.abs(Number(input.requestedAmount) - pending) > 0.01) {
          throw new BadRequestException(
            `Vendor amount must equal the sum of selected book payments (${pending.toFixed(2)})`,
          );
        }
      }
      if (pending <= 0) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.AMOUNT_MUST_BE_POSITIVE);
      }
      const requested = pending;
      const bank = await this.repo.raw(
        `SELECT "accountHolderName", "bankName", "accountNumber", "ifscCode" FROM "vendors" WHERE id = $1`,
        [input.vendorId],
        em,
      );
      const item = await this.repo.createItem(
        {
          paymentSheetId: sheetId,
          beneficiaryType: BeneficiaryType.VENDOR,
          vendorId: input.vendorId,
          userId: null,
          sourceType: PaymentSourceType.VENDOR_PAYMENT,
          pendingSnapshot: pending,
          requestedAmount: requested,
          currentAmount: requested,
          bankSnapshot: bank?.[0]
            ? {
                accountHolderName: bank[0].accountHolderName ?? null,
                bankName: bank[0].bankName ?? null,
                accountNumber: bank[0].accountNumber ?? null,
                ifscCode: bank[0].ifscCode ?? null,
              }
            : null,
          itemStatus: PaymentSheetItemStatus.PENDING,
          createdBy,
        },
        em,
      );
      return { item, allocations };
    }

    // USER item (expense / fuel)
    if (!input.userId) throw new BadRequestException('userId required for a user item');
    if (
      input.sourceType !== PaymentSourceType.EXPENSE &&
      input.sourceType !== PaymentSourceType.FUEL_EXPENSE
    ) {
      throw new BadRequestException('User items must use EXPENSE or FUEL_EXPENSE');
    }
    const requested = Number(input.requestedAmount);
    const pendingQuery =
      input.sourceType === PaymentSourceType.EXPENSE
        ? userExpensePendingQuery(input.userId)
        : userFuelPendingQuery(input.userId);
    const pr = await this.repo.raw(pendingQuery.query, pendingQuery.params, em);
    const pending = Number(pr?.[0]?.pending ?? 0);
    // Derived here, never taken from the client, so a line with money still due stays capped. An
    // advance line may start at 0: its amount is set by editing the line, and the forward checks
    // stop it leaving a stage without one.
    const isAdvance = pending <= 0;
    if (!isAdvance) {
      if (!(requested > 0)) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.AMOUNT_MUST_BE_POSITIVE);
      }
      if (requested > pending + 0.01) {
        throw new BadRequestException(this.exceedsPendingMessage(pending, requested));
      }
    }
    const bank = await this.repo.raw(
      `SELECT "bankHolderName", "bankName", "accountNumber", "ifscCode" FROM "users" WHERE id = $1`,
      [input.userId],
      em,
    );
    const item = await this.repo.createItem(
      {
        paymentSheetId: sheetId,
        beneficiaryType: BeneficiaryType.USER,
        userId: input.userId,
        vendorId: null,
        sourceType: input.sourceType,
        pendingSnapshot: pending,
        requestedAmount: requested,
        currentAmount: requested,
        bankSnapshot: bank?.[0]
          ? {
              accountHolderName: bank[0].bankHolderName ?? null,
              bankName: bank[0].bankName ?? null,
              accountNumber: bank[0].accountNumber ?? null,
              ifscCode: bank[0].ifscCode ?? null,
            }
          : null,
        itemStatus: PaymentSheetItemStatus.PENDING,
        createdBy,
      },
      em,
    );
    return { item, allocations: [] };
  }

  private async persistAllocations(
    itemId: string,
    allocations: Array<{ bookPaymentId: string; allocatedAmount: number }>,
    createdBy: string,
    em: EntityManager,
  ) {
    for (const a of allocations) {
      await this.repo.createAllocation(
        { itemId, bookPaymentId: a.bookPaymentId, allocatedAmount: a.allocatedAmount, createdBy },
        em,
      );
    }
  }

  /**
   * Vendor lines are one-per-book-payment, so a vendor may appear multiple times on a sheet;
   * uniqueness is per book payment. User lines remain unique per (userId + sourceType).
   */
  private assertNoDuplicate(
    existing: PaymentSheetItemEntity[],
    input: PaymentSheetItemInputDto,
    seenBookPayments: Set<string>,
  ) {
    if (input.beneficiaryType === BeneficiaryType.VENDOR) {
      const bpId = input.bookPaymentIds?.[0];
      if (bpId && seenBookPayments.has(bpId)) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.DUPLICATE_BOOK_PAYMENT);
      }
      return;
    }
    // Wallet lines have no beneficiary, so the userId check below would read null === null and
    // reject a second top-up on the same sheet. Several are legitimate — there is nothing to
    // double-pay, each line is its own decision.
    if (input.beneficiaryType === BeneficiaryType.WALLET) return;
    const dup = existing.find(
      (i) => i.sourceType === input.sourceType && i.userId === input.userId,
    );
    if (dup) throw new BadRequestException(PAYMENT_SHEET_ERRORS.DUPLICATE_BENEFICIARY);
  }

  /** One book payment per vendor line: split a multi-book-payment vendor input into N inputs. */
  private expandVendorInputs(input: PaymentSheetItemInputDto): PaymentSheetItemInputDto[] {
    if (
      input.beneficiaryType !== BeneficiaryType.VENDOR ||
      (input.bookPaymentIds?.length ?? 0) <= 1
    ) {
      return [input];
    }
    return input.bookPaymentIds!.map((bpId) => ({
      ...input,
      bookPaymentIds: [bpId],
      requestedAmount: undefined, // per-line amount is derived from the single book payment
    }));
  }

  /**
   * Expand vendor inputs (one book payment per line), dedupe (user by userId+source, vendor by
   * book payment), then build + persist each line. Shared by create() and addItems().
   */
  private async buildAndPersistItems(
    sheetId: string,
    inputs: PaymentSheetItemInputDto[],
    existing: PaymentSheetItemEntity[],
    stage: string | null,
    userId: string,
    em: EntityManager,
  ) {
    const seen: PaymentSheetItemEntity[] = [...existing];
    const existingItemIds = existing.map((i) => i.id);
    const seenBookPayments = new Set<string>(
      existingItemIds.length
        ? (
            await this.repo.findAllocations({
              where: { itemId: In(existingItemIds), deletedAt: IsNull() },
            })
          ).map((a) => a.bookPaymentId)
        : [],
    );

    for (const raw of inputs) {
      for (const input of this.expandVendorInputs(raw)) {
        this.assertNoDuplicate(seen, input, seenBookPayments);
        const { item, allocations } = await this.buildItem(sheetId, input, userId, em);
        await this.persistAllocations(item.id, allocations, userId, em);
        await this.addHistory(item, ItemHistoryAction.ITEM_ADDED, stage, userId, em, {
          // An advance line's amount is still a 0 placeholder, so log the balance it was added at.
          newAmount: this.isAdvanceLine(item)
            ? Number(item.pendingSnapshot)
            : Number(item.requestedAmount),
        });
        allocations.forEach((a) => seenBookPayments.add(a.bookPaymentId));
        seen.push(item);
      }
    }
  }

  private async recomputeTotals(sheetId: string, em: EntityManager) {
    const items = await this.repo.findItems(
      { where: { paymentSheetId: sheetId, deletedAt: IsNull() } },
      em,
    );
    const live = items.filter((i) => i.itemStatus !== PaymentSheetItemStatus.REJECTED);
    const totalRequested = live.reduce((s, i) => s + Number(i.requestedAmount), 0);
    const totalCurrent = live.reduce((s, i) => s + Number(i.currentAmount), 0);
    const totalPaid = items.reduce((s, i) => s + Number(i.paidAmount ?? 0), 0);
    await this.repo.updateSheet(
      { id: sheetId },
      {
        totalRequestedAmount: totalRequested,
        totalCurrentAmount: totalCurrent,
        totalPaidAmount: totalPaid,
      },
      em,
    );
  }

  private async addHistory(
    item: PaymentSheetItemEntity,
    action: ItemHistoryAction,
    stage: string | null,
    changedBy: string,
    em: EntityManager,
    opts: {
      previousAmount?: number | null;
      newAmount?: number | null;
      reason?: string | null;
    } = {},
  ) {
    await this.repo.addHistory(
      {
        itemId: item.id,
        paymentSheetId: item.paymentSheetId,
        stage,
        action,
        previousAmount: opts.previousAmount ?? null,
        newAmount: opts.newAmount ?? null,
        reason: opts.reason ?? null,
        createdBy: changedBy,
      },
      em,
    );
  }

  private async addStageLog(
    sheet: PaymentSheetEntity,
    action: StageAction,
    toStage: string | null,
    user: ActingUser,
    remarks: string | null,
    em: EntityManager,
  ) {
    await this.repo.addStageLog(
      {
        paymentSheetId: sheet.id,
        fromStage: sheet.currentStage,
        toStage,
        action,
        actedBy: user.id,
        actedRole: user.activeRole,
        remarks,
        createdBy: user.id,
      },
      em,
    );
  }

  // ─────────────────────────── create / read / meta ───────────────────────────

  async create(dto: CreatePaymentSheetDto, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const financialYear = getFinancialYear(new Date());
      const sheetNumber = await this.generateSheetNumber(financialYear, em);
      const sheet = await this.repo.createSheet(
        {
          sheetNumber,
          title: dto.title ?? null,
          remarks: dto.remarks ?? null,
          financialYear,
          status: PaymentSheetStatus.DRAFT,
          currentStage: PaymentSheetStage.INITIATION,
          createdBy: user.id,
        },
        em,
      );

      await this.buildAndPersistItems(
        sheet.id,
        dto.items,
        [],
        PaymentSheetStage.INITIATION,
        user.id,
        em,
      );

      await this.recomputeTotals(sheet.id, em);
      return { message: PAYMENT_SHEET_RESPONSES.CREATED, id: sheet.id, sheetNumber };
    });
  }

  async findAll(query: QueryPaymentSheetDto) {
    const {
      page = 1,
      pageSize,
      sortOrder = SortOrder.DESC,
      status,
      currentStage,
      financialYear,
      paidFromAccountId,
      paidFromAccountName,
      hasPaidFromAccount,
    } = query;
    const where: any = { deletedAt: IsNull() };
    if (status) where.status = status;
    if (currentStage) where.currentStage = currentStage;
    if (financialYear) where.financialYear = financialYear;

    // Status/stage stats ignore the status & currentStage filters (Option A) but respect
    // financialYear + paidFromAccount scoping. matchedSheetIds is set when those filters apply.
    let matchedSheetIds: string[] | null = null;
    const zeroStats = {
      draft: 0,
      hrReview: 0,
      adminReview: 0,
      processing: 0,
      completed: 0,
      returned: 0,
      rejected: 0,
      cancelled: 0,
      total: 0,
    };

    // paidFromAccountId/Name/hasPaidFromAccount live on payment_sheet_items, not the sheet
    // header — resolve to matching sheet ids first (sheets with at least one matching line).
    if (paidFromAccountId || paidFromAccountName || hasPaidFromAccount !== undefined) {
      const conditions: string[] = ['i."deletedAt" IS NULL'];
      const params: any[] = [];
      if (paidFromAccountId) {
        params.push(paidFromAccountId);
        conditions.push(`i."paidFromAccountId" = $${params.length}`);
      }
      if (paidFromAccountName) {
        params.push(`%${paidFromAccountName}%`);
        conditions.push(`LOWER(cba."accountName") LIKE LOWER($${params.length})`);
      }
      if (hasPaidFromAccount === true) conditions.push(`i."paidFromAccountId" IS NOT NULL`);
      else if (hasPaidFromAccount === false) conditions.push(`i."paidFromAccountId" IS NULL`);

      const rows = await this.repo.raw(
        `
        SELECT DISTINCT i."paymentSheetId" AS id
        FROM "payment_sheet_items" i
        LEFT JOIN "company_bank_accounts" cba ON cba."id" = i."paidFromAccountId"
        WHERE ${conditions.join(' AND ')}
        `,
        params,
      );
      matchedSheetIds = rows.map((r: any) => r.id);
      if (!matchedSheetIds.length) return { records: [], totalRecords: 0, stats: zeroStats };
      where.id = In(matchedSheetIds);
    }

    // Option A stats: same dataset scoping (financialYear + paidFromAccount) but NOT the
    // status/currentStage filter, so the full status breakdown is always returned.
    const statsConds: string[] = ['"deletedAt" IS NULL'];
    const statsParams: any[] = [];
    if (financialYear) {
      statsParams.push(financialYear);
      statsConds.push(`"financialYear" = $${statsParams.length}`);
    }
    if (matchedSheetIds) {
      statsParams.push(matchedSheetIds);
      statsConds.push(`"id" = ANY($${statsParams.length})`);
    }
    const statsSql = `
      SELECT
        COUNT(*) FILTER (WHERE status = '${PaymentSheetStatus.DRAFT}') AS "draft",
        COUNT(*) FILTER (WHERE "currentStage" = '${PaymentSheetStage.HR_REVIEW}') AS "hrReview",
        COUNT(*) FILTER (WHERE "currentStage" = '${
          PaymentSheetStage.ADMIN_REVIEW
        }') AS "adminReview",
        COUNT(*) FILTER (WHERE "currentStage" = '${PaymentSheetStage.PROCESSING}') AS "processing",
        COUNT(*) FILTER (WHERE status = '${PaymentSheetStatus.COMPLETED}') AS "completed",
        COUNT(*) FILTER (WHERE status = '${PaymentSheetStatus.RETURNED}') AS "returned",
        COUNT(*) FILTER (WHERE status = '${PaymentSheetStatus.REJECTED}') AS "rejected",
        COUNT(*) FILTER (WHERE status = '${PaymentSheetStatus.CANCELLED}') AS "cancelled",
        COUNT(*) AS "total"
      FROM payment_sheets
      WHERE ${statsConds.join(' AND ')}
    `;

    const [records, totalRecords, statsRows] = await Promise.all([
      this.repo.findSheets({
        where,
        order: { createdAt: sortOrder as SortOrder },
        ...(pageSize !== undefined ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
      }),
      this.repo.countSheets({ where }),
      this.repo.raw(statsSql, statsParams),
    ]);
    const s = statsRows[0] ?? {};
    const stats = {
      draft: Number(s.draft ?? 0),
      hrReview: Number(s.hrReview ?? 0),
      adminReview: Number(s.adminReview ?? 0),
      processing: Number(s.processing ?? 0),
      completed: Number(s.completed ?? 0),
      returned: Number(s.returned ?? 0),
      rejected: Number(s.rejected ?? 0),
      cancelled: Number(s.cancelled ?? 0),
      total: Number(s.total ?? 0),
    };
    return { records, totalRecords, stats };
  }

  /**
   * Per-item settlement breakdown for GET :id, in front-of-house terms:
   *  - actualDueAmount: what's outstanding, independent of this sheet
   *  - payableAmount:   what this sheet line is paying out
   *  - remainingAmount: actualDueAmount − payableAmount, what stays due after this payment
   *
   * Vendor items: the per-invoice breakdown (with company/project/city/state) is nested
   * inside each `bookPaymentAllocations[].invoice`, mirroring the real chain
   * (vendor item → book payment → invoice); item-level amounts are the sum across them.
   * Expense/fuel items have no single invoice/site to attach that to, so they only
   * get the three summary amounts.
   */
  private buildSettlementBreakdown(
    item: PaymentSheetItemEntity,
    bpDetailMap: Map<string, any>,
    adviceMap: Map<string, any> = new Map(),
    liveBalance?: number,
  ) {
    if (item.beneficiaryType === BeneficiaryType.VENDOR) {
      // Real chain: vendor item → book payment (allocation) → invoice. So the invoice
      // detail is nested inside each book-payment allocation, not flattened onto the item.
      const bookPaymentAllocations = (item.bookPaymentAllocations ?? []).map((alloc) => {
        const row = bpDetailMap.get(alloc.bookPaymentId);
        const payableAmount = Number(alloc.allocatedAmount);
        let invoice: {
          invoiceId: string;
          invoiceNumber: string;
          invoiceDate: Date;
          actualDueAmount: number;
          payableAmount: number;
          remainingAmount: number;
          companyName: string;
          projectName: string;
          city: string;
          state: string;
        } | null = null;
        // An advance-backed line has no invoice at all, so the two blocks are mutually exclusive:
        // whichever one applies is filled and the other stays null. Nothing about the invoice
        // shape changes.
        let advance: {
          advancePaymentId: string;
          advanceNumber: string;
          advanceDate: Date;
          advanceAmount: number;
          settledAmount: number;
          payableAmount: number;
          poId: string | null;
          poNumber: string | null;
          companyName: string;
          projectName: string;
          city: string;
          state: string;
        } | null = null;

        if (row && row.invoiceId) {
          const netPayable = Number(row.invoiceNetPayableAmount);
          const bookedTotal = Number(row.invoiceBookedTotal);
          // A GST release pays the invoice's held GST in full — outside the invoice's net
          // payable and bookedTotal — so it is due exactly what it pays, with nothing left over.
          const isGstRelease = row.sourceType === 'GST_RELEASE';
          invoice = {
            invoiceId: row.invoiceId,
            invoiceNumber: row.invoiceNumber,
            invoiceDate: row.invoiceDate,
            actualDueAmount: isGstRelease
              ? payableAmount
              : netPayable - (bookedTotal - payableAmount),
            payableAmount,
            remainingAmount: isGstRelease ? 0 : Number(row.invoicePendingToBook),
            companyName: row.companyName,
            projectName: row.siteName,
            city: row.siteCity,
            state: row.siteState,
          };
        } else if (row && row.advancePaymentId) {
          advance = {
            advancePaymentId: row.advancePaymentId,
            advanceNumber: row.advanceNumber,
            advanceDate: row.advanceDate,
            advanceAmount: Number(row.advanceAmount),
            settledAmount: Number(row.advanceSettledAmount ?? 0),
            payableAmount,
            poId: row.poId ?? null,
            poNumber: row.poNumber ?? null,
            companyName: row.companyName,
            projectName: row.siteName,
            city: row.siteCity,
            state: row.siteState,
          };
        }
        const advice = alloc.bankTransferId ? adviceMap.get(alloc.bankTransferId) : null;
        return {
          id: alloc.id,
          bookPaymentId: alloc.bookPaymentId,
          allocatedAmount: payableAmount,
          bankTransferId: alloc.bankTransferId ?? null,
          // Tells the UI which of the two blocks below to read.
          sourceType: row?.sourceType ?? null,
          invoice,
          advance,
          paymentAdvice: advice
            ? {
                id: advice.id,
                referenceNumber: advice.referenceNumber,
                generatedAt: advice.generatedAt,
                pdfKey: advice.pdfKey ?? null,
              }
            : null,
        };
      });

      // Item-level "actual" is FIXED at sheet-creation time (pendingSnapshot) — it does not
      // re-read live figures, so it never drifts after a partial settlement.
      const payableTotal = bookPaymentAllocations.reduce(
        (s, a) => s + Number(a.allocatedAmount),
        0,
      );
      const actualDueAmount = Number(item.pendingSnapshot);
      return {
        bookPaymentAllocations,
        actualDueAmount,
        payableAmount: payableTotal,
        remainingAmount: Math.max(0, actualDueAmount - payableTotal),
      };
    }

    // An unpaid employee line shows today's balance, since dues may be cleared elsewhere before it is
    // paid. Once paid it shows the balance stamped at payment, so it stays put afterwards
    // (e.g. was 100, paid 70 → remaining shows 30, actual stays 100).
    const actualDueAmount = liveBalance ?? Number(item.pendingSnapshot);
    const payableAmount = Number(item.currentAmount);
    return {
      actualDueAmount,
      payableAmount,
      remainingAmount: Math.max(0, actualDueAmount - payableAmount),
    };
  }

  async findOne(id: string) {
    const sheet = await this.repo.findSheet({ where: { id, deletedAt: IsNull() } });
    if (!sheet) throw new NotFoundException(PAYMENT_SHEET_ERRORS.NOT_FOUND);
    const items = await this.repo.findItems({
      where: { paymentSheetId: id, deletedAt: IsNull() },
      relations: ['bookPaymentAllocations', 'paidFromAccount'],
      order: { createdAt: 'ASC' },
    });
    const stageLogs = await this.repo.findStageLogs({
      where: { paymentSheetId: id },
      order: { createdAt: 'ASC' },
    });
    const history = await this.repo.findHistory({
      where: { paymentSheetId: id },
      order: { createdAt: 'ASC' },
    });

    // Per-item verification rows (grouped by item) + who verified.
    const verifications = await this.repo.findVerifications({ where: { paymentSheetId: id } });
    const verByItem = new Map<string, typeof verifications>();
    for (const v of verifications) {
      const arr = verByItem.get(v.itemId) ?? [];
      arr.push(v);
      verByItem.set(v.itemId, arr);
    }

    // Enrich each item with beneficiary + verifier identities (single batched user fetch).
    const userIds = [
      ...new Set(
        [
          ...items.filter((i) => i.userId).map((i) => i.userId as string),
          ...items.filter((i) => i.rejectedBy).map((i) => i.rejectedBy as string),
          ...items.filter((i) => i.paidBy).map((i) => i.paidBy as string),
          ...verifications.map((v) => v.verifiedBy),
          sheet.createdBy, // who created the sheet
          ...history.map((h) => h.createdBy), // who made each item-history change
          ...stageLogs.map((s) => s.createdBy), // who performed each stage transition
        ].filter((x): x is string => !!x),
      ),
    ];
    const vendorIds = [...new Set(items.filter((i) => i.vendorId).map((i) => i.vendorId))];

    // Settlement breakdown inputs: book-payment/invoice detail for vendor items,
    // batched live-pending for expense/fuel items.
    const bookPaymentIds = [
      ...new Set(
        items
          .filter((i) => i.beneficiaryType === BeneficiaryType.VENDOR)
          .flatMap((i) => (i.bookPaymentAllocations ?? []).map((a) => a.bookPaymentId)),
      ),
    ];
    // Bank transfers behind disbursed vendor allocations → their auto-generated payment advices.
    const bankTransferIds = [
      ...new Set(
        items
          .filter((i) => i.beneficiaryType === BeneficiaryType.VENDOR)
          .flatMap((i) =>
            (i.bookPaymentAllocations ?? [])
              .map((a) => a.bankTransferId)
              .filter((x): x is string => !!x),
          ),
      ),
    ];
    const [userRows, vendorRows, bpDetailRows, adviceRows, btUtrRows] = await Promise.all([
      userIds.length
        ? this.repo.raw(
            `SELECT id, "firstName", "lastName", "email", "employeeId" FROM users WHERE id = ANY($1)`,
            [userIds],
          )
        : Promise.resolve([]),
      vendorIds.length
        ? this.repo.raw(
            `SELECT id, name, email, "contactNumber", city, state FROM vendors WHERE id = ANY($1)`,
            [vendorIds],
          )
        : Promise.resolve([]),
      bookPaymentIds.length
        ? (() => {
            const q = bookPaymentInvoiceDetailQuery(bookPaymentIds);
            return this.repo.raw(q.query, q.params);
          })()
        : Promise.resolve([]),
      bankTransferIds.length
        ? this.repo.raw(
            `SELECT id, "bankTransferId", "referenceNumber", "generatedAt", "pdfKey"
               FROM payment_advices WHERE "bankTransferId" = ANY($1) AND "deletedAt" IS NULL`,
            [bankTransferIds],
          )
        : Promise.resolve([]),
      bankTransferIds.length
        ? this.repo.raw(
            `SELECT id, "utrNumber" FROM bank_transfers WHERE id = ANY($1) AND "deletedAt" IS NULL`,
            [bankTransferIds],
          )
        : Promise.resolve([]),
    ]);
    const userMap = new Map<string, any>(userRows.map((u: any) => [u.id, u]));
    const vendorMap = new Map<string, any>(vendorRows.map((v: any) => [v.id, v]));
    const bpDetailMap = new Map<string, any>(bpDetailRows.map((r: any) => [r.bookPaymentId, r]));
    // bankTransferId → payment advice (1:1). Attached per vendor allocation in the breakdown.
    const adviceMap = new Map<string, any>(adviceRows.map((r: any) => [r.bankTransferId, r]));
    // bankTransferId → UTR (source of truth for vendor lines; used to fill lines paid before
    // utrNumber was copied onto the item).
    const btUtrMap = new Map<string, string>(
      btUtrRows.filter((r: any) => r.utrNumber).map((r: any) => [r.id, r.utrNumber]),
    );
    const nameOf = (uid: string) => {
      const u = userMap.get(uid);
      return u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : null;
    };
    // Compact actor object for createdBy fields (sheet / history / stage logs).
    const userObj = (uid: string | null | undefined) => {
      const u = uid ? userMap.get(uid) : null;
      return u
        ? {
            id: u.id,
            firstName: u.firstName,
            lastName: u.lastName,
            email: u.email ?? null,
            employeeId: u.employeeId ?? null,
          }
        : null;
    };

    const flow = await this.getApprovalFlow();
    const currentStage = sheet.currentStage;

    const liveBalances = await this.liveBalances(items);

    const enrichedItems = items.map((i) => {
      const liveBalance = liveBalances.get(i.id);
      const u = i.userId ? userMap.get(i.userId) : null;
      const v = i.vendorId ? vendorMap.get(i.vendorId) : null;
      const vers = (verByItem.get(i.id) ?? []).map((row) => ({
        stage: row.stage,
        verifiedBy: row.verifiedBy,
        verifiedByName: nameOf(row.verifiedBy),
        verifiedAt: row.verifiedAt,
      }));
      const verifiedStages = vers.map((x) => x.stage);
      return {
        ...i,
        isAdvance: this.isAdvanceLine(i),
        advanceConfirmRequired:
          liveBalance !== undefined && this.needsAdvanceConfirm(i, liveBalance),
        user: u
          ? {
              id: u.id,
              firstName: u.firstName,
              lastName: u.lastName,
              fullName: [u.firstName, u.lastName].filter(Boolean).join(' '),
              email: u.email ?? null,
              employeeId: u.employeeId ?? null,
            }
          : null,
        vendor: v
          ? {
              id: v.id,
              name: v.name,
              email: v.email ?? null,
              contactNumber: v.contactNumber ?? null,
              city: v.city ?? null,
              state: v.state ?? null,
            }
          : null,
        verifications: vers,
        verifiedStages,
        isVerifiedForCurrentStage: currentStage ? verifiedStages.includes(currentStage) : false,
        rejectDetail: i.rejectStage
          ? {
              stage: i.rejectStage,
              rejectedBy: (() => {
                const rj = i.rejectedBy ? userMap.get(i.rejectedBy) : null;
                return rj
                  ? {
                      id: rj.id,
                      firstName: rj.firstName,
                      lastName: rj.lastName,
                      email: rj.email ?? null,
                      employeeId: rj.employeeId ?? null,
                    }
                  : null;
              })(),
              rejectedAt: i.rejectedAt,
              reason: i.rejectReason,
            }
          : null,
        paidFromAccount: i.paidFromAccount
          ? {
              id: i.paidFromAccount.id,
              accountName: i.paidFromAccount.accountName,
              accountHolderName: i.paidFromAccount.accountHolderName,
              bankName: i.paidFromAccount.bankName,
              accountNumber: i.paidFromAccount.accountNumber,
              ifscCode: i.paidFromAccount.ifscCode,
              branchName: i.paidFromAccount.branchName ?? null,
            }
          : null,
        // Vendor UTR = the bank transfer's UTR (source of truth); fills lines that were paid
        // before the UTR was copied onto the item. Expense/fuel keep the stored copy.
        utrNumber:
          i.beneficiaryType === BeneficiaryType.VENDOR
            ? (i.bookPaymentAllocations ?? [])
                .map((a: any) => (a.bankTransferId ? btUtrMap.get(a.bankTransferId) : null))
                .filter(Boolean)
                .join(', ') ||
              i.utrNumber ||
              null
            : i.utrNumber ?? null,
        paidByUser: userObj(i.paidBy), // accountant who marked this item PAID
        ...this.buildSettlementBreakdown(i, bpDetailMap, adviceMap, liveBalance),
      };
    });

    // Per-current-stage verification summary (only when the current stage verifies).
    let verificationSummary: {
      stage: string;
      verified: number;
      total: number;
      allVerified: boolean;
    } | null = null;
    const currentCfg = this.stageConfig(flow, currentStage);
    if (currentCfg?.verifyItems && currentStage) {
      const active = items.filter((i) => i.itemStatus !== PaymentSheetItemStatus.REJECTED);
      const verified = active.filter((i) =>
        (verByItem.get(i.id) ?? []).some((row) => row.stage === currentStage),
      ).length;
      verificationSummary = {
        stage: currentStage,
        verified,
        total: active.length,
        allVerified: verified === active.length,
      };
    }

    const stageLogsEnriched = stageLogs.map((s) => ({ ...s, createdByUser: userObj(s.createdBy) }));
    const historyEnriched = history.map((h) => ({ ...h, createdByUser: userObj(h.createdBy) }));

    return {
      ...sheet,
      createdByUser: userObj(sheet.createdBy), // who created the payment sheet
      items: enrichedItems,
      stageLogs: stageLogsEnriched,
      history: historyEnriched,
      verificationSummary,
    };
  }

  private async loadEditableSheet(id: string, em: EntityManager) {
    const sheet = await this.repo.findSheetForUpdate(id, em);
    if (!sheet) throw new NotFoundException(PAYMENT_SHEET_ERRORS.NOT_FOUND);
    return sheet;
  }

  async updateMeta(id: string, dto: UpdatePaymentSheetDto, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      if (
        ![PaymentSheetStatus.DRAFT, PaymentSheetStatus.RETURNED].includes(
          sheet.status as PaymentSheetStatus,
        )
      ) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.NOT_DRAFT);
      }
      await this.repo.updateSheet(
        { id },
        {
          title: dto.title ?? sheet.title,
          remarks: dto.remarks ?? sheet.remarks,
          updatedBy: user.id,
        },
        em,
      );
      return { message: PAYMENT_SHEET_RESPONSES.UPDATED };
    });
  }

  // ─────────────────────────── item add / edit / remove ───────────────────────────

  async addItems(id: string, dto: AddPaymentSheetItemsDto, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);

      const isDraftInitiator =
        [PaymentSheetStatus.DRAFT, PaymentSheetStatus.RETURNED].includes(
          sheet.status as PaymentSheetStatus,
        ) && sheet.currentStage === PaymentSheetStage.INITIATION;
      if (!isDraftInitiator) {
        const cfg = this.assertStageAuthority(flow, sheet, user);
        if (!cfg.addRemove)
          throw new ForbiddenException(PAYMENT_SHEET_ERRORS.ADD_REMOVE_NOT_ALLOWED);
      }

      const existing = await this.repo.findItems(
        { where: { paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      await this.buildAndPersistItems(id, dto.items, existing, sheet.currentStage, user.id, em);
      await this.recomputeTotals(id, em);
      return { message: PAYMENT_SHEET_RESPONSES.ITEM_ADDED };
    });
  }

  async editItemAmount(id: string, itemId: string, dto: EditItemAmountDto, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);
      const cfg = this.assertStageAuthority(flow, sheet, user);

      if (cfg.amountEdit === 'none') {
        throw new ForbiddenException(PAYMENT_SHEET_ERRORS.AMOUNT_EDIT_NOT_ALLOWED);
      }

      const item = await this.repo.findItem(
        { where: { id: itemId, paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      if (!item) throw new NotFoundException(PAYMENT_SHEET_ERRORS.ITEM_NOT_FOUND);
      if (item.itemStatus === PaymentSheetItemStatus.REJECTED) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.ITEM_ALREADY_REJECTED);
      }

      // Edit-lock: an earlier stage cannot edit a line a later stage has verified.
      await this.assertNotEditLocked(itemId, sheet.currentStage, flow, em);

      if (item.beneficiaryType === BeneficiaryType.VENDOR) {
        throw new BadRequestException(
          'Vendor amounts are allocation-based; remove the line and re-add with fewer book payments to reduce.',
        );
      }

      const newAmount = Number(dto.amount);
      if (newAmount <= 0)
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.AMOUNT_MUST_BE_POSITIVE);
      const prev = Number(item.currentAmount);

      // Admin can add lines, so a 0 advance line can first get its amount at a decrease-only stage.
      const isFirstAdvanceAmount = this.isAdvanceLine(item) && prev <= 0;
      if (cfg.amountEdit === 'decrease-only' && !isFirstAdvanceAmount) {
        if (newAmount > prev + 0.01) {
          throw new BadRequestException(
            PAYMENT_SHEET_ERRORS.AMOUNT_INCREASE_NOT_ALLOWED.replace(
              /\{current\}/g,
              formatInr(prev),
            ).replace('{requested}', formatInr(newAmount)),
          );
        }
        if (!dto.reason || !dto.reason.trim()) {
          throw new BadRequestException(PAYMENT_SHEET_ERRORS.REASON_REQUIRED);
        }
      }

      // The pending-backed part may never exceed live pending. An advance — a 0-balance line, or
      // the excess above pending on an employee line — is not backed by pending, so it has no cap.
      const backed = this.pendingBackedAmount(item, newAmount);
      if (backed > 0) {
        const livePending = await this.computeLivePending(item, em);
        if (backed > livePending + 0.01) {
          throw new BadRequestException(this.exceedsPendingMessage(livePending, newAmount));
        }
      }

      await this.repo.updateItem(
        { id: itemId },
        { currentAmount: newAmount, updatedBy: user.id },
        em,
      );
      await this.addHistory(item, ItemHistoryAction.AMOUNT_EDIT, sheet.currentStage, user.id, em, {
        // An advance line's 0 is only a placeholder, so its first edit starts from the balance.
        previousAmount: isFirstAdvanceAmount ? Number(item.pendingSnapshot) : prev,
        newAmount,
        reason: dto.reason ?? null,
      });
      // Prior-stage verifications are PRESERVED as the sheet advances (lead decision):
      // a later-stage edit does not wipe an earlier stage's sign-off. The editing
      // reviewer's own edit still counts as their verification for their stage.
      // (Safe here because HR_REVIEW and ADMIN_REVIEW are decrease-only, so a later edit can never
      // exceed what an earlier stage already approved.)
      await this.autoVerifyOnEdit(item, sheet, flow, user, em);
      await this.recomputeTotals(id, em);
      return { message: PAYMENT_SHEET_RESPONSES.ITEM_UPDATED };
    });
  }

  async removeItem(id: string, itemId: string, dto: StageActionDto, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);

      const isDraftInitiator =
        [PaymentSheetStatus.DRAFT, PaymentSheetStatus.RETURNED].includes(
          sheet.status as PaymentSheetStatus,
        ) && sheet.currentStage === PaymentSheetStage.INITIATION;
      if (!isDraftInitiator) {
        const cfg = this.assertStageAuthority(flow, sheet, user);
        if (!cfg.addRemove)
          throw new ForbiddenException(PAYMENT_SHEET_ERRORS.ADD_REMOVE_NOT_ALLOWED);
        if (!dto.reason || !dto.reason.trim()) {
          throw new BadRequestException(PAYMENT_SHEET_ERRORS.REASON_REQUIRED);
        }
      }

      const item = await this.repo.findItem(
        { where: { id: itemId, paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      if (!item) throw new NotFoundException(PAYMENT_SHEET_ERRORS.ITEM_NOT_FOUND);
      if (item.itemStatus === PaymentSheetItemStatus.REJECTED) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.ITEM_ALREADY_REJECTED);
      }

      // Edit-lock: an earlier stage cannot remove a line a later stage has verified.
      await this.assertNotEditLocked(itemId, sheet.currentStage, flow, em);

      await this.addHistory(item, ItemHistoryAction.ITEM_REMOVED, sheet.currentStage, user.id, em, {
        previousAmount: Number(item.currentAmount),
        reason: dto.reason ?? null,
      });
      await this.repo.softDeleteItem({ id: itemId }, em);
      await this.recomputeTotals(id, em);
      return { message: PAYMENT_SHEET_RESPONSES.ITEM_REMOVED };
    });
  }

  // ─────────────────────────── item verification (review stages) ───────────────────────────

  private assertVerifyStage(cfg: ApprovalStageConfig, currentStage: string | null): string {
    if (!cfg.verifyItems || !currentStage) {
      throw new BadRequestException(PAYMENT_SHEET_ERRORS.NOT_A_VERIFY_STAGE);
    }
    return currentStage;
  }

  /**
   * Verify lines at the current review stage. Pass `itemIds` to verify specific lines, or
   * omit them to verify every active line. Idempotent — already-verified lines are skipped.
   */
  async verifyItems(id: string, dto: VerifyItemsDto, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);
      const cfg = this.assertStageAuthority(flow, sheet, user);
      const stage = this.assertVerifyStage(cfg, sheet.currentStage);

      const items = await this.repo.findItems(
        { where: { paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      const active = items.filter((i) => i.itemStatus !== PaymentSheetItemStatus.REJECTED);

      let targets = active;
      if (dto.itemIds?.length) {
        const byId = new Map(active.map((i) => [i.id, i]));
        const invalid = dto.itemIds.filter((x) => !byId.has(x));
        if (invalid.length) {
          throw new BadRequestException(
            `Items not on this sheet (or rejected): ${invalid.join(', ')}`,
          );
        }
        targets = dto.itemIds.map((x) => byId.get(x)!);
      }

      let verifiedCount = 0;
      for (const item of targets) {
        const created = await this.upsertVerification(item, stage, user.id, em);
        if (created) {
          verifiedCount++;
          await this.addHistory(item, ItemHistoryAction.VERIFIED, stage, user.id, em, {});
        }
      }
      return { message: PAYMENT_SHEET_RESPONSES.ITEM_VERIFIED, verifiedCount };
    });
  }

  /** Remove the current stage's verification from the listed lines. */
  async unverifyItems(id: string, dto: UnverifyItemsDto, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);
      const cfg = this.assertStageAuthority(flow, sheet, user);
      const stage = this.assertVerifyStage(cfg, sheet.currentStage);

      const items = await this.repo.findItems(
        { where: { paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      const byId = new Map(items.map((i) => [i.id, i]));
      const invalid = dto.itemIds.filter((x) => !byId.has(x));
      if (invalid.length) {
        throw new BadRequestException(`Items not on this sheet: ${invalid.join(', ')}`);
      }

      let unverifiedCount = 0;
      for (const itemId of dto.itemIds) {
        const existing = await this.repo.findVerification({ where: { itemId, stage } }, em);
        if (!existing) continue;
        await this.repo.deleteVerification(itemId, stage, em);
        await this.addHistory(
          byId.get(itemId)!,
          ItemHistoryAction.UNVERIFIED,
          stage,
          user.id,
          em,
          {},
        );
        unverifiedCount++;
      }
      return { message: PAYMENT_SHEET_RESPONSES.ITEM_UNVERIFIED, unverifiedCount };
    });
  }

  // ─────────────────────────── workflow transitions ───────────────────────────

  async submit(id: string, dto: StageActionDto, user: ActingUser) {
    const result = await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);

      if (
        ![PaymentSheetStatus.DRAFT, PaymentSheetStatus.RETURNED].includes(
          sheet.status as PaymentSheetStatus,
        )
      ) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.NOT_DRAFT);
      }
      if (user.activeRole !== flow[0].role && user.activeRole !== SUPER_ADMIN) {
        throw new ForbiddenException(PAYMENT_SHEET_ERRORS.NOT_EDITABLE_STAGE);
      }
      const items = await this.repo.findItems(
        { where: { paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      if (!items.length) throw new BadRequestException(PAYMENT_SHEET_ERRORS.EMPTY_SHEET);
      this.assertAdvanceAmountsSet(items);

      const next = this.nextStage(flow, PaymentSheetStage.INITIATION);
      if (!next) throw new BadRequestException('Approval flow has no review stage configured');

      await this.addStageLog(sheet, StageAction.SUBMIT, next.stage, user, dto.reason ?? null, em);
      await this.repo.updateSheet(
        { id },
        { status: PaymentSheetStatus.IN_REVIEW, currentStage: next.stage, updatedBy: user.id },
        em,
      );
      return { nextRole: next.role };
    });
    this.notifyStage(id, result.nextRole, StageAction.SUBMIT);
    return { message: PAYMENT_SHEET_RESPONSES.SUBMITTED };
  }

  async forward(id: string, dto: StageActionDto, user: ActingUser) {
    const result = await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);
      const cfg = this.assertStageAuthority(flow, sheet, user);

      const items = await this.repo.findItems(
        { where: { paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      this.assertAdvanceAmountsSet(items);

      // Verify gate: at a verifyItems stage, every active line must be verified for it.
      if (cfg.verifyItems && sheet.currentStage) {
        const active = items.filter((i) => i.itemStatus !== PaymentSheetItemStatus.REJECTED);
        const verified = await this.repo.findVerifications(
          { where: { paymentSheetId: id, stage: sheet.currentStage } },
          em,
        );
        const verifiedItemIds = new Set(verified.map((v) => v.itemId));
        const allVerified = active.every((i) => verifiedItemIds.has(i.id));
        if (!allVerified) {
          throw new BadRequestException(PAYMENT_SHEET_ERRORS.ITEMS_NOT_ALL_VERIFIED);
        }
      }

      const next = this.nextStage(flow, sheet.currentStage);
      if (!next) throw new BadRequestException('No next stage to forward to');

      const isProcessing = next.processItems === true;
      await this.addStageLog(sheet, StageAction.FORWARD, next.stage, user, dto.reason ?? null, em);
      await this.repo.updateSheet(
        { id },
        {
          status: isProcessing ? PaymentSheetStatus.PROCESSING : PaymentSheetStatus.IN_REVIEW,
          currentStage: next.stage,
          updatedBy: user.id,
        },
        em,
      );
      return { nextRole: next.role };
    });
    this.notifyStage(id, result.nextRole, StageAction.FORWARD);
    return { message: PAYMENT_SHEET_RESPONSES.FORWARDED };
  }

  async returnSheet(id: string, dto: StageActionDto, user: ActingUser) {
    await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);
      const cfg = this.assertStageAuthority(flow, sheet, user);
      if (!cfg.canReturn) throw new ForbiddenException(PAYMENT_SHEET_ERRORS.NOT_EDITABLE_STAGE);
      if (!dto.reason || !dto.reason.trim()) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.REASON_REQUIRED);
      }
      await this.addStageLog(
        sheet,
        StageAction.RETURN,
        PaymentSheetStage.INITIATION,
        user,
        dto.reason,
        em,
      );
      await this.repo.updateSheet(
        { id },
        {
          status: PaymentSheetStatus.RETURNED,
          currentStage: PaymentSheetStage.INITIATION,
          updatedBy: user.id,
        },
        em,
      );
    });
    this.notifyInitiator(id, StageAction.RETURN);
    return { message: PAYMENT_SHEET_RESPONSES.RETURNED };
  }

  async reject(id: string, dto: StageActionDto, user: ActingUser) {
    await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);
      const cfg = this.assertStageAuthority(flow, sheet, user);
      if (!cfg.canReject) throw new ForbiddenException(PAYMENT_SHEET_ERRORS.NOT_EDITABLE_STAGE);
      if (!dto.reason || !dto.reason.trim()) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.REASON_REQUIRED);
      }
      await this.addStageLog(sheet, StageAction.REJECT, null, user, dto.reason, em);
      await this.repo.updateSheet(
        { id },
        { status: PaymentSheetStatus.REJECTED, currentStage: null, updatedBy: user.id },
        em,
      );
    });
    this.notifyInitiator(id, StageAction.REJECT);
    return { message: PAYMENT_SHEET_RESPONSES.REJECTED };
  }

  /**
   * Soft-delete a payment sheet. Only the initiator (their own) or a SUPER_ADMIN, only while
   * the sheet is still with the initiator (DRAFT/RETURNED — not yet submitted to HR), and only
   * if no line item has moved money (PAID/HOLD). Cascades to items + allocations.
   */
  async deleteSheet(id: string, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const sheet = await this.repo.findSheet({ where: { id, deletedAt: IsNull() } }, em);
      if (!sheet) throw new NotFoundException(PAYMENT_SHEET_ERRORS.NOT_FOUND);

      const isInitiator = sheet.createdBy === user.id;
      const isSuperAdmin = user.activeRole === SUPER_ADMIN;
      if (!isInitiator && !isSuperAdmin) {
        throw new ForbiddenException(PAYMENT_SHEET_ERRORS.DELETE_NOT_ALLOWED);
      }

      // Only before it moves to HR — i.e. still in the initiator's hands.
      if (
        ![PaymentSheetStatus.DRAFT, PaymentSheetStatus.RETURNED].includes(
          sheet.status as PaymentSheetStatus,
        )
      ) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.DELETE_AFTER_SUBMIT);
      }

      // Defensive: never delete a sheet whose money has moved.
      const items = await this.repo.findItems(
        { where: { paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      if (
        items.some(
          (i) =>
            i.itemStatus === PaymentSheetItemStatus.PAID ||
            i.itemStatus === PaymentSheetItemStatus.HOLD,
        )
      ) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.HAS_SETTLED_ITEMS);
      }

      // Soft-delete cascade: allocations → items → sheet header (stamp deletedBy on header).
      const itemIds = items.map((i) => i.id);
      if (itemIds.length) {
        await this.repo.softDeleteAllocation({ itemId: In(itemIds) }, em);
        await this.repo.softDeleteItem({ paymentSheetId: id }, em);
      }
      await this.repo.updateSheet({ id }, { deletedBy: user.id, updatedBy: user.id }, em);
      await this.repo.softDeleteSheet({ id }, em);

      return { message: PAYMENT_SHEET_RESPONSES.DELETED };
    });
  }

  // ─────────────────────────── accountant item processing ───────────────────────────

  private async loadProcessingItem(
    id: string,
    itemId: string,
    user: ActingUser,
    em: EntityManager,
  ) {
    const sheet = await this.loadEditableSheet(id, em);
    const flow = await this.getApprovalFlow(em);
    const cfg = this.assertStageAuthority(flow, sheet, user);
    if (!cfg.processItems) throw new BadRequestException(PAYMENT_SHEET_ERRORS.NOT_PROCESSING_STAGE);
    const item = await this.repo.findItem(
      { where: { id: itemId, paymentSheetId: id, deletedAt: IsNull() } },
      em,
    );
    if (!item) throw new NotFoundException(PAYMENT_SHEET_ERRORS.ITEM_NOT_FOUND);
    return { sheet, item };
  }

  /**
   * Pay an item. NOTE: settlement is performed via the source modules, each of which
   * runs its own transaction (they do not accept an external EntityManager). We
   * therefore settle first, then stamp the item in a short follow-up transaction.
   * This is a documented non-atomic seam (see docs/payment-sheet-spec.md §7).
   */
  async payItem(id: string, itemId: string, dto: PayItemDto, user: ActingUser) {
    // 1. Validate (read-only) — also re-check live pending.
    let item: PaymentSheetItemEntity;
    let sheet: PaymentSheetEntity;
    {
      const ctx = await this.dataSource.transaction((em) =>
        this.loadProcessingItem(id, itemId, user, em),
      );
      sheet = ctx.sheet;
      item = ctx.item;
    }
    if (item.itemStatus !== PaymentSheetItemStatus.PENDING) {
      throw new BadRequestException(PAYMENT_SHEET_ERRORS.ITEM_NOT_PENDING);
    }
    const amount = Number(item.currentAmount);
    // Guards against dues settled elsewhere since the line was added (double payment). An employee
    // line may still go out as an advance once confirmed; any other line is blocked.
    const backed = this.pendingBackedAmount(item, amount);
    if (this.allowsExcessOverPending(item)) {
      const balance = await this.readUserPending(
        item.sourceType as PaymentSourceType.EXPENSE | PaymentSourceType.FUEL_EXPENSE,
        item.userId as string,
      );
      if (this.needsAdvanceConfirm(item, balance)) {
        await this.assertAdvanceConfirmed(
          item,
          sheet.sheetNumber,
          balance,
          dto.advanceConfirmedBalance,
        );
      }
      // From here the line is split into dues and advance by the balance it is paid against.
      item.pendingSnapshot = balance;
    } else if (backed > 0) {
      const livePending = await this.computeLivePending(item);
      if (backed > livePending + 0.01) {
        throw new BadRequestException(
          PAYMENT_SHEET_ERRORS.PENDING_CONFLICT.replace(
            '{pending}',
            formatInr(livePending),
          ).replace('{amount}', formatInr(backed)),
        );
      }
    }
    const excess = this.excessOverPending(item, amount);
    const defaultDescription = this.settlementDescription(
      sheet.sheetNumber,
      this.isAdvanceLine(item),
      excess,
    );

    const traceRef = `PS:${sheet.sheetNumber}:${item.id}`;

    // 2. Settle in the source module(s).
    let paymentRef = traceRef;
    let utrNumber: string | null = null; // display copy on the line; source-of-truth stays in bank_transfers / expense entry
    let settlementEntryId: string | null = null; // expense / fuel credit entry, for later corrections
    if (item.sourceType === PaymentSourceType.EXPENSE) {
      if (!dto.paymentMode || !dto.paidDate) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.PAYMENT_DETAILS_REQUIRED);
      }
      if (!dto.category) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.CATEGORY_REQUIRED);
      }
      const entry = await this.expenseService.createCreditExpense({
        userId: item.userId as string,
        category: dto.category,
        description: dto.description ?? defaultDescription,
        amount,
        transactionId: dto.transactionId,
        expenseDate: new Date(dto.paidDate),
        paymentMode: dto.paymentMode,
        files: [],
        createdBy: user.id,
        sourceType: EntrySourceType.WEB,
        fileKeys: [],
        paidFromAccountId: dto.paidFromAccountId,
      } as any);
      settlementEntryId = entry?.id ?? null;
      utrNumber = dto.transactionId ?? null;
    } else if (item.sourceType === PaymentSourceType.FUEL_EXPENSE) {
      if (!dto.paymentMode || !dto.paidDate) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.PAYMENT_DETAILS_REQUIRED);
      }
      const entry = await this.fuelService.createCreditFuelExpense({
        userId: item.userId as string,
        fuelAmount: amount,
        fillDate: new Date(dto.paidDate),
        paymentMode: dto.paymentMode,
        transactionId: dto.transactionId,
        description: dto.description ?? defaultDescription,
        files: [],
        createdBy: user.id,
        fileKeys: [],
        entrySourceType: EntrySourceType.WEB,
        paidFromAccountId: dto.paidFromAccountId,
      } as any);
      settlementEntryId = entry?.id ?? null;
      utrNumber = dto.transactionId ?? null;
    } else if (item.sourceType === PaymentSourceType.PETRO_CARD_WALLET) {
      // Nothing to settle in another module — the wallet is credited in the stamping transaction
      // below, so a failure there cannot leave money in the wallet against an unpaid line.
      if (!dto.paymentMode || !dto.paidDate) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.PAYMENT_DETAILS_REQUIRED);
      }
      utrNumber = dto.transactionId ?? null;
    } else {
      // Vendor — create a bank transfer per allocation.
      const transfers = dto.transfers ?? [];
      const allocations = await this.repo.findAllocations({
        where: { itemId: item.id, deletedAt: IsNull() },
      });
      const pending = allocations.filter((a) => !a.bankTransferId);
      if (transfers.length !== pending.length) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.VENDOR_ALLOCATION_MISMATCH);
      }
      const byId = new Map(transfers.map((t) => [t.bookPaymentId, t]));
      const refs: string[] = [];
      const utrs: string[] = [];
      for (const alloc of pending) {
        const t = byId.get(alloc.bookPaymentId);
        if (!t) throw new BadRequestException(PAYMENT_SHEET_ERRORS.VENDOR_ALLOCATION_MISMATCH);
        // Recompute exact transferable now (bank transfer enforces exact match).
        const { query, params } = bookPaymentsTransferableQuery([alloc.bookPaymentId]);
        const r = await this.repo.raw(query, params);
        const transferable = Number(r?.[0]?.transferable ?? alloc.allocatedAmount);
        const res = await this.bankTransferService.create(
          {
            partyType: PartyType.PURCHASE,
            bookPaymentId: alloc.bookPaymentId,
            utrNumber: t.utrNumber,
            transferDate: t.transferDate,
            transferAmount: transferable,
            proofFileKey: t.proofFileKey,
            proofFileName: t.proofFileName,
            remarks: dto.remarks,
            paidFromAccountId: dto.paidFromAccountId,
          } as any,
          user.id,
        );
        await this.repo.updateAllocation({ id: alloc.id }, { bankTransferId: res.id });
        refs.push(res.id);
        if (t.utrNumber) utrs.push(t.utrNumber);
      }
      paymentRef = refs.join(',');
      utrNumber = utrs.join(', ') || null;
    }

    // 3. Stamp the item + roll up + maybe complete.
    await this.dataSource.transaction(async (em) => {
      const fresh = await this.repo.findItem(
        { where: { id: itemId }, withDeleted: false } as any,
        em,
      );
      if (!fresh) throw new NotFoundException(PAYMENT_SHEET_ERRORS.ITEM_NOT_FOUND);

      // "Tumhara bhi plus hoga jab payment ho jayega" — the recharge becomes PAID here, on
      // payment, not when it was raised, and PAID is the only state the balance counts. Same
      // transaction as the PAID stamp, so the wallet and the sheet can never disagree; flipping an
      // already-PAID row is a no-op, which makes a retried pay step idempotent.
      if (fresh.sourceType === PaymentSourceType.PETRO_CARD_WALLET) {
        await this.petroCardWalletService.markPaidForPaymentSheetItem(
          {
            paymentSheetItemId: fresh.id,
            amount,
            rechargeDate: dto.paidDate ? new Date(dto.paidDate) : new Date(),
            referenceNumber: dto.transactionId ?? null,
            paymentMode: dto.paymentMode ?? null,
            paidFromAccountId: dto.paidFromAccountId ?? null,
            remarks: dto.description ?? `Recharged via Payment Sheet ${sheet.sheetNumber}`,
            updatedBy: user.id,
          },
          em,
        );
      }

      await this.repo.updateItem(
        { id: itemId },
        {
          itemStatus: PaymentSheetItemStatus.PAID,
          paidAmount: amount,
          pendingSnapshot: item.pendingSnapshot,
          // The date picked on Record Payment (vendor: the transfer date), not the click time.
          paidAt: this.toPaidAt(dto.paidDate ?? dto.transfers?.[0]?.transferDate),
          paidBy: user.id,
          paymentRef,
          utrNumber,
          paidFromAccountId: dto.paidFromAccountId ?? null,
          settlementEntryId,
          updatedBy: user.id,
        },
        em,
      );
      await this.addHistory(
        fresh,
        ItemHistoryAction.PAID,
        PaymentSheetStage.PROCESSING,
        user.id,
        em,
        {
          previousAmount: amount,
          newAmount: amount,
          reason: paymentRef,
        },
      );
      await this.recomputeTotals(id, em);
      await this.maybeComplete(id, user, em);
    });

    this.notifyItemPaid(sheet, item, amount, paymentRef, user);

    return { message: PAYMENT_SHEET_RESPONSES.ITEM_PAID, paymentRef };
  }

  /**
   * Corrects the payment details of a paid line (a wrong UTR, date or account typed at Record
   * Payment): the line itself and the record the payment was written to (expense / fuel credit
   * entry, wallet recharge or vendor bank transfer + its payment advice). Amounts never change.
   * Works at any stage of the sheet, also after it is completed; logged with old → new values.
   */
  async editItemPayment(id: string, itemId: string, dto: EditItemPaymentDto, user: ActingUser) {
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException(PAYMENT_SHEET_ERRORS.REASON_REQUIRED);
    const paidDate = dto.paidDate.slice(0, 10);
    if (this.dateTimeService.isFutureDate(paidDate)) {
      throw new BadRequestException(PAYMENT_SHEET_ERRORS.PAID_DATE_IN_FUTURE);
    }

    await this.dataSource.transaction(async (em) => {
      const sheet = await this.repo.findSheet({ where: { id, deletedAt: IsNull() } }, em);
      if (!sheet) throw new NotFoundException(PAYMENT_SHEET_ERRORS.NOT_FOUND);
      const item = await this.repo.findItem(
        { where: { id: itemId, paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      if (!item) throw new NotFoundException(PAYMENT_SHEET_ERRORS.ITEM_NOT_FOUND);
      if (item.itemStatus !== PaymentSheetItemStatus.PAID) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.ITEM_NOT_PAID);
      }

      const isVendor = item.sourceType === PaymentSourceType.VENDOR_PAYMENT;
      const next = {
        utrNumber: dto.utrNumber?.trim().toUpperCase() || null,
        paidDate,
        paidFromAccountId: dto.paidFromAccountId ?? null,
      };
      if (isVendor && !next.utrNumber) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.UTR_REQUIRED);
      }
      if (next.utrNumber && !next.paidFromAccountId) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.PAID_FROM_REQUIRED);
      }

      const was = {
        utrNumber: item.utrNumber ?? null,
        // The day it reads as in India (paidAt is a timestamp).
        paidDate: item.paidAt
          ? new Date(item.paidAt).toLocaleDateString('en-CA', {
              timeZone: this.dateTimeService.getSafeTimezone(),
            })
          : null,
        paidFromAccountId: item.paidFromAccountId ?? null,
      };
      const labels = await this.accountLabels(
        [was.paidFromAccountId, next.paidFromAccountId].filter((a): a is string => !!a),
        em,
      );
      if (next.paidFromAccountId && !labels.get(next.paidFromAccountId)?.isActive) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.PAID_FROM_REQUIRED);
      }

      const changes: string[] = [];
      if (was.utrNumber !== next.utrNumber) {
        changes.push(`UTR: ${was.utrNumber ?? '—'} → ${next.utrNumber ?? '—'}`);
      }
      if (was.paidDate !== next.paidDate) {
        changes.push(`Paid on: ${this.dayLabel(was.paidDate)} → ${this.dayLabel(next.paidDate)}`);
      }
      if (was.paidFromAccountId !== next.paidFromAccountId) {
        const label = (accountId: string | null) =>
          (accountId && labels.get(accountId)?.label) || '—';
        changes.push(
          `Paid from: ${label(was.paidFromAccountId)} → ${label(next.paidFromAccountId)}`,
        );
      }
      if (!changes.length) throw new BadRequestException(PAYMENT_SHEET_ERRORS.NOTHING_TO_CHANGE);

      const corrected = { ...next, updatedBy: user.id };
      if (
        item.sourceType === PaymentSourceType.EXPENSE ||
        item.sourceType === PaymentSourceType.FUEL_EXPENSE
      ) {
        if (!item.settlementEntryId) {
          throw new BadRequestException(PAYMENT_SHEET_ERRORS.SETTLEMENT_ENTRY_NOT_FOUND);
        }
        const table = item.sourceType === PaymentSourceType.EXPENSE ? 'expenses' : 'fuel_expenses';
        const { query, params } = correctSettlementEntryQuery(
          table,
          item.settlementEntryId,
          corrected,
        );
        if (!this.updatedRows(await this.repo.raw(query, params, em))) {
          throw new BadRequestException(PAYMENT_SHEET_ERRORS.SETTLEMENT_ENTRY_NOT_FOUND);
        }
      } else if (item.sourceType === PaymentSourceType.PETRO_CARD_WALLET) {
        const { query, params } = correctWalletRechargeQuery(item.id, corrected);
        if (!this.updatedRows(await this.repo.raw(query, params, em))) {
          throw new BadRequestException(PAYMENT_SHEET_ERRORS.SETTLEMENT_ENTRY_NOT_FOUND);
        }
      } else {
        const allocations = await this.repo.findAllocations(
          { where: { itemId: item.id, deletedAt: IsNull() } },
          em,
        );
        const transferIds = allocations
          .map((a) => a.bankTransferId)
          .filter((t): t is string => !!t);
        if (!transferIds.length) {
          throw new BadRequestException(PAYMENT_SHEET_ERRORS.SETTLEMENT_ENTRY_NOT_FOUND);
        }
        for (const transferId of transferIds) {
          await this.bankTransferService.correctPaymentDetails(
            transferId,
            {
              utrNumber: next.utrNumber,
              transferDate: next.paidDate,
              paidFromAccountId: next.paidFromAccountId,
            },
            user.id,
            em,
          );
        }
      }

      await this.repo.updateItem(
        { id: item.id },
        {
          utrNumber: next.utrNumber,
          paidFromAccountId: next.paidFromAccountId,
          // Keep the original time when only the UTR / account changed.
          ...(was.paidDate !== next.paidDate ? { paidAt: this.toPaidAt(next.paidDate) } : {}),
          updatedBy: user.id,
        },
        em,
      );
      const amount = Number(item.paidAmount ?? item.currentAmount);
      await this.addHistory(
        item,
        ItemHistoryAction.PAYMENT_EDITED,
        sheet.currentStage ?? PaymentSheetStage.PROCESSING,
        user.id,
        em,
        {
          previousAmount: amount,
          newAmount: amount,
          reason: `${changes.join(' · ')} · Reason: ${reason}`,
        },
      );
    });

    return { message: PAYMENT_SHEET_RESPONSES.ITEM_PAYMENT_EDITED };
  }

  /** Company bank accounts by id with an "Account name (A/c ••1234)" label. */
  private async accountLabels(accountIds: string[], em: EntityManager) {
    const labels = new Map<string, { label: string; isActive: boolean }>();
    if (!accountIds.length) return labels;
    const { query, params } = companyAccountLabelsQuery([...new Set(accountIds)]);
    const rows: { id: string; accountName: string; accountNumber: string; isActive: boolean }[] =
      await this.repo.raw(query, params, em);
    for (const r of rows) {
      labels.set(r.id, {
        label: `${r.accountName} (A/c ••${String(r.accountNumber ?? '').slice(-4)})`,
        isActive: r.isActive,
      });
    }
    return labels;
  }

  /** Rows an UPDATE … RETURNING touched (the driver gives [rows, count] or the rows). */
  private updatedRows(result: unknown): number {
    if (Array.isArray(result) && Array.isArray(result[0])) return result[0].length;
    return Array.isArray(result) ? result.length : 0;
  }

  /** "04 Dec 2026" from "2026-12-04"; "—" when there is no date. */
  private dayLabel(isoDate: string | null): string {
    if (!isoDate) return '—';
    const [y, m, d] = isoDate.split('-').map(Number);
    const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', {
      month: 'short',
      timeZone: 'UTC',
    });
    return `${String(d).padStart(2, '0')} ${month} ${y}`;
  }

  async holdItem(id: string, itemId: string, dto: StageActionDto, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const { item } = await this.loadProcessingItem(id, itemId, user, em);
      if (item.itemStatus !== PaymentSheetItemStatus.PENDING) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.ITEM_NOT_PENDING);
      }
      if (!dto.reason || !dto.reason.trim()) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.REASON_REQUIRED);
      }
      await this.repo.updateItem(
        { id: itemId },
        {
          itemStatus: PaymentSheetItemStatus.HOLD,
          holdReason: dto.reason,
          heldBy: user.id,
          updatedBy: user.id,
        },
        em,
      );
      await this.addHistory(
        item,
        ItemHistoryAction.HOLD,
        PaymentSheetStage.PROCESSING,
        user.id,
        em,
        {
          reason: dto.reason,
        },
      );
      return { message: PAYMENT_SHEET_RESPONSES.ITEM_HELD };
    });
  }

  async releaseItem(id: string, itemId: string, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const { item } = await this.loadProcessingItem(id, itemId, user, em);
      if (item.itemStatus !== PaymentSheetItemStatus.HOLD) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.ITEM_NOT_ON_HOLD);
      }
      if (item.heldBy && item.heldBy !== user.id && user.activeRole !== SUPER_ADMIN) {
        throw new ForbiddenException(PAYMENT_SHEET_ERRORS.HOLD_NOT_OWNER);
      }
      await this.repo.updateItem(
        { id: itemId },
        {
          itemStatus: PaymentSheetItemStatus.PENDING,
          holdReason: null,
          heldBy: null,
          updatedBy: user.id,
        },
        em,
      );
      await this.addHistory(
        item,
        ItemHistoryAction.RELEASE,
        PaymentSheetStage.PROCESSING,
        user.id,
        em,
        {},
      );
      return { message: PAYMENT_SHEET_RESPONSES.ITEM_RELEASED };
    });
  }

  async rejectItem(id: string, itemId: string, dto: StageActionDto, user: ActingUser) {
    const res = await this.dataSource.transaction(async (em) => {
      // Reject is allowed at any stage flagged rejectItems (HR/Admin review) or processItems
      // (accountant). assertStageAuthority already restricts to the current stage's role.
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);
      const cfg = this.assertStageAuthority(flow, sheet, user);
      if (!cfg.processItems && !cfg.rejectItems) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.REJECT_NOT_ALLOWED_STAGE);
      }
      const item = await this.repo.findItem(
        { where: { id: itemId, paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      if (!item) throw new NotFoundException(PAYMENT_SHEET_ERRORS.ITEM_NOT_FOUND);
      if (
        item.itemStatus !== PaymentSheetItemStatus.PENDING &&
        item.itemStatus !== PaymentSheetItemStatus.HOLD
      ) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.ITEM_NOT_PENDING);
      }
      if (!dto.reason || !dto.reason.trim()) {
        throw new BadRequestException(PAYMENT_SHEET_ERRORS.REASON_REQUIRED);
      }
      await this.repo.updateItem(
        { id: itemId },
        {
          itemStatus: PaymentSheetItemStatus.REJECTED,
          rejectReason: dto.reason,
          rejectedBy: user.id,
          rejectedAt: new Date(),
          rejectStage: sheet.currentStage,
          updatedBy: user.id,
        },
        em,
      );
      await this.addHistory(item, ItemHistoryAction.REJECTED, sheet.currentStage, user.id, em, {
        reason: dto.reason,
      });
      await this.recomputeTotals(id, em);
      const completed = await this.maybeComplete(id, user, em);
      return { completed, item, sheet };
    });
    this.notifyItemRejected(res.sheet, res.item, dto.reason, user);
    return { message: PAYMENT_SHEET_RESPONSES.ITEM_REJECTED, completed: res.completed };
  }

  /** Marks the sheet COMPLETED when every item is terminal (PAID/REJECTED) and none on HOLD/PENDING. */
  private async maybeComplete(id: string, user: ActingUser, em: EntityManager): Promise<boolean> {
    const items = await this.repo.findItems(
      { where: { paymentSheetId: id, deletedAt: IsNull() } },
      em,
    );
    if (!items.length) return false;
    const allTerminal = items.every(
      (i) =>
        i.itemStatus === PaymentSheetItemStatus.PAID ||
        i.itemStatus === PaymentSheetItemStatus.REJECTED,
    );
    if (!allTerminal) return false;
    const sheet = await this.repo.findSheet({ where: { id } }, em);
    if (sheet) {
      await this.addStageLog(sheet, StageAction.COMPLETE, null, user, null, em);
    }
    await this.repo.updateSheet(
      { id },
      { status: PaymentSheetStatus.COMPLETED, currentStage: null, updatedBy: user.id },
      em,
    );
    this.notifyInitiator(id, StageAction.COMPLETE);
    return true;
  }

  // ─────────────────────────── direct pay (reimburse / bank transfer → auto sheet) ───────────────────────────
  //
  // Reimburse and Bank Transfer can still be done from their own screens. These variants record the
  // payment on a one-line, COMPLETED payment sheet so it is visible in the payment sheet register.
  // The old endpoints are unchanged.
  //
  //   1. reserve  — sheet + PENDING line are written first, so the sheet number is known
  //   2. settle   — through the source module, with "Settled via Payment Sheet <no>" on the entry,
  //                 exactly like payItem() writes it
  //   3. complete — line PAID, auto-approved trail, sheet COMPLETED
  //
  // Same non-atomic seam as payItem(): the source modules run their own transactions. If settling
  // fails the reserved sheet is removed and the error goes back to the caller. If completing fails
  // the money is already recorded, so the request still succeeds (a retry would pay twice); the
  // reserved sheet stays with no current stage (nobody can act on it) and the failure is logged.

  async directExpenseReimburse(input: DirectExpenseReimburseInput, user: ActingUser) {
    const record = await this.userDirectRecord(
      PaymentSourceType.EXPENSE,
      input.userId,
      Number(input.amount),
      input,
      input.expenseDate,
    );
    return this.runDirectPayment(
      record,
      user,
      async (sheetNumber) => {
        const entry = await this.expenseService.createCreditExpense({
          ...input,
          description: this.directSettlementText(sheetNumber, record, input.description),
          createdBy: user.id,
        });
        return { settlementEntryId: entry?.id };
      },
      PAYMENT_SHEET_RESPONSES.DIRECT_EXPENSE_PAID,
    );
  }

  async directFuelReimburse(input: DirectFuelReimburseInput, user: ActingUser) {
    const record = await this.userDirectRecord(
      PaymentSourceType.FUEL_EXPENSE,
      input.userId,
      Number(input.fuelAmount),
      input,
      input.fillDate,
    );
    return this.runDirectPayment(
      record,
      user,
      async (sheetNumber) => {
        const entry = await this.fuelService.createCreditFuelExpense({
          ...input,
          description: this.directSettlementText(sheetNumber, record, input.description),
          createdBy: user.id,
          entrySourceType: input.sourceType,
        });
        return { settlementEntryId: entry?.id };
      },
      PAYMENT_SHEET_RESPONSES.DIRECT_FUEL_PAID,
    );
  }

  /** PURCHASE side only — a SALE transfer is money received, not a payment. */
  async directBankTransfer(dto: CreateBankTransferDto, user: ActingUser) {
    if (dto.partyType !== PartyType.PURCHASE || !dto.bookPaymentId) {
      throw new BadRequestException(PAYMENT_SHEET_ERRORS.DIRECT_SALE_NOT_SUPPORTED);
    }
    const { query, params } = bookPaymentsTransferableQuery([dto.bookPaymentId]);
    const bookPayment = (await this.repo.raw(query, params))?.[0];
    if (!bookPayment) throw new NotFoundException(PAYMENT_SHEET_ERRORS.BOOK_PAYMENT_NOT_FOUND);

    const record: DirectSheetRecord = {
      sourceType: PaymentSourceType.VENDOR_PAYMENT,
      beneficiaryType: BeneficiaryType.VENDOR,
      userId: null,
      vendorId: bookPayment.vendorId,
      amount: Number(dto.transferAmount),
      pendingSnapshot: Number(bookPayment.transferable),
      bankSnapshot: await this.vendorBankSnapshot(bookPayment.vendorId),
      paidFromAccountId: dto.paidFromAccountId ?? null,
      utrNumber: dto.utrNumber ?? null,
      paidAt: this.toPaidAt(dto.transferDate),
      remarks: this.userNote(dto.remarks),
      bookPaymentId: dto.bookPaymentId,
    };
    return this.runDirectPayment(
      record,
      user,
      async (sheetNumber) => {
        // Validates the ceiling, creates the transfer and its payment advice — exactly as before.
        const transfer = await this.bankTransferService.create(
          { ...dto, remarks: this.directSettlementText(sheetNumber, record, dto.remarks) },
          user.id,
        );
        return { bankTransferId: transfer.id, response: transfer };
      },
      PAYMENT_SHEET_RESPONSES.DIRECT_TRANSFER_PAID,
    );
  }

  private async userDirectRecord(
    sourceType: PaymentSourceType.EXPENSE | PaymentSourceType.FUEL_EXPENSE,
    userId: string,
    amount: number,
    input: { paidFromAccountId?: string; transactionId?: string; description?: string },
    paidDate: Date | string | null | undefined,
  ): Promise<DirectSheetRecord> {
    return {
      sourceType,
      beneficiaryType: BeneficiaryType.USER,
      userId,
      vendorId: null,
      amount,
      pendingSnapshot: await this.readUserPending(sourceType, userId),
      bankSnapshot: await this.userBankSnapshot(userId),
      paidFromAccountId: input.paidFromAccountId ?? null,
      utrNumber: input.transactionId ?? null,
      paidAt: this.toPaidAt(paidDate),
      remarks: this.userNote(input.description),
    };
  }

  /** `paidAt` for a line: the date the user picked (expense / fill / transfer / paid date); now if none. */
  private toPaidAt(value: Date | string | null | undefined): Date {
    const date = value ? new Date(value) : null;
    return date && !isNaN(date.getTime()) ? date : new Date();
  }

  private async runDirectPayment(
    record: DirectSheetRecord,
    user: ActingUser,
    settle: (sheetNumber: string) => Promise<DirectSettlement>,
    message: string,
  ) {
    const draft = await this.reserveDirectSheet(record, user);

    let settled: DirectSettlement;
    try {
      settled = await settle(draft.sheetNumber);
    } catch (e) {
      await this.discardDirectSheet(draft, user).catch((err) =>
        this.logger.error(`Could not remove reserved direct sheet ${draft.sheetNumber}: ${err}`),
      );
      throw e;
    }

    let paymentSheet: DirectSheetResult | null = { id: draft.id, sheetNumber: draft.sheetNumber };
    try {
      await this.completeDirectSheet(draft, record, settled, user);
    } catch (e) {
      this.logger.error(
        `Direct ${record.sourceType} payment settled but sheet ${draft.sheetNumber} was not ` +
          `completed (user=${record.userId ?? '-'}, vendor=${record.vendorId ?? '-'}, ` +
          `amount=${record.amount}): ${e}`,
      );
      paymentSheet = null;
    }

    return {
      ...(settled.response ?? {}),
      message: paymentSheet ? message : PAYMENT_SHEET_RESPONSES.DIRECT_SHEET_FAILED,
      paymentSheet,
    };
  }

  /** The user's own note, minus the placeholder the reimburse form sends when it is empty. */
  private userNote(note?: string | null): string | null {
    const trimmed = note?.trim();
    return trimmed && trimmed.toUpperCase() !== 'N/A' ? trimmed : null;
  }

  /** Same text payItem() writes on the entry, with the user's own note kept after it. */
  private directSettlementText(
    sheetNumber: string,
    record: DirectSheetRecord,
    note?: string | null,
  ): string {
    const isUser = record.beneficiaryType === BeneficiaryType.USER;
    const isAdvance = isUser && record.pendingSnapshot <= 0;
    const excess =
      isUser && !isAdvance
        ? Math.max(0, Number((record.amount - record.pendingSnapshot).toFixed(2)))
        : 0;
    const base = this.settlementDescription(sheetNumber, isAdvance, excess);
    const own = this.userNote(note);
    return own ? `${base} — ${own}` : base;
  }

  private async readUserPending(
    sourceType: PaymentSourceType.EXPENSE | PaymentSourceType.FUEL_EXPENSE,
    userId: string,
  ): Promise<number> {
    const { query, params } =
      sourceType === PaymentSourceType.EXPENSE
        ? userExpensePendingQuery(userId)
        : userFuelPendingQuery(userId);
    const rows = await this.repo.raw(query, params);
    return Number(rows?.[0]?.pending ?? 0);
  }

  private async userBankSnapshot(userId: string): Promise<BankSnapshot | null> {
    const rows = await this.repo.raw(
      `SELECT "bankHolderName", "bankName", "accountNumber", "ifscCode" FROM "users" WHERE id = $1`,
      [userId],
    );
    const r = rows?.[0];
    return r
      ? {
          accountHolderName: r.bankHolderName ?? null,
          bankName: r.bankName ?? null,
          accountNumber: r.accountNumber ?? null,
          ifscCode: r.ifscCode ?? null,
        }
      : null;
  }

  private async vendorBankSnapshot(vendorId: string): Promise<BankSnapshot | null> {
    const rows = await this.repo.raw(
      `SELECT "accountHolderName", "bankName", "accountNumber", "ifscCode" FROM "vendors" WHERE id = $1`,
      [vendorId],
    );
    const r = rows?.[0];
    return r
      ? {
          accountHolderName: r.accountHolderName ?? null,
          bankName: r.bankName ?? null,
          accountNumber: r.accountNumber ?? null,
          ifscCode: r.ifscCode ?? null,
        }
      : null;
  }

  /**
   * Step 1: sheet + PENDING line, so the sheet number exists before any money moves. No current
   * stage, so no one can act on it while it is being settled.
   */
  private async reserveDirectSheet(
    record: DirectSheetRecord,
    user: ActingUser,
  ): Promise<DirectSheetDraft> {
    return await this.dataSource.transaction(async (em) => {
      const financialYear = getFinancialYear(new Date());
      const sheetNumber = await this.generateSheetNumber(financialYear, em);
      const sheet = await this.repo.createSheet(
        {
          sheetNumber,
          title: DIRECT_PAYMENT_SHEET.TITLE[record.sourceType],
          remarks: record.remarks,
          financialYear,
          status: PaymentSheetStatus.PROCESSING,
          currentStage: null,
          createdBy: user.id,
          updatedBy: user.id,
        },
        em,
      );
      const item = await this.repo.createItem(
        {
          paymentSheetId: sheet.id,
          beneficiaryType: record.beneficiaryType,
          userId: record.userId,
          vendorId: record.vendorId,
          sourceType: record.sourceType,
          pendingSnapshot: record.pendingSnapshot,
          requestedAmount: record.amount,
          currentAmount: record.amount,
          bankSnapshot: record.bankSnapshot,
          itemStatus: PaymentSheetItemStatus.PENDING,
          createdBy: user.id,
        },
        em,
      );
      let allocationId: string | null = null;
      if (record.bookPaymentId) {
        const allocation = await this.repo.createAllocation(
          {
            itemId: item.id,
            bookPaymentId: record.bookPaymentId,
            allocatedAmount: record.amount,
            bankTransferId: null,
            createdBy: user.id,
          },
          em,
        );
        allocationId = allocation.id;
      }
      return { id: sheet.id, sheetNumber, itemId: item.id, allocationId };
    });
  }

  /** Settling failed — nothing was paid, so the reserved sheet is soft-deleted. */
  private async discardDirectSheet(draft: DirectSheetDraft, user: ActingUser) {
    await this.dataSource.transaction(async (em) => {
      if (draft.allocationId) await this.repo.softDeleteAllocation({ id: draft.allocationId }, em);
      await this.repo.softDeleteItem({ id: draft.itemId }, em);
      await this.repo.updateSheet({ id: draft.id }, { deletedBy: user.id, updatedBy: user.id }, em);
      await this.repo.softDeleteSheet({ id: draft.id }, em);
    });
  }

  /** Step 3: line PAID, auto-approved trail, sheet COMPLETED. */
  private async completeDirectSheet(
    draft: DirectSheetDraft,
    record: DirectSheetRecord,
    settled: DirectSettlement,
    user: ActingUser,
  ) {
    await this.dataSource.transaction(async (em) => {
      const now = new Date();
      // Same paymentRef convention as payItem(): vendor → bank transfer id, user → trace ref.
      const paymentRef = settled.bankTransferId ?? `PS:${draft.sheetNumber}:${draft.itemId}`;

      await this.repo.updateItem(
        { id: draft.itemId },
        {
          itemStatus: PaymentSheetItemStatus.PAID,
          paidAmount: record.amount,
          paidAt: record.paidAt,
          paidBy: user.id,
          paymentRef,
          utrNumber: record.utrNumber,
          paidFromAccountId: record.paidFromAccountId,
          settlementEntryId: settled.settlementEntryId ?? null,
          updatedBy: user.id,
        },
        em,
      );
      if (draft.allocationId && settled.bankTransferId) {
        await this.repo.updateAllocation(
          { id: draft.allocationId },
          { bankTransferId: settled.bankTransferId },
          em,
        );
      }

      const sheet = await this.repo.findSheet({ where: { id: draft.id } }, em);
      const item = await this.repo.findItem({ where: { id: draft.itemId } }, em);
      if (!sheet || !item) throw new NotFoundException(PAYMENT_SHEET_ERRORS.NOT_FOUND);

      const origin = DIRECT_PAYMENT_SHEET.STAGE_REMARK[record.sourceType];
      await this.writeDirectTrail(sheet, item, record.amount, paymentRef, origin, user, now, em);

      await this.repo.updateSheet(
        { id: draft.id },
        { status: PaymentSheetStatus.COMPLETED, currentStage: null, updatedBy: user.id },
        em,
      );
      await this.recomputeTotals(draft.id, em);
    });
  }

  /**
   * Walks the configured approval flow so the sheet reads like any other:
   *   OM — Auto approved → HR — Auto approved → Admin — Auto approved → Accounts — paid → Completed.
   * Every step is attributed to the person who reimbursed / transferred (they triggered it), and
   * review stages also get a verification row, as a normal forward would require.
   * Each row gets its own timestamp (1s apart) so the timeline orders them correctly.
   */
  private async writeDirectTrail(
    sheet: PaymentSheetEntity,
    item: PaymentSheetItemEntity,
    amount: number,
    paymentRef: string,
    origin: string,
    user: ActingUser,
    start: Date,
    em: EntityManager,
  ) {
    const flow = await this.getApprovalFlow(em);
    const first = flow[0];
    const last = flow[flow.length - 1];
    let tick = 0;
    const at = () => new Date(start.getTime() + tick++ * 1000);
    const roleLabel = (role: string) =>
      DIRECT_PAYMENT_SHEET.ROLE_LABEL[role as keyof typeof DIRECT_PAYMENT_SHEET.ROLE_LABEL] ??
      role.replace(/_/g, ' ');
    const autoApproved = (role: string) =>
      `${roleLabel(role)} — ${DIRECT_PAYMENT_SHEET.AUTO_APPROVED} (${origin})`;

    const history = async (
      action: ItemHistoryAction,
      stage: string,
      reason: string,
      previousAmount: number | null = null,
    ) => {
      const row = await this.repo.addHistory(
        {
          itemId: item.id,
          paymentSheetId: sheet.id,
          stage,
          action,
          previousAmount,
          newAmount: amount,
          reason,
          createdBy: user.id,
        },
        em,
      );
      await this.stampCreatedAt('payment_sheet_item_history', row.id, at(), em);
    };
    const stageLog = async (
      action: StageAction,
      fromStage: string,
      toStage: string | null,
      actedRole: string,
      remarks: string,
    ) => {
      const row = await this.repo.addStageLog(
        {
          paymentSheetId: sheet.id,
          fromStage,
          toStage,
          action,
          actedBy: user.id,
          actedRole,
          remarks,
          createdBy: user.id,
        },
        em,
      );
      await this.stampCreatedAt('payment_sheet_stage_logs', row.id, at(), em);
    };

    await history(ItemHistoryAction.ITEM_ADDED, first.stage, origin);

    // Initiation → each review stage → processing: SUBMIT first, FORWARD after.
    for (let i = 0; i < flow.length - 1; i++) {
      const stage = flow[i];
      if (stage.verifyItems) {
        await this.upsertVerification(item, stage.stage, user.id, em);
        await history(ItemHistoryAction.VERIFIED, stage.stage, autoApproved(stage.role));
      }
      await stageLog(
        i === 0 ? StageAction.SUBMIT : StageAction.FORWARD,
        stage.stage,
        flow[i + 1].stage,
        stage.role,
        autoApproved(stage.role),
      );
    }

    // The actual payment — by the person who reimbursed / transferred, in their own role.
    await history(ItemHistoryAction.PAID, last.stage, paymentRef, amount);
    await stageLog(
      StageAction.COMPLETE,
      last.stage,
      null,
      user.activeRole || last.role,
      `${DIRECT_PAYMENT_SHEET.PAID_REMARK} (${origin})`,
    );
  }

  private async stampCreatedAt(table: string, id: string, at: Date, em: EntityManager) {
    await this.repo.raw(`UPDATE "${table}" SET "createdAt" = $1 WHERE id = $2`, [at, id], em);
  }

  // ─────────────────────────── reconcile ───────────────────────────

  async reconcile(id: string) {
    const sheet = await this.repo.findSheet({ where: { id, deletedAt: IsNull() } });
    if (!sheet) throw new NotFoundException(PAYMENT_SHEET_ERRORS.NOT_FOUND);
    const items = await this.repo.findItems({
      where: { paymentSheetId: id, deletedAt: IsNull() },
      order: { createdAt: 'ASC' },
    });
    const lines = [];
    for (const item of items) {
      const livePending = await this.computeLivePending(item);
      const current = Number(item.currentAmount);
      lines.push({
        itemId: item.id,
        beneficiaryType: item.beneficiaryType,
        userId: item.userId,
        vendorId: item.vendorId,
        sourceType: item.sourceType,
        itemStatus: item.itemStatus,
        pendingSnapshot: Number(item.pendingSnapshot),
        currentAmount: current,
        livePending,
        difference: Number((livePending - Number(item.pendingSnapshot)).toFixed(2)),
        conflict: this.pendingBackedAmount(item, current) > livePending + 0.01,
      });
    }
    return { sheetId: id, sheetNumber: sheet.sheetNumber, status: sheet.status, lines };
  }

  // ─────────────────────────── sync to latest pending (OM stage only) ───────────────────────────

  /**
   * Re-pull live pending and save it onto each line. Allowed ONLY while the sheet is with
   * the initiator (DRAFT/RETURNED at INITIATION) — nothing is approved yet there, so syncing
   * up or down is safe. Vendor lines refresh their book-payment allocations (dropping any
   * transferred elsewhere); lines whose live pending is now 0 are removed. All changes logged.
   * Downstream drift is still caught by the pay-time conflict guard.
   */
  async syncToLatest(id: string, user: ActingUser) {
    return await this.dataSource.transaction(async (em) => {
      const sheet = await this.loadEditableSheet(id, em);
      const flow = await this.getApprovalFlow(em);

      const atInitiation =
        [PaymentSheetStatus.DRAFT, PaymentSheetStatus.RETURNED].includes(
          sheet.status as PaymentSheetStatus,
        ) && sheet.currentStage === PaymentSheetStage.INITIATION;
      if (!atInitiation) {
        throw new BadRequestException(
          'Amounts can be synced to latest pending only while the sheet is with the initiator (DRAFT/RETURNED)',
        );
      }
      if (user.activeRole !== flow[0].role && user.activeRole !== SUPER_ADMIN) {
        throw new ForbiddenException(PAYMENT_SHEET_ERRORS.NOT_EDITABLE_STAGE);
      }

      const items = await this.repo.findItems(
        { where: { paymentSheetId: id, deletedAt: IsNull() } },
        em,
      );
      const updated: Array<{ itemId: string; previousAmount: number; newAmount: number }> = [];
      const removed: Array<{ itemId: string; reason: string }> = [];
      const skipped: Array<{ itemId: string; reason: string }> = [];

      for (const item of items) {
        const prev = Number(item.currentAmount);

        // Verified-by-a-later-stage lines are locked for the initiator — leave untouched.
        if (await this.isEditLocked(item.id, sheet.currentStage, flow, em)) {
          skipped.push({ itemId: item.id, reason: 'verified by a later stage (locked)' });
          continue;
        }

        // An advance is a typed amount, not a copy of pending: syncing would remove the line or
        // overwrite the amount.
        if (this.isAdvanceLine(item)) {
          skipped.push({ itemId: item.id, reason: 'advance payment (not linked to pending)' });
          continue;
        }

        if (item.beneficiaryType === BeneficiaryType.VENDOR) {
          const allocs = await this.repo.findAllocations(
            { where: { itemId: item.id, deletedAt: IsNull() } },
            em,
          );
          let newPending = 0;
          if (allocs.length) {
            const { query, params } = bookPaymentsTransferableQuery(
              allocs.map((a) => a.bookPaymentId),
            );
            const rows = await this.repo.raw(query, params, em);
            const byId = new Map<string, any>(rows.map((r: any) => [r.bookPaymentId, r]));
            for (const a of allocs) {
              const r = byId.get(a.bookPaymentId);
              const eligible = r && r.hasTransfer === false && r.approvalStatus === 'APPROVED';
              if (!eligible) {
                await this.repo.softDeleteAllocation({ id: a.id }, em);
                continue;
              }
              const t = Number(r.transferable);
              newPending += t;
              if (Math.abs(Number(a.allocatedAmount) - t) > 0.01) {
                await this.repo.updateAllocation(
                  { id: a.id },
                  { allocatedAmount: t, updatedBy: user.id },
                  em,
                );
              }
            }
          }
          if (newPending <= 0) {
            await this.removeLineOnSync(
              item,
              'No transferable book payments remaining (synced)',
              user,
              em,
            );
            removed.push({ itemId: item.id, reason: 'no transferable book payments' });
            continue;
          }
          if (Math.abs(newPending - prev) > 0.01) {
            await this.repo.updateItem(
              { id: item.id },
              {
                currentAmount: newPending,
                requestedAmount: newPending,
                pendingSnapshot: newPending,
                updatedBy: user.id,
              },
              em,
            );
            await this.addHistory(
              item,
              ItemHistoryAction.AMOUNT_EDIT,
              PaymentSheetStage.INITIATION,
              user.id,
              em,
              {
                previousAmount: prev,
                newAmount: newPending,
                reason: 'Synced to latest pending',
              },
            );
            updated.push({ itemId: item.id, previousAmount: prev, newAmount: newPending });
          } else {
            await this.repo.updateItem({ id: item.id }, { pendingSnapshot: newPending }, em);
          }
          continue;
        }

        // USER (expense / fuel)
        const live = await this.computeLivePending(item, em);
        // Keep any typed excess over pending (advance) on top of the refreshed pending.
        const excess = this.excessOverPending(item, prev);
        if (live <= 0 && excess <= 0) {
          await this.removeLineOnSync(item, 'No pending remaining (synced)', user, em);
          removed.push({ itemId: item.id, reason: 'no pending remaining' });
          continue;
        }
        const target = Number((Math.max(0, live) + excess).toFixed(2));
        if (Math.abs(target - prev) > 0.01) {
          await this.repo.updateItem(
            { id: item.id },
            {
              currentAmount: target,
              requestedAmount: target,
              pendingSnapshot: live,
              updatedBy: user.id,
            },
            em,
          );
          await this.addHistory(
            item,
            ItemHistoryAction.AMOUNT_EDIT,
            PaymentSheetStage.INITIATION,
            user.id,
            em,
            {
              previousAmount: prev,
              newAmount: target,
              reason: 'Synced to latest pending',
            },
          );
          updated.push({ itemId: item.id, previousAmount: prev, newAmount: target });
        } else {
          await this.repo.updateItem({ id: item.id }, { pendingSnapshot: live }, em);
        }
      }

      await this.recomputeTotals(id, em);
      return {
        message: 'Amounts synced to latest pending',
        updatedCount: updated.length,
        removedCount: removed.length,
        skippedCount: skipped.length,
        updated,
        removed,
        skipped,
      };
    });
  }

  private async removeLineOnSync(
    item: PaymentSheetItemEntity,
    reason: string,
    user: ActingUser,
    em: EntityManager,
  ) {
    await this.addHistory(
      item,
      ItemHistoryAction.ITEM_REMOVED,
      PaymentSheetStage.INITIATION,
      user.id,
      em,
      {
        previousAmount: Number(item.currentAmount),
        reason,
      },
    );
    await this.repo.softDeleteItem({ id: item.id }, em);
  }

  // ─────────────────────────── PDF ───────────────────────────

  async getPdfUrl(id: string, filter?: { sourceType?: string; beneficiaryType?: string }) {
    const detail = await this.findOne(id);

    const sourceType = filter?.sourceType;
    const beneficiaryType = filter?.beneficiaryType;
    if (sourceType && !Object.values(PaymentSourceType).includes(sourceType as PaymentSourceType)) {
      throw new BadRequestException(`Invalid sourceType: ${sourceType}`);
    }
    if (
      beneficiaryType &&
      !Object.values(BeneficiaryType).includes(beneficiaryType as BeneficiaryType)
    ) {
      throw new BadRequestException(`Invalid beneficiaryType: ${beneficiaryType}`);
    }

    // No filter → cached full-sheet PDF.
    if (!sourceType && !beneficiaryType) {
      const key = await this.pdfService.ensurePdf(detail as any);
      return await this.pdfService.getDownloadUrl(key);
    }

    // Filtered → render only the matching lines into a distinct, non-cached key.
    let items = (detail as any).items as PaymentSheetItemEntity[];
    if (sourceType) items = items.filter((i) => i.sourceType === sourceType);
    if (beneficiaryType) items = items.filter((i) => i.beneficiaryType === beneficiaryType);
    if (!items.length) {
      throw new BadRequestException('No items on this sheet match the requested filter');
    }

    const parts = [beneficiaryType, sourceType].filter(Boolean) as string[];
    const filterLabel = parts.join(' / ');
    const keySuffix = parts
      .join('-')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const key = await this.pdfService.generateVariant(detail as any, items, keySuffix, filterLabel);
    return await this.pdfService.getDownloadUrl(key);
  }

  // ─────────────────────────── notifications (best-effort) ───────────────────────────

  private async emailsForRole(role: string): Promise<string[]> {
    try {
      const rows = await this.repo.raw(
        `
        SELECT DISTINCT u.email AS email
        FROM users u
        JOIN user_roles ur ON ur."userId" = u.id
        JOIN roles r ON r.id = ur."roleId"
        WHERE r.name = $1 AND u."deletedAt" IS NULL AND u.email IS NOT NULL
        `,
        [role],
      );
      return rows.map((r: any) => r.email).filter(Boolean);
    } catch (e) {
      this.logger.warn(`emailsForRole failed: ${e}`);
      return [];
    }
  }

  /**
   * After a line is paid (notification requirements v7, Payment Sheet):
   *   expense → the employee · vendor → the vendor's payment-advice email ·
   *   wallet → every active employee. A fuel line needs nothing here: settling it creates the
   *   fuel credit, which already notifies the employee ("Fuel reimbursed").
   * Fire-and-forget; the payment has happened.
   */
  private notifyItemPaid(
    sheet: PaymentSheetEntity,
    item: PaymentSheetItemEntity,
    amount: number,
    paymentRef: string,
    user: ActingUser,
  ) {
    setImmediate(async () => {
      try {
        if (item.sourceType === PaymentSourceType.EXPENSE && item.userId) {
          await this.notificationService.notify({
            userIds: [item.userId].filter((u) => u !== user.id),
            createdBy: user.id,
            email: true,
            ...NotificationEvents.expensePaid({
              amount,
              sheetNumber: sheet.sheetNumber,
              sheetId: sheet.id,
            }),
          });
        } else if (item.sourceType === PaymentSourceType.PETRO_CARD_WALLET) {
          const rows: Array<{ id: string }> = await this.repo.raw(
            `SELECT "id" FROM users WHERE "deletedAt" IS NULL AND "status" = 'ACTIVE' AND "id" <> $1`,
            [user.id],
          );
          await this.notificationService.notify({
            userIds: rows.map((r) => r.id),
            createdBy: user.id,
            email: true,
            ...NotificationEvents.walletRecharged({ amount, sheetId: sheet.id }),
          });
        } else if (item.sourceType === PaymentSourceType.VENDOR_PAYMENT) {
          // paymentRef is the comma-joined bank-transfer ids, one per allocation.
          for (const bankTransferId of paymentRef.split(',').filter(Boolean)) {
            await this.paymentAdviceService.emailVendorForBankTransfer(bankTransferId, user.id);
          }
        }
      } catch (e) {
        this.logger.warn(`notifyItemPaid failed: ${e}`);
      }
    });
  }

  /** A rejected expense / fuel line tells the employee, with the reason. Wallet and vendor: none. */
  private notifyItemRejected(
    sheet: PaymentSheetEntity,
    item: PaymentSheetItemEntity,
    reason: string,
    user: ActingUser,
  ) {
    const fuel = item.sourceType === PaymentSourceType.FUEL_EXPENSE;
    if (!item.userId || (!fuel && item.sourceType !== PaymentSourceType.EXPENSE)) return;
    setImmediate(async () => {
      try {
        const rows = await this.repo.raw(
          `SELECT "firstName", "lastName" FROM users WHERE "id" = $1`,
          [user.id],
        );
        const byName = rows?.[0]
          ? `${rows[0].firstName} ${rows[0].lastName ?? ''}`.trim()
          : 'System';
        await this.notificationService.notify({
          userIds: [item.userId].filter((u) => u !== user.id),
          createdBy: user.id,
          email: true,
          ...NotificationEvents.paymentLineRejected({
            fuel,
            amount: item.currentAmount,
            byName,
            reason,
            sheetNumber: sheet.sheetNumber,
            sheetId: sheet.id,
          }),
        });
      } catch (e) {
        this.logger.warn(`notifyItemRejected failed: ${e}`);
      }
    });
  }

  private notifyStage(sheetId: string, nextRole: string, action: StageAction) {
    setImmediate(async () => {
      try {
        const sheet = await this.repo.findSheet({ where: { id: sheetId } });
        const recipients = await this.emailsForRole(nextRole);
        if (!sheet || !recipients.length) return;
        await this.sendStageEmail(recipients, sheet, action, nextRole);
      } catch (e) {
        this.logger.warn(`notifyStage failed: ${e}`);
      }
    });
  }

  private notifyInitiator(sheetId: string, action: StageAction) {
    setImmediate(async () => {
      try {
        const sheet = await this.repo.findSheet({ where: { id: sheetId } });
        if (!sheet?.createdBy) return;
        const rows = await this.repo.raw(`SELECT email FROM users WHERE id = $1`, [
          sheet.createdBy,
        ]);
        const email = rows?.[0]?.email;
        if (!email) return;
        await this.sendStageEmail([email], sheet, action, 'INITIATOR');
      } catch (e) {
        this.logger.warn(`notifyInitiator failed: ${e}`);
      }
    });
  }

  private async sendStageEmail(
    recipients: string[],
    sheet: PaymentSheetEntity,
    action: StageAction,
    audience: string,
  ) {
    // Bell first — the next approver should see it even while email is down.
    void this.notificationService.notifyEmails(
      recipients,
      NotificationEvents.paymentSheetStage({
        sheetId: sheet.id,
        sheetNumber: sheet.sheetNumber,
        title: sheet.title,
        action,
        audience,
      }),
    );

    await this.emailService.sendMail({
      receiverEmails: recipients,
      subject: `Payment Sheet ${sheet.sheetNumber} — ${action}`,
      template: 'paymentSheetNotification',
      emailData: {
        sheetNumber: sheet.sheetNumber,
        title: sheet.title ?? sheet.sheetNumber,
        status: sheet.status,
        stage: sheet.currentStage ?? '—',
        action,
        audience,
        totalCurrentAmount: Number(sheet.totalCurrentAmount).toLocaleString('en-IN'),
      },
    });
  }
}
