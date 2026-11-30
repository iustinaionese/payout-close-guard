import type { Currency, Line, Market, PayeeType } from "../config.js";

/** Partner master data. The legal name, IBAN, VAT id and email are personal or business identifiers. */
export interface Payee {
  payee_id: string;
  market: Market;
  line: Line;
  payee_type: PayeeType;
  legal_name: string;
  iban: string;
  /** Date the bank account was last changed, or "" if not in the last 90 days. */
  iban_changed_at: string;
  vat_id: string;
  vies_status: "valid" | "invalid" | "n/a";
  email: string;
  drivers: number;
  wallet_opt_in: boolean;
  /** Free-text note from partner operations, "" if none. */
  change_note: string;
}

export type BatchStatus = "paid" | "scheduled" | "carried" | "held";

/** One row per payee and earnings week, exported by the internal payouts system. Amounts in minor units. */
export interface BatchLine {
  payout_id: string;
  payee_id: string;
  market: Market;
  line: Line;
  week: string;
  week_start: string;
  week_end: string;
  currency: Currency;
  gross_card: number;
  gross_cash: number;
  cancellation_fees: number;
  entry_fees: number;
  bonuses: number;
  tips: number;
  commission: number;
  cash_owed: number;
  refunds: number;
  other_deductions: number;
  transfer_in: number;
  transfer_ref: string;
  balance_bf: number;
  early_cashout_count: number;
  early_cashout_total: number;
  early_cashout_fees: number;
  wallet_paid: number;
  payout_amount: number;
  balance_cf: number;
  status: BatchStatus;
  payout_date: string;
}

export type PspStatus = "settled" | "returned" | "pending";

/** A payout as reported by the payment processor's API. */
export interface PspTxn {
  psp_txn_id: string;
  payout_id: string;
  payee_id: string;
  market: Market;
  currency: Currency;
  type: "regular" | "instant";
  amount: number;
  status: PspStatus;
  return_code: string;
  /** Free text passed on from the beneficiary bank; multilingual and not controlled by us. */
  status_detail: string;
  executed_at: string;
  settled_at: string;
  returned_at: string;
  funding_batch_id: string;
}

export type BankEntryKind =
  | "psp_funding"
  | "instant_funding"
  | "wallet_funding"
  | "payout_return"
  | "partner_receipt"
  | "bank_fee";

/** A booked entry from the bank statement (camt.053). The kind is inferred from structure on load. */
export interface BankEntry {
  entry_ref: string;
  currency: Currency;
  booking_date: string;
  value_date: string;
  direction: "DBIT" | "CRDT";
  amount: number;
  kind: BankEntryKind;
  end_to_end_id: string;
  counterparty_name: string;
  counterparty_iban: string;
  /** Unstructured remittance text, written by whoever sent the money. */
  remittance: string;
  return_code: string;
  bank_tx_code: string;
}

export interface WalletTransfer {
  transfer_id: string;
  payee_id: string;
  date: string;
  week: string;
  amount: number;
  currency: Currency;
  reference: string;
}

/** One line of a double-entry journal export. Local amounts and EUR amounts in minor units. */
export interface GlLine {
  je_id: string;
  line_no: number;
  posting_date: string;
  market: Market;
  account: string;
  account_name: string;
  currency: Currency;
  debit: number;
  credit: number;
  fx_rate: number;
  debit_eur: number;
  credit_eur: number;
  reference: string;
  description: string;
}

export interface FxRate {
  date: string;
  currency: Currency;
  rate_per_eur: number;
}

export interface BatchControl {
  market: Market;
  rows: number;
  payout_total: number;
  generated_at: string;
}

export interface BankStatementSummary {
  currency: Currency;
  iban: string;
  opening: number;
  closing: number;
}

export type ExceptionKind =
  | "partner_receipt"
  | "amount_mismatch"
  | "debt_not_netted"
  | "payout_returned"
  | "paid_on_both_rails"
  | "duplicate_execution"
  | "late_payout"
  | "vies_invalid_paid"
  | "cashout_fee_mismatch"
  | "gl_fx_rate"
  | "gl_missing_posting"
  | "gl_double_posting";

export type Tier = "A" | "B" | "C";

/** The correct answer for a planted error. Never shown to the model; used only by the eval. */
export interface TruthItem {
  anomaly_id: string;
  kind: ExceptionKind;
  market: Market;
  line: Line | "";
  /** Key that the matching layer will put on the exception. */
  key: string;
  expected_category: string;
  expected_action: string;
  expected_tier: Tier;
  /** Signed effect on the partner-payables tie-out (GL minus subledger), local minor units. */
  ledger_impact: number;
  /** For partner receipts: the payee the money should be applied to. */
  expected_candidate?: string;
  note: string;
}
