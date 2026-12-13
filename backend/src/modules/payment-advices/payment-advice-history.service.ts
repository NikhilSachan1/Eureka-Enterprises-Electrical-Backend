import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  PaymentAdviceHistory,
  PaymentAdviceHistoryRow,
  PaymentAdviceTransferRow,
} from './types/payment-advice-history.types';

const num = (v: unknown): number => Number(v ?? 0) || 0;
const round = (v: number): number => Math.round(v * 100) / 100;

/**
 * Builds the payment history table of a payment advice: the amount owed, then every bank
 * transfer and advance adjustment against the same invoice (or advance), each with the balance
 * left after it.
 *
 * Listed in the order things happen, not by the typed-in dates (a transfer date can be back-dated):
 *   - invoice: advances adjusted first (an invoice cannot be booked until they are), then transfers;
 *   - advance: transfers first (only paid money can be adjusted), then adjustments.
 * Within each group, oldest first.
 *
 * Transfers are cut off at the one this advice is for, so regenerating an old advice later does
 * not pull in payments made after it.
 */
@Injectable()
export class PaymentAdviceHistoryService {
  constructor(private readonly dataSource: DataSource) {}

  async build(bankTransferId: string): Promise<PaymentAdviceHistory | null> {
    const [current] = await this.dataSource.query(
      `SELECT bt."createdAt", bp."sourceType", bp."invoiceId", bp."advancePaymentId"
         FROM bank_transfers bt
         JOIN book_payments bp ON bp.id = bt."bookPaymentId"
        WHERE bt.id = $1`,
      [bankTransferId],
    );
    if (!current) return null;

    if (current.sourceType === 'INVOICE' && current.invoiceId) {
      return await this.forInvoice(bankTransferId, current.invoiceId, current.createdAt);
    }
    if (current.sourceType === 'ADVANCE' && current.advancePaymentId) {
      return await this.forAdvance(bankTransferId, current.advancePaymentId, current.createdAt);
    }
    // GST releases carry their own summary.
    return null;
  }

  private async forInvoice(
    bankTransferId: string,
    invoiceId: string,
    cutoff: Date,
  ): Promise<PaymentAdviceHistory | null> {
    const [inv] = await this.dataSource.query(
      `SELECT "invoiceNumber", to_char("invoiceDate", 'YYYY-MM-DD') AS "invoiceDate",
              "taxableAmount", "gstAmount", "tdsAmount", "isGstHold"
         FROM site_invoices WHERE id = $1`,
      [invoiceId],
    );
    if (!inv) return null;

    const [transfers, settlements] = await Promise.all([
      this.transfers(`bp."invoiceId" = $1 AND bp."sourceType" = 'INVOICE'`, invoiceId, cutoff),
      this.dataSource.query(
        `SELECT s.amount, to_char(s."settledAt", 'YYYY-MM-DD') AS "settledAt", a."advanceNumber"
           FROM advance_settlements s
           JOIN advance_payments a ON a.id = s."advancePaymentId"
          WHERE s."invoiceId" = $1
          ORDER BY s."settledAt", s."createdAt"`,
        [invoiceId],
      ),
    ]);

    const tds = num(inv.tdsAmount);
    const gstOnHold = inv.isGstHold ? num(inv.gstAmount) : 0;
    const netPayable = num(inv.taxableAmount) + num(inv.gstAmount) - tds - gstOnHold;
    const deductions = [tds > 0 ? 'TDS' : null, gstOnHold > 0 ? 'GST on hold' : null].filter(
      Boolean,
    );

    const events: PaymentAdviceHistoryRow[] = [
      ...settlements.map((s: any) => ({
        date: s.settledAt,
        particulars: 'Advance adjusted',
        reference: s.advanceNumber,
        amount: num(s.amount),
        balance: null,
        isCurrent: false,
      })),
      ...transfers.map((t) => this.transferRow(t, bankTransferId)),
    ];

    // Every event — transfer or advance adjusted — pays part of the invoice.
    let balance = netPayable;
    for (const e of events) {
      balance -= e.amount;
      e.balance = round(Math.max(0, balance));
    }

    return {
      kind: 'INVOICE',
      documentNumber: inv.invoiceNumber ?? null,
      rows: [
        {
          date: inv.invoiceDate,
          particulars: deductions.length
            ? `Opening balance — invoice net payable (after ${deductions.join(' and ')})`
            : 'Opening balance — invoice net payable',
          reference: inv.invoiceNumber ?? null,
          amount: round(netPayable),
          balance: round(netPayable),
          isCurrent: false,
          isOpening: true,
        },
        ...events,
      ],
    };
  }

