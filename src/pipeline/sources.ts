// Reads the month's source files exactly as delivered, before any check or
// conversion. The guard inspects this raw form; only then is it typed and loaded.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { MONTH_END, MONTH_START, type Currency, type Line, type Market, type PayeeType } from "../config.js";
import { parseCamt053, type ParsedStatement } from "../connectors/camt053-parse.js";
import { startMockPsp } from "../connectors/psp-mock.js";
import { fetchPspReport, type PspApiRecord } from "../connectors/psp-client.js";
import type { BankEntry, BatchControl, BatchLine, FxRate, GlLine, Payee, PspTxn, WalletTransfer } from "../domain/types.js";
import { parseCsv } from "../lib/csv.js";
import { sha256 } from "../lib/hash.js";

export const CSV_FILES = ["payees.csv", "payout_batch.csv", "wallet_transfers.csv", "gl_journal.csv", "fx_rates.csv"] as const;
export type CsvFile = (typeof CSV_FILES)[number];
export const STATEMENT_FILES = ["camt053_RON.xml", "camt053_PLN.xml", "camt053_EUR.xml"] as const;
export const OTHER_FILES = ["batch_control.json", "schema_2026-10.json", "psp_api_dataset.json"] as const;

export interface FileInfo {
  name: string;
  sha256: string;
  bytes: number;
  rows: number;
}

export interface RawSources {
  dir: string;
  files: FileInfo[];
  missing: string[];
  csv: Partial<Record<CsvFile, { header: string[]; records: Record<string, string>[] }>>;
  psp: { records: PspApiRecord[]; pages: number; retries: number; invalid: { index: number; error: string }[]; fields: string[] };
  statements: ParsedStatement[];
  control: BatchControl[];
  previousSchema: Record<string, unknown>;
}

export async function readSources(dir: string, opts: { pspFaultRate?: number } = {}): Promise<RawSources> {
  const files: FileInfo[] = [];
  const missing: string[] = [];
  const read = (name: string): string | null => {
    const path = join(dir, name);
    if (!existsSync(path)) {
      missing.push(name);
      return null;
    }
    const buf = readFileSync(path);
    files.push({ name, sha256: sha256(buf), bytes: statSync(path).size, rows: 0 });
    return buf.toString("utf8");
  };
  const setRows = (name: string, rows: number) => {
    const f = files.find((x) => x.name === name);
    if (f) f.rows = rows;
  };

  const csv: RawSources["csv"] = {};
  for (const name of CSV_FILES) {
    const text = read(name);
    if (text === null) continue;
    csv[name] = parseCsv(text);
    setRows(name, csv[name]!.records.length);
  }

  const statements: ParsedStatement[] = [];
  for (const name of STATEMENT_FILES) {
    const text = read(name);
    if (text === null) continue;
    const s = parseCamt053(text);
    statements.push(s);
    setRows(name, s.entries.length);
  }

  const controlText = read("batch_control.json");
  const schemaText = read("schema_2026-10.json");
  const datasetText = read("psp_api_dataset.json");

  // The processor is reached over HTTP, like the real API; here a local mock serves the month.
  let psp: RawSources["psp"] = { records: [], pages: 0, retries: 0, invalid: [], fields: [] };
  if (datasetText !== null) {
    const token = "local-demo-token";
    const mock = await startMockPsp({ dataset: JSON.parse(datasetText), token, faultRate: opts.pspFaultRate ?? 0.15 });
    try {
      const res = await fetchPspReport({ baseUrl: mock.url, token, from: MONTH_START, to: MONTH_END });
      psp = { ...res, fields: res.records[0] ? Object.keys(res.records[0]) : [] };
    } finally {
      await mock.close();
    }
    const f = files.find((x) => x.name === "psp_api_dataset.json");
    if (f) {
      f.name = "processor API (GET /v1/payouts)";
      f.rows = psp.records.length;
    }
  }

  return {
    dir,
    files,
    missing,
    csv,
    psp,
    statements,
    control: controlText ? (JSON.parse(controlText) as BatchControl[]) : [],
    previousSchema: schemaText ? (JSON.parse(schemaText) as Record<string, unknown>) : {},
  };
}

// ---------------------------------------------------------------- typed form

export interface TypedSources {
  payees: Payee[];
  batch: BatchLine[];
  psp: PspTxn[];
  bank: BankEntry[];
  wallet: WalletTransfer[];
  gl: GlLine[];
  fx: FxRate[];
}

