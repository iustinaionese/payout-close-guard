// Writes a generated month to disk in the formats the source systems export.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLOSE_MONTH } from "../config.js";
import { toCsv, type Row } from "../lib/csv.js";
import type { BankEntry, BatchLine, GlLine, Payee, PspTxn, WalletTransfer } from "../domain/types.js";
import { camt053Xml } from "./camt053.js";
import type { GeneratedMonth } from "./generate.js";

export type Scenario = "normal" | "empty-psp-report" | "renamed-column";
export const SCENARIOS: Scenario[] = ["normal", "empty-psp-report", "renamed-column"];

const dec = (minor: number) => (minor / 100).toFixed(2);

export const COLUMNS = {
  payees: ["payee_id", "market", "line", "payee_type", "legal_name", "iban", "iban_changed_at", "vat_id", "vies_status", "email", "drivers", "wallet_opt_in", "change_note"],
  payout_batch: [
    "payout_id", "payee_id", "market", "line", "week", "week_start", "week_end", "currency",
    "gross_card", "gross_cash", "cancellation_fees", "entry_fees", "bonuses", "tips", "commission", "cash_owed", "refunds", "other_deductions",
    "transfer_in", "transfer_ref", "balance_bf", "early_cashout_count", "early_cashout_total", "early_cashout_fees", "wallet_paid",
    "payout_amount", "balance_cf", "status", "payout_date",
  ],
  wallet_transfers: ["transfer_id", "payee_id", "date", "week", "amount", "currency", "reference"],
  gl_journal: ["je_id", "line_no", "posting_date", "market", "account", "account_name", "currency", "debit", "credit", "fx_rate", "debit_eur", "credit_eur", "reference", "description"],
  fx_rates: ["date", "currency", "rate_per_eur"],
  psp_api: ["id", "reference", "payee_ref", "market", "type", "amount", "status", "return_reason", "status_detail", "executed_at", "settled_at", "returned_at", "funding_batch"],
} as const;

const MONEY_BATCH = new Set([
  "gross_card", "gross_cash", "cancellation_fees", "entry_fees", "bonuses", "tips", "commission", "cash_owed", "refunds", "other_deductions",
  "transfer_in", "balance_bf", "early_cashout_total", "early_cashout_fees", "wallet_paid", "payout_amount", "balance_cf",
]);

function batchRow(b: BatchLine): Row {
  const row: Row = {};
  for (const c of COLUMNS.payout_batch) {
    const v = b[c as keyof BatchLine];
    row[c] = MONEY_BATCH.has(c) ? dec(v as number) : (v as string | number);
  }
  return row;
}

const payeeRow = (p: Payee): Row => ({ ...p, wallet_opt_in: p.wallet_opt_in ? "true" : "false" });
const walletRow = (w: WalletTransfer): Row => ({ ...w, amount: dec(w.amount) });
const glRow = (g: GlLine): Row => ({
  ...g,
  debit: dec(g.debit),
  credit: dec(g.credit),
  fx_rate: g.fx_rate.toFixed(4),
  debit_eur: dec(g.debit_eur),
  credit_eur: dec(g.credit_eur),
});

/** The processor's API shape: amounts as {value, currency} in minor units, like most payout APIs. */
export function pspApiRecord(t: PspTxn) {
  return {
    id: t.psp_txn_id,
    reference: t.payout_id,
    payee_ref: t.payee_id,
    market: t.market,
    type: t.type,
    amount: { value: t.amount, currency: t.currency },
    status: t.status,
    return_reason: t.return_code || null,
    status_detail: t.status_detail,
    executed_at: t.executed_at || null,
    settled_at: t.settled_at || null,
    returned_at: t.returned_at || null,
    funding_batch: t.funding_batch_id || null,
  };
}

export function writeMonth(month: GeneratedMonth, root: string, scenario: Scenario): string {
  const dir = join(root, scenario);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "_eval"), { recursive: true });
  const w = (name: string, content: string) => writeFileSync(join(dir, name), content, "utf8");

  w("payees.csv", toCsv([...COLUMNS.payees], month.payees.map(payeeRow)));
  w("payout_batch.csv", toCsv([...COLUMNS.payout_batch], month.batch.map(batchRow)));
  w("batch_control.json", JSON.stringify(month.control, null, 2));
  w("wallet_transfers.csv", toCsv([...COLUMNS.wallet_transfers], month.wallet.map(walletRow)));

  const glColumns: string[] = [...COLUMNS.gl_journal];
  let glRows = month.gl.map(glRow);
  if (scenario === "renamed-column") {
    // An ERP upgrade renamed a column. A naive loader would read every EUR debit as empty.
    const i = glColumns.indexOf("debit_eur");
    glColumns[i] = "debit_amount_eur";
    glRows = glRows.map((r) => ({ ...r, debit_amount_eur: r.debit_eur, debit_eur: undefined }));
  }
  w("gl_journal.csv", toCsv(glColumns, glRows));
  w("fx_rates.csv", toCsv([...COLUMNS.fx_rates], month.fx.map((f) => ({ ...f, rate_per_eur: f.rate_per_eur.toFixed(4) }))));

  // What the processor's API will serve. In the "empty-psp-report" scenario a changed
  // date filter makes the API return no rows at all, while still answering 200 OK.
  const pspRecords = scenario === "empty-psp-report" ? [] : month.psp.map(pspApiRecord);
  w("psp_api_dataset.json", JSON.stringify(pspRecords));

  for (const s of month.bankStatements) {
    const entries: BankEntry[] = month.bank.filter((e) => e.currency === s.currency);
    w(`camt053_${s.currency}.xml`, camt053Xml(s, entries, CLOSE_MONTH));
  }

  // Last month's column lists: the guard compares this month's files against them.
  w(
    "schema_2026-10.json",
    JSON.stringify(
      {
        "payees.csv": COLUMNS.payees,
        "payout_batch.csv": COLUMNS.payout_batch,
        "wallet_transfers.csv": COLUMNS.wallet_transfers,
        "gl_journal.csv": COLUMNS.gl_journal,
        "fx_rates.csv": COLUMNS.fx_rates,
        psp_api: COLUMNS.psp_api,
        camt053: "camt.053.001.08",
      },
      null,
      2,
    ),
  );

  // The answers. Only the eval reads this folder; the pipeline never does.
  writeFileSync(join(dir, "_eval", "truth.json"), JSON.stringify(month.truth, null, 2));
  return dir;
}
