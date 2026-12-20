/** One refund (bank transfer received) or loss, as shown on its advance. */
export interface AdvanceClosureInfoRow {
  id: string;
  /** AdvanceClosureType: REFUND | LOSS. */
  type: string;
  date: string;
  amount: number;
  utrNumber: string | null;
  approvalStatus: string;
  rejectionReason: string | null;
  remarks: string | null;
}

/** Paid-to-vendor totals and refunds / losses for a page of advances, keyed by advance id. */
export interface AdvanceClosureInfo {
  paidByAdvance: Map<string, number>;
  closuresByAdvance: Map<string, AdvanceClosureInfoRow[]>;
}