const money = (s: string | undefined, field: string): number => {
  const v = Number.parseFloat(s ?? "");
  if (!Number.isFinite(v)) throw new Error(`not a number in ${field}: "${s}"`);
  return Math.round(v * 100);
};
const int = (s: string | undefined) => Number.parseInt(s ?? "0", 10) || 0;

export function toTyped(raw: RawSources): TypedSources {
  const rec = (f: CsvFile) => raw.csv[f]?.records ?? [];
  const payees: Payee[] = rec("payees.csv").map((r) => ({
    payee_id: r.payee_id!,
    market: r.market as Market,
    line: r.line as Line,
    payee_type: r.payee_type as PayeeType,
    legal_name: r.legal_name ?? "",
    iban: r.iban ?? "",
    iban_changed_at: r.iban_changed_at ?? "",
    vat_id: r.vat_id ?? "",
    vies_status: (r.vies_status ?? "n/a") as Payee["vies_status"],
    email: r.email ?? "",
    drivers: int(r.drivers),
    wallet_opt_in: r.wallet_opt_in === "true",
    change_note: r.change_note ?? "",
  }));
  const batch: BatchLine[] = rec("payout_batch.csv").map((r) => ({
    payout_id: r.payout_id!,
    payee_id: r.payee_id!,
    market: r.market as Market,
    line: r.line as Line,
    week: r.week!,
    week_start: r.week_start!,
    week_end: r.week_end!,
    currency: r.currency as Currency,
    gross_card: money(r.gross_card, "gross_card"),
    gross_cash: money(r.gross_cash, "gross_cash"),
    cancellation_fees: money(r.cancellation_fees, "cancellation_fees"),
    entry_fees: money(r.entry_fees, "entry_fees"),
    bonuses: money(r.bonuses, "bonuses"),
    tips: money(r.tips, "tips"),
    commission: money(r.commission, "commission"),
    cash_owed: money(r.cash_owed, "cash_owed"),
    refunds: money(r.refunds, "refunds"),
    other_deductions: money(r.other_deductions, "other_deductions"),
    transfer_in: money(r.transfer_in, "transfer_in"),
    transfer_ref: r.transfer_ref ?? "",
    balance_bf: money(r.balance_bf, "balance_bf"),
    early_cashout_count: int(r.early_cashout_count),
    early_cashout_total: money(r.early_cashout_total, "early_cashout_total"),
    early_cashout_fees: money(r.early_cashout_fees, "early_cashout_fees"),
    wallet_paid: money(r.wallet_paid, "wallet_paid"),
    payout_amount: money(r.payout_amount, "payout_amount"),
    balance_cf: money(r.balance_cf, "balance_cf"),
    status: r.status as BatchLine["status"],
    payout_date: r.payout_date!,
  }));
  const psp: PspTxn[] = raw.psp.records.map((r) => ({
    psp_txn_id: r.id,
    payout_id: r.reference,
    payee_id: r.payee_ref,
    market: r.market,
    currency: r.amount.currency,
    type: r.type,
    amount: r.amount.value,
    status: r.status,
    return_code: r.return_reason ?? "",
    status_detail: r.status_detail,
    executed_at: r.executed_at ?? "",
    settled_at: r.settled_at ?? "",
    returned_at: r.returned_at ?? "",
    funding_batch_id: r.funding_batch ?? "",
  }));
  const wallet: WalletTransfer[] = rec("wallet_transfers.csv").map((r) => ({
    transfer_id: r.transfer_id!,
    payee_id: r.payee_id!,
    date: r.date!,
    week: r.week!,
    amount: money(r.amount, "amount"),
    currency: r.currency as Currency,
    reference: r.reference ?? "",
  }));
  const gl: GlLine[] = rec("gl_journal.csv").map((r) => ({
    je_id: r.je_id!,
    line_no: int(r.line_no),
    posting_date: r.posting_date!,
    market: r.market as Market,
    account: r.account!,
    account_name: r.account_name ?? "",
    currency: r.currency as Currency,
    debit: money(r.debit, "debit"),
    credit: money(r.credit, "credit"),
    fx_rate: Number.parseFloat(r.fx_rate ?? "1"),
    debit_eur: money(r.debit_eur, "debit_eur"),
    credit_eur: money(r.credit_eur, "credit_eur"),
    reference: r.reference ?? "",
    description: r.description ?? "",
  }));
  const fx: FxRate[] = rec("fx_rates.csv").map((r) => ({ date: r.date!, currency: r.currency as Currency, rate_per_eur: Number.parseFloat(r.rate_per_eur ?? "1") }));
  const bank = raw.statements.flatMap((s) => s.entries);
  return { payees, batch, psp, bank, wallet, gl, fx };
}
