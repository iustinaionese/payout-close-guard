// The guard. A green status proves nothing on its own: before matching, every
// source is checked for presence, emptiness, shape, completeness and continuity;
// after matching, the outputs are checked against the inputs. Any failed check
// before matching stops the run and pages a person with everything needed to act.

import { MARKETS, PAID_WEEKS, type Currency, type Market } from "../config.js";
import { fmt } from "../lib/money.js";
import type { CheckResult, GuardAlert } from "../shared/run-types.js";
import { CSV_FILES, type RawSources } from "../pipeline/sources.js";

const CURRENCY_OF: Record<Market, Currency> = { RO: "RON", PL: "PLN", EE: "EUR" };
const n = (x: number) => x.toLocaleString("en-US");
const money = (s: string | undefined) => Math.round(Number.parseFloat(s ?? "0") * 100) || 0;

function describeDrift(prev: readonly string[], now: readonly string[]): string {
  const removed = prev.filter((c) => !now.includes(c));
  const added = now.filter((c) => !prev.includes(c));
  if (removed.length || added.length) return `${removed.length ? `missing ${removed.join(", ")}` : ""}${removed.length && added.length ? "; " : ""}${added.length ? `new ${added.join(", ")}` : ""}`;
  return "same columns in a different order";
}

export function preChecks(raw: RawSources): CheckResult[] {
  const out: CheckResult[] = [];
  const add = (id: string, label: string, ok: boolean, expected: string, observed: string) => out.push({ id, label, ok, expected, observed, severity: "halt" });

  add("G1", "Every source arrived", raw.missing.length === 0, "5 CSV exports, 3 bank statements, control totals, last month's schema and the processor API", raw.missing.length ? `missing: ${raw.missing.join(", ")}` : "all present");

  const empty: string[] = [];
  for (const f of CSV_FILES) if ((raw.csv[f]?.records.length ?? 0) === 0) empty.push(f);
  for (const s of raw.statements) if (s.entries.length === 0) empty.push(`bank statement ${s.currency}`);
  if (raw.psp.records.length === 0) empty.push("processor API (0 records for 2026-11)");
  add("G2", "No source is empty", empty.length === 0, "at least one row in every source", empty.length ? `empty: ${empty.join("; ")}` : "every source has rows");

  const drift: string[] = [];
  for (const f of CSV_FILES) {
    const prev = raw.previousSchema[f] as string[] | undefined;
    const now = raw.csv[f]?.header ?? [];
    if (prev && now.length && prev.join(",") !== now.join(",")) drift.push(`${f}: ${describeDrift(prev, now)}`);
  }
  const prevPsp = raw.previousSchema.psp_api as string[] | undefined;
  if (prevPsp && raw.psp.fields.length && prevPsp.join(",") !== raw.psp.fields.join(",")) drift.push(`processor API: ${describeDrift(prevPsp, raw.psp.fields)}`);
  for (const s of raw.statements) if (s.version !== raw.previousSchema.camt053) drift.push(`bank statement ${s.currency}: ${s.version} instead of ${String(raw.previousSchema.camt053)}`);
  add("G3", "Columns match last month's files", drift.length === 0, "the same columns, in the same order, as the October close", drift.length ? drift.join("; ") : "unchanged");

  const batch = raw.csv["payout_batch.csv"]?.records ?? [];
  const ctlIssues: string[] = [];
  for (const c of raw.control) {
    const rows = batch.filter((r) => r.market === c.market);
    const total = rows.reduce((s, r) => s + money(r.payout_amount), 0);
    if (rows.length !== c.rows || total !== c.payout_total) ctlIssues.push(`${c.market}: ${n(rows.length)} rows and ${fmt(total, CURRENCY_OF[c.market])} in the file, ${n(c.rows)} rows and ${fmt(c.payout_total, CURRENCY_OF[c.market])} in the control totals`);
  }
  add("G4", "Payout batch matches the payouts system's control totals", raw.control.length === MARKETS.length && ctlIssues.length === 0, "rows and payout total per market, as reported by the payouts system", ctlIssues.length ? ctlIssues.join("; ") : `${n(batch.length)} rows in 3 markets, totals equal`);

  const covIssues: string[] = [];
  const covOk: string[] = [];
  for (const m of MARKETS) {
    const paid = batch.filter((r) => r.market === m && r.status === "paid" && PAID_WEEKS.includes(r.week ?? "") && money(r.payout_amount) > 0);
    const paidTotal = paid.reduce((s, r) => s + money(r.payout_amount), 0);
    const reg = raw.psp.records.filter((r) => r.market === m && r.type === "regular");
    const regTotal = reg.reduce((s, r) => s + r.amount.value, 0);
    const cur = CURRENCY_OF[m];
    const ok = reg.length >= paid.length * 0.99 && paidTotal > 0 && Math.abs(regTotal / paidTotal - 1) <= 0.01;
    const line = `${m}: ${n(reg.length)} processor payouts for ${n(paid.length)} paid lines, ${fmt(regTotal, cur)} of ${fmt(paidTotal, cur)}`;
    (ok ? covOk : covIssues).push(line);
  }
  add("G5", "The processor report covers the payouts we instructed", covIssues.length === 0, "at least 99% of paid lines, and the executed total within 1% of the batch, in every market", covIssues.length ? covIssues.join("; ") : covOk.join("; "));

  const bankIssues: string[] = [];
  for (const s of raw.statements) {
    const net = s.entries.reduce((acc, e) => acc + (e.direction === "CRDT" ? e.amount : -e.amount), 0);
    if (s.opening + net !== s.closing) bankIssues.push(`${s.currency}: opening ${fmt(s.opening, s.currency)} plus entries ${fmt(net, s.currency)} is not the closing ${fmt(s.closing, s.currency)}`);
    if (s.declaredEntries !== s.entries.length) bankIssues.push(`${s.currency}: ${s.declaredEntries} entries declared, ${s.entries.length} found`);
  }
  add("G6", "Bank statements are complete and continuous", raw.statements.length === 3 && bankIssues.length === 0, "opening balance plus entries equals closing balance, and every declared entry is present", bankIssues.length ? bankIssues.join("; ") : "3 statements continuous");

  const dupes: string[] = [];
  const dupCount = (label: string, keys: string[]) => {
    const d = keys.length - new Set(keys).size;
    if (d > 0) dupes.push(`${label}: ${d} duplicate keys`);
  };
  dupCount("payout batch", batch.map((r) => r.payout_id ?? ""));
  dupCount("processor", raw.psp.records.map((r) => r.id));
  dupCount("bank", raw.statements.flatMap((s) => s.entries.map((e) => e.entry_ref)));
  dupCount("ledger", (raw.csv["gl_journal.csv"]?.records ?? []).map((r) => `${r.je_id}/${r.line_no}`));
  add("G7", "No duplicate keys in any source", dupes.length === 0, "unique payout ids, transaction ids, bank references and journal lines", dupes.length ? dupes.join("; ") : "all unique");

  const rates = new Set((raw.csv["fx_rates.csv"]?.records ?? []).map((r) => `${r.date}/${r.currency}`));
  const missingRates = new Set<string>();
  for (const r of raw.csv["gl_journal.csv"]?.records ?? []) if (r.currency !== "EUR" && !rates.has(`${r.posting_date}/${r.currency}`)) missingRates.add(`${r.posting_date} ${r.currency}`);
  for (const c of ["RON", "PLN"]) if (!rates.has(`2026-11-30/${c}`)) missingRates.add(`2026-11-30 ${c}`);
  add("G8", "Reference FX rates exist for every posting date", missingRates.size === 0, "a rate for each currency on each posting date and on 30 November", missingRates.size ? `missing: ${[...missingRates].slice(0, 5).join(", ")}${missingRates.size > 5 ? "..." : ""}` : "complete");

  add("G9", "Every processor record passes schema validation", raw.psp.invalid.length === 0, "0 invalid records", raw.psp.invalid.length ? `${raw.psp.invalid.length} invalid, first: ${raw.psp.invalid[0]?.error}` : `${n(raw.psp.records.length)} valid records in ${raw.psp.pages} pages, ${raw.psp.retries} retried requests`);
  return out;
}