  private async forAdvance(
    bankTransferId: string,
    advancePaymentId: string,
    cutoff: Date,
  ): Promise<PaymentAdviceHistory | null> {
    const [adv] = await this.dataSource.query(
      `SELECT "advanceNumber", to_char("advanceDate", 'YYYY-MM-DD') AS "advanceDate", amount
         FROM advance_payments WHERE id = $1`,
      [advancePaymentId],
    );
    if (!adv) return null;

    const [transfers, settlements] = await Promise.all([
      this.transfers(`bp."advancePaymentId" = $1`, advancePaymentId, cutoff),
      this.dataSource.query(
        `SELECT s.amount, to_char(s."settledAt", 'YYYY-MM-DD') AS "settledAt", i."invoiceNumber"
           FROM advance_settlements s
           JOIN site_invoices i ON i.id = s."invoiceId"
          WHERE s."advancePaymentId" = $1
          ORDER BY s."settledAt", s."createdAt"`,
        [advancePaymentId],
      ),
    ]);

    const amount = num(adv.amount);
    // Adjusting the advance against an invoice moves no money, so it leaves the balance alone.
    const adjustments: PaymentAdviceHistoryRow[] = settlements.map((s: any) => ({
      date: s.settledAt,
      particulars: 'Adjusted against invoice',
      reference: s.invoiceNumber,
      amount: num(s.amount),
      balance: null,
      isCurrent: false,
    }));
    const events: PaymentAdviceHistoryRow[] = [
      ...transfers.map((t) => this.transferRow(t, bankTransferId)),
      ...adjustments,
    ];

    let balance = amount;
    for (const e of events) {
      if (adjustments.includes(e)) continue;
      balance -= e.amount;
      e.balance = round(Math.max(0, balance));
    }

    return {
      kind: 'ADVANCE',
      documentNumber: adv.advanceNumber ?? null,
      rows: [
        {
          date: adv.advanceDate,
          particulars: 'Opening balance — advance amount',
          reference: adv.advanceNumber ?? null,
          amount: round(amount),
          balance: round(amount),
          isCurrent: false,
          isOpening: true,
        },
        ...events,
      ],
    };
  }

  /** Live, non-rejected transfers on the matching bookings, up to and including this one. */
  private async transfers(
    bookingFilter: string,
    id: string,
    cutoff: Date,
  ): Promise<PaymentAdviceTransferRow[]> {
    const rows = await this.dataSource.query(
      `SELECT bt.id, to_char(bt."transferDate", 'YYYY-MM-DD') AS "transferDate", bt."utrNumber", bt."transferAmount",
              pa."referenceNumber" AS "adviceNumber"
         FROM bank_transfers bt
         JOIN book_payments bp ON bp.id = bt."bookPaymentId"
         LEFT JOIN payment_advices pa ON pa."bankTransferId" = bt.id
        WHERE ${bookingFilter}
          AND bp."deletedAt" IS NULL
          AND bt."deletedAt" IS NULL
          AND bt."approvalStatus" <> 'REJECTED'
          AND bt."createdAt" <= $2
        ORDER BY bt."transferDate", bt."createdAt"`,
      [id, cutoff],
    );
    return rows.map((r: any) => ({
      id: r.id,
      transferDate: r.transferDate,
      utrNumber: r.utrNumber ?? null,
      adviceNumber: r.adviceNumber ?? null,
      amount: num(r.transferAmount),
    }));
  }

  private transferRow(t: PaymentAdviceTransferRow, currentId: string): PaymentAdviceHistoryRow {
    const isCurrent = t.id === currentId;
    return {
      date: t.transferDate,
      particulars: isCurrent ? 'Bank transfer (this payment)' : 'Bank transfer',
      reference: t.utrNumber,
      adviceNumber: t.adviceNumber,
      amount: t.amount,
      balance: null,
      isCurrent,
    };
  }
}