const CAUSES: Record<string, { causes: string[]; steps: string[] }> = {
  G1: { causes: ["An export job did not run or wrote to another folder", "A file transfer was interrupted"], steps: ["Check the export jobs for the missing sources", "Re-run the close once every file is present"] },
  G2: {
    causes: ["The processor API filter or pagination changed and the query matched nothing", "The export ran before the processor finished the period", "Credentials scoped to the wrong account or environment"],
    steps: ["Pull the processor report again for 2026-11-01 to 2026-11-30 and compare its row count with the paid batch lines", "Check the API changelog and the connector's date filter", "Do not sign off: no partner balances were changed by this run"],
  },
  G3: { causes: ["An upstream system release renamed, added or removed a column", "The export template was edited by hand"], steps: ["Compare the new header with last month's and map the change in the loader", "Re-run; never load a file whose columns are guessed"] },
  G4: { causes: ["The batch export was truncated or filtered", "The control totals come from a different extraction time"], steps: ["Re-export the payout batch and the control totals at the same cut-off", "Compare row counts per market before re-running"] },
  G5: { causes: ["The processor report is incomplete for the period", "Payouts were sent through another processor account"], steps: ["Re-pull the processor report for the full month", "Confirm with the payments team which accounts were used"] },
  G6: { causes: ["A statement was cut off or entries are missing", "The opening balance does not continue from the previous statement"], steps: ["Request the complete camt.053 for the period from the bank", "Check the previous statement's closing balance"] },
  G7: { causes: ["A source was exported twice and concatenated", "A key is no longer unique after an upstream change"], steps: ["De-duplicate at the source, not in the close", "Re-run after a clean export"] },
  G8: { causes: ["The reference rate feed missed some days"], steps: ["Backfill the missing reference rates", "Re-run so EUR amounts can be checked"] },
  G9: { causes: ["The processor changed its response format"], steps: ["Read the first invalid record and update the connector's schema with the payments team", "Re-run"] },
};

/**
 * The alert a halted run hands to the on-call owner. A test scenario breaks an input on
 * purpose, so its alert says so: nobody should read it as a problem with the real close.
 */
export function buildAlert(check: CheckResult, all: CheckResult[], raw: RawSources, runId: string, run: { month: string; test: boolean }): GuardAlert {
  const c = CAUSES[check.id] ?? { causes: [], steps: [] };
  const monthName = new Date(`${run.month}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
  const opening = run.test
    ? "In this test run, the close stopped before matching. One input was broken on purpose to test the guard; a run without the guard would have finished and reported success."
    : `The ${monthName} close stopped before matching. A run without this check would have finished and reported success.`;
  return {
    id: `ALERT-${runId}-${check.id}`,
    created_at: new Date().toISOString(),
    severity: "critical",
    check_id: check.id,
    title: `Close halted: the check "${check.label}" failed`,
    summary: `${opening} Nothing was booked and no partner balance was changed.`,
    expected: check.expected,
    observed: check.observed,
    inputs: raw.files.map((f) => ({ name: f.name, sha256: f.sha256.slice(0, 16), rows: f.rows })),
    already_verified: all.filter((x) => x.ok).map((x) => `${x.id} ${x.label}`),
    likely_causes: c.causes,
    next_steps: c.steps,
    owner: "Finance systems on call",
  };
}

/** What a reconciliation without the guard reports: it walks the processor rows it received. */
export function naiveReconcile(raw: RawSources): { status: string; exceptions: number; summary: string } {
  const batch = new Map((raw.csv["payout_batch.csv"]?.records ?? []).map((r) => [r.payout_id ?? "", r]));
  let compared = 0;
  let diffs = 0;
  for (const r of raw.psp.records) {
    if (r.type !== "regular") continue;
    compared++;
    const b = batch.get(r.reference);
    if (!b || money(b.payout_amount) !== r.amount.value) diffs++;
  }
  return {
    status: "SUCCESS",
    exceptions: diffs,
    summary: `Compared ${n(compared)} processor payouts with the batch: ${n(diffs)} differences. Job status: SUCCESS.`,
  };
}
