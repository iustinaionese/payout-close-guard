// Deterministic matching. Each query finds one kind of break; the code around it
// computes every number a reviewer (or the model) will see. Nothing here guesses.

import type { PGlite } from "@electric-sql/pglite";
import { IN_TRANSIT_WEEK, MARKET_CONFIG, MARKETS, PAID_WEEKS, POLICY, type Currency, type Market } from "../config.js";
import type { BankEntry, BatchLine, Payee, PspTxn } from "../domain/types.js";
import { daysBetween } from "../lib/dates.js";
import { fmt, toEurCents } from "../lib/money.js";
import type { Candidate, EvidenceRecord, ExceptionKind, ExceptionRecord, Fact, InfoItem, Line, TieOut, UntrustedText } from "../shared/run-types.js";
import { rows } from "./db.js";
import { shortName } from "../generator/texts.js";

export type DraftException = Omit<ExceptionRecord, "assessment" | "tier" | "tier_reason" | "approvals_required" | "approver_roles" | "model_input"> & {
  /** Every partner referenced anywhere in the case, so all of them get masked before the model sees it. */
  related_payees: string[];
};

const PAYOUT_ID_RE = /\bPO-(RO|PL|EE)-([RD])-W\d{2}-(\d{6})\b/g;
const PAYEE_ID_RE = /\b(?:RO|PL|EE)-[RD]-\d{6}\b/g;

function relatedPayees(d: Omit<DraftException, "id" | "kind_label" | "amount_eur" | "related_payees">): string[] {
  const ids = new Set<string>();
  if (d.payee_id) ids.add(d.payee_id);
  for (const c of d.candidates) ids.add(c.payee_id);
  const scan = (t: string) => {
    for (const m of t.matchAll(PAYOUT_ID_RE)) ids.add(`${m[1]}-${m[2]}-${m[3]}`);
    for (const m of t.matchAll(PAYEE_ID_RE)) ids.add(m[0]);
  };
  for (const e of d.evidence) for (const v of Object.values(e.fields)) if (typeof v === "string") scan(v);
  for (const u of d.untrusted) scan(u.text);
  scan(d.key);
  return [...ids];
}

export const KIND_LABEL: Record<ExceptionKind, string> = {
  partner_receipt: "Unmatched partner payment",
  amount_mismatch: "Amount paid differs from the batch",
  debt_not_netted: "Negative balance not netted",
  payout_returned: "Payout returned by the bank",
  paid_on_both_rails: "Paid twice: wallet and bank",
  duplicate_execution: "Executed twice by the processor",
  late_payout: "Payout not executed",
  vies_invalid_paid: "Paid despite an invalid VAT number",
  cashout_fee_mismatch: "Early cash-out fee above policy",
  gl_fx_rate: "Ledger EUR amount at the wrong rate",
  gl_missing_posting: "Bank debit missing in the ledger",
  gl_double_posting: "Bank debit booked twice",
};

/** Kinds where rules are not enough and the model weighs the evidence. */
export const AI_KINDS = new Set<ExceptionKind>(["partner_receipt", "amount_mismatch", "debt_not_netted"]);

const KIND_CODE: Record<ExceptionKind, string> = {
  partner_receipt: "REC",
  amount_mismatch: "AMT",
  debt_not_netted: "DEBT",
  payout_returned: "RET",
  paid_on_both_rails: "RAIL",
  duplicate_execution: "DUP",
  late_payout: "LATE",
  vies_invalid_paid: "VIES",
  cashout_fee_mismatch: "FEE",
  gl_fx_rate: "FX",
  gl_missing_posting: "GLM",
  gl_double_posting: "GLD",
};

const RETURN_REASON: Record<string, string> = {
  AC01: "Incorrect account number",
  AC04: "Closed account number",
  MS03: "Reason not specified",
};

const MARKET_OF: Record<Currency, Market> = { RON: "RO", PLN: "PL", EUR: "EE" };
const CURRENCY_OF: Record<Market, Currency> = { RO: "RON", PL: "PLN", EE: "EUR" };

class Facts {
  list: Fact[] = [];
  money(label: string, minor: number, cur: string): string {
    return this.add(label, minor / 100, fmt(minor, cur));
  }
  add(label: string, value: number | string | boolean, display?: string): string {
    const id = `F${this.list.length + 1}`;
    this.list.push({ id, label, value, display: display ?? (typeof value === "boolean" ? (value ? "yes" : "no") : String(value)) });
    return id;
  }
}

const dec = (minor: number) => Number((minor / 100).toFixed(2));

function batchEvidence(id: string, b: BatchLine, payeeName: string): EvidenceRecord {
  return {
    id,
    source: "payout_batch",
    title: `Payout batch line ${b.payout_id}`,
    fields: {
      payout_id: b.payout_id,
      partner: payeeName,
      week: b.week,
      balance_brought_forward: dec(b.balance_bf),
      net_earnings: dec(b.gross_card + b.cancellation_fees + b.entry_fees + b.bonuses + b.tips - b.commission - b.cash_owed - b.refunds - b.other_deductions),
      early_cashouts: dec(b.early_cashout_total),
      early_cashout_fees: dec(b.early_cashout_fees),
      wallet_deducted: dec(b.wallet_paid),
      transfer_in: dec(b.transfer_in),
      payout_amount: dec(b.payout_amount),
      balance_carried_forward: dec(b.balance_cf),
      status: b.status,
      payout_date: b.payout_date,
    },
  };
}

function pspEvidence(id: string, t: PspTxn): EvidenceRecord {
  return {
    id,
    source: "processor",
    title: `Processor transaction ${t.psp_txn_id}`,
    fields: {
      psp_txn_id: t.psp_txn_id,
      reference: t.payout_id,
      amount: dec(t.amount),
      status: t.status,
      return_code: t.return_code,
      executed_at: t.executed_at,
      settled_at: t.settled_at,
      returned_at: t.returned_at,
      funding_batch: t.funding_batch_id,
    },
  };
}

function bankEvidence(id: string, e: BankEntry): EvidenceRecord {
  return {
    id,
    source: "bank",
    title: `Bank entry ${e.entry_ref}`,
    fields: {
      entry_ref: e.entry_ref,
      booking_date: e.booking_date,
      direction: e.direction,
      amount: dec(e.amount),
      end_to_end_id: e.end_to_end_id,
      counterparty: e.counterparty_name,
      counterparty_iban: e.counterparty_iban,
    },
  };
}

export interface Detection {
  drafts: DraftException[];
  info: InfoItem[];
  tieouts: TieOut[];
  paidLines: number;
  payoutLines: number;
  matchedLines: number;
  unbalancedBatchLines: number;
  fundingMismatches: number;
  autoMatchedReceipts: number;
}

export async function detect(db: PGlite, payees: Map<string, Payee>, rateEnd: Record<Currency, number>): Promise<Detection> {
  const drafts: DraftException[] = [];
  const seq: Record<string, number> = {};
  const nameOf = (id: string) => payees.get(id)?.legal_name ?? id;
  const push = (d: Omit<DraftException, "id" | "kind_label" | "amount_eur" | "related_payees">) => {
    const code = `${d.market}-${KIND_CODE[d.kind]}`;
    seq[code] = (seq[code] ?? 0) + 1;
    drafts.push({
      ...d,
      id: `EX-${code}-${String(seq[code]).padStart(3, "0")}`,
      kind_label: KIND_LABEL[d.kind],
      amount_eur: toEurCents(d.amount, rateEnd[d.currency]),
      related_payees: relatedPayees(d),
    });
  };

  // ---------------------------------------------- batch vs processor: amounts, duplicates, late, returns
  const pspBreaks = await rows<BatchLine & { n: number | null; executed_total: number | null; any_pending: boolean | null; any_returned: boolean | null }>(
    db,
    `WITH agg AS (
       SELECT payout_id, count(*)::int AS n,
              coalesce(sum(CASE WHEN status <> 'pending' THEN amount ELSE 0 END), 0)::bigint AS executed_total,
              bool_or(status = 'pending') AS any_pending, bool_or(status = 'returned') AS any_returned
       FROM psp WHERE type = 'regular' GROUP BY payout_id)
     SELECT b.*, a.n, a.executed_total, a.any_pending, a.any_returned
     FROM batch b LEFT JOIN agg a ON a.payout_id = b.payout_id
     WHERE b.status = 'paid' AND b.payout_amount > 0 AND b.week = ANY($1)
       AND (a.payout_id IS NULL OR a.n > 1 OR a.any_pending OR a.any_returned OR a.executed_total <> b.payout_amount)
     ORDER BY b.payout_id`,
    [PAID_WEEKS],
  );
  const pspByPayout = new Map<string, PspTxn[]>();
  if (pspBreaks.length) {
    const txns = await rows<PspTxn>(db, `SELECT * FROM psp WHERE payout_id = ANY($1) ORDER BY psp_txn_id`, [pspBreaks.map((b) => b.payout_id)]);
    for (const t of txns) pspByPayout.set(t.payout_id, [...(pspByPayout.get(t.payout_id) ?? []), t]);
  }
  const returnCredits = new Map((await rows<BankEntry>(db, `SELECT * FROM bank WHERE kind = 'payout_return'`)).map((e) => [e.end_to_end_id, e]));

  for (const b of pspBreaks) {
    const txns = pspByPayout.get(b.payout_id) ?? [];
    const p = payees.get(b.payee_id);
    const name = nameOf(b.payee_id);
    const cur = b.currency;
    const f = new Facts();
    const evidence: EvidenceRecord[] = [batchEvidence("E1", b, name), ...txns.map((t, i) => pspEvidence(`E${i + 2}`, t))];
    const base = { market: b.market, line: b.line as Line, currency: cur, key: b.payout_id, payee_id: b.payee_id, payee_ref: null, payee_name: name, candidates: [] as Candidate[] };

    if ((b.n ?? 0) > 1) {
      const extra = (b.executed_total ?? 0) - b.payout_amount;
      f.money("Amount in the batch", b.payout_amount, cur);
      f.add("Times executed by the processor", b.n ?? 0);
      f.money("Total executed", b.executed_total ?? 0, cur);
      f.money("Paid in excess", extra, cur);
      push({ ...base, kind: "duplicate_execution", title: `${name}: ${b.payout_id} executed ${b.n} times`, amount: extra, ledger_impact: -extra, facts: f.list, evidence, untrusted: [], flags: [] });
    } else if (b.any_pending || b.n === null) {
      const days = daysBetween(b.payout_date, "2026-11-30");
      f.money("Amount owed to the partner", b.payout_amount, cur);
      f.add("Scheduled payout date", b.payout_date);
      f.add("Days late at month end", days);
      f.add("Processor status", txns[0]?.status ?? "no record");
      push({ ...base, kind: "late_payout", title: `${name}: payout of ${fmt(b.payout_amount, cur)} not executed`, amount: b.payout_amount, ledger_impact: b.payout_amount, facts: f.list, evidence, untrusted: txns[0]?.status_detail ? [{ id: "U1", source: "processor status detail", text: txns[0].status_detail, flags: [] }] : [], flags: ["partner_unpaid"] });
    } else if (b.any_returned) {
      const t = txns.find((x) => x.status === "returned")!;
      const credit = returnCredits.get(b.payout_id);
      const changed = p?.iban_changed_at ?? "";
      const daysSinceChange = changed ? daysBetween(changed, b.payout_date) : null;
      const recent = daysSinceChange !== null && daysSinceChange >= 0 && daysSinceChange <= POLICY.recentIbanChangeDays;
      f.money("Amount returned", t.amount, cur);
      f.add("Return reason", `${t.return_code} ${RETURN_REASON[t.return_code] ?? ""}`.trim());
      f.add("Returned on", t.returned_at);
      f.add("Bank credit found", Boolean(credit), credit ? `yes, ${credit.entry_ref}` : "no");
      f.add("Bank account last changed", changed || "not in the last 90 days");
      if (daysSinceChange !== null) f.add("Days between the account change and the payout", daysSinceChange);
      if (credit) evidence.push(bankEvidence(`E${evidence.length + 1}`, credit));
      push({ ...base, kind: "payout_returned", title: `${name}: ${fmt(t.amount, cur)} returned (${t.return_code})`, amount: t.amount, ledger_impact: t.amount, facts: f.list, evidence, untrusted: [], flags: recent ? ["recent_iban_change", "partner_unpaid"] : ["partner_unpaid"] });
    } else {
      const executed = b.executed_total ?? 0;
      const diff = b.payout_amount - executed;
      const fee = MARKET_CONFIG[b.market].pspFeePerPayout;
      f.money("Amount in the batch", b.payout_amount, cur);
      f.money("Amount the processor executed", executed, cur);
      f.money("Difference (batch minus executed)", diff, cur);
      f.add("Difference as a share of the payout", Math.round((diff / b.payout_amount) * 1000) / 10, `${(Math.round((diff / b.payout_amount) * 1000) / 10).toFixed(1)}%`);
      f.money("Processor fee per payout under the contract", fee, cur);
      f.add("Difference equals the contract fee", diff === fee);
      f.add("Partner type", p?.payee_type ?? "unknown");
      const detail = txns[0]?.status_detail ?? "";
      push({
        ...base,
        kind: "amount_mismatch",
        title: `${name}: ${fmt(diff, cur)} less than the batch`,
        amount: diff,
        ledger_impact: diff,
        facts: f.list,
        evidence,
        untrusted: detail ? [{ id: "U1", source: "status detail passed on by the beneficiary bank", text: detail, flags: [] }] : [],
        flags: [],
      });
    }
  }

  // ---------------------------------------------- wallet vs batch (paid on both rails)
  const railBreaks = await rows<BatchLine & { wallet_total: number; transfers: number; first_date: string; last_date: string }>(
    db,
    `SELECT b.*, w.total::bigint AS wallet_total, w.n::int AS transfers, w.first_date, w.last_date
     FROM batch b JOIN (SELECT payee_id, week, sum(amount) AS total, count(*) AS n, min(date) AS first_date, max(date) AS last_date
                        FROM wallet GROUP BY payee_id, week) w ON w.payee_id = b.payee_id AND w.week = b.week
     WHERE b.week = ANY($1) AND w.total > b.wallet_paid ORDER BY b.payout_id`,
    [["W45", "W46", "W47", "W48"]],
  );
  for (const b of railBreaks) {
    const name = nameOf(b.payee_id);
    const over = b.wallet_total - b.wallet_paid;
    const f = new Facts();
    f.money("Paid through the wallet this week", b.wallet_total, b.currency);
    f.money("Wallet amount deducted in the batch", b.wallet_paid, b.currency);
    f.money("Paid twice", over, b.currency);
    f.money("Weekly bank payout", b.payout_amount, b.currency);
    f.add("Wallet transfers", b.transfers);
    const evidence: EvidenceRecord[] = [
      batchEvidence("E1", b, name),
      { id: "E2", source: "wallet", title: `Wallet transfers ${b.week}`, fields: { transfers: b.transfers, total: dec(b.wallet_total), first_date: b.first_date, last_date: b.last_date } },
    ];
    push({ market: b.market, line: b.line as Line, currency: b.currency, key: b.payout_id, payee_id: b.payee_id, payee_ref: null, payee_name: name, kind: "paid_on_both_rails", title: `${name}: ${fmt(over, b.currency)} paid by wallet and bank`, amount: over, ledger_impact: -over, facts: f.list, evidence, untrusted: [], candidates: [], flags: [] });
  }

  // ---------------------------------------------- batch lines that do not balance (debt not netted)
  const residualSql = `(b.balance_bf + b.gross_card + b.cancellation_fees + b.entry_fees + b.bonuses + b.tips - b.commission - b.cash_owed - b.refunds
    - b.other_deductions - b.transfer_in - b.early_cashout_total - b.early_cashout_fees - b.wallet_paid - b.payout_amount - b.balance_cf)`;
  const unbalanced = await rows<BatchLine & { residual: number }>(db, `SELECT b.*, ${residualSql}::bigint AS residual FROM batch b WHERE ${residualSql} <> 0 ORDER BY b.payout_id`);
  let unbalancedOther = 0;
  for (const b of unbalanced) {
    if (!(b.balance_bf < 0 && b.residual === b.balance_bf)) {
      unbalancedOther++;
      continue;
    }
    const p = payees.get(b.payee_id);
    const name = nameOf(b.payee_id);
    const debt = -b.balance_bf;
    const note = p?.change_note ?? "";
    const targetId = note.match(/\b(RO|PL|EE)-[RD]-\d{6}\b/)?.[0] ?? null;
    const ticket = note.match(/\bOPS-\d+\b/)?.[0] ?? null;
    const target = targetId ? (await rows<BatchLine>(db, `SELECT * FROM batch WHERE payee_id = $1 AND week = $2`, [targetId, b.week]))[0] : undefined;
    const transferFound = Boolean(target && target.transfer_in === debt);
    const refMatches = Boolean(target && ticket && target.transfer_ref === ticket);
    const f = new Facts();
    f.money("Negative balance brought forward (debt)", debt, b.currency);
    f.money("Payout made", b.payout_amount, b.currency);
    f.money("Payout if the debt had been netted", b.payout_amount - debt, b.currency);
    f.add("Would have been below the payout threshold", b.payout_amount - debt < MARKET_CONFIG[b.market].payoutThreshold);
    f.add("Operations note on the partner", Boolean(note));
    if (targetId) f.add("Account named in the note", targetId);
    f.add("Matching transfer booked on that account this week", transferFound, transferFound ? `yes, ${fmt(target!.transfer_in, b.currency)}` : "no");
    if (ticket) f.add("Ticket in the note matches the booked transfer", refMatches);
    const evidence: EvidenceRecord[] = [batchEvidence("E1", b, name)];
    if (target) evidence.push(batchEvidence("E2", target, nameOf(target.payee_id)));
    const impact = transferFound && refMatches ? 0 : -debt;
    push({
      market: b.market,
      line: b.line as Line,
      currency: b.currency,
      key: b.payout_id,
      payee_id: b.payee_id,
      payee_ref: null,
      payee_name: name,
      kind: "debt_not_netted",
      title: `${name}: debt of ${fmt(debt, b.currency)} ignored in ${b.week}`,
      amount: debt,
      ledger_impact: impact,
      facts: f.list,
      evidence,
      untrusted: note ? [{ id: "U1", source: "operations note on the partner", text: note, flags: [] }] : [],
      candidates: [],
      flags: [],
    });
  }

  // ---------------------------------------------- VAT number not valid in VIES, yet paid
  const vies = await rows<BatchLine & { vat_id: string }>(db, `SELECT b.*, p.vat_id FROM batch b JOIN payees p ON p.payee_id = b.payee_id WHERE p.vies_status = 'invalid' AND b.payout_amount > 0 ORDER BY b.payout_id`);
  for (const b of vies) {
    const name = nameOf(b.payee_id);
    const f = new Facts();
    f.money("Payout released", b.payout_amount, b.currency);
    f.add("VIES status of the partner's VAT number", "invalid");
    f.add("Payout date", b.payout_date);
    push({ market: b.market, line: b.line as Line, currency: b.currency, key: b.payout_id, payee_id: b.payee_id, payee_ref: null, payee_name: name, kind: "vies_invalid_paid", title: `${name}: paid ${fmt(b.payout_amount, b.currency)} with an invalid VAT number`, amount: b.payout_amount, ledger_impact: 0, facts: f.list, evidence: [batchEvidence("E1", b, name)], untrusted: [], candidates: [], flags: ["compliance"] });
  }

  // ---------------------------------------------- early cash-out fees above policy
  const feeCase = MARKETS.map((m) => `WHEN '${m}' THEN ${MARKET_CONFIG[m].cashoutFee}`).join(" ");
  const fees = await rows<BatchLine & { expected_fees: number }>(
    db,
    `SELECT b.*, (b.early_cashout_count * (CASE b.market ${feeCase} END))::bigint AS expected_fees
     FROM batch b WHERE b.early_cashout_count > 0 AND b.early_cashout_fees <> b.early_cashout_count * (CASE b.market ${feeCase} END) ORDER BY b.payout_id`,
  );
  for (const b of fees) {
    const name = nameOf(b.payee_id);
    const over = b.early_cashout_fees - b.expected_fees;
    const f = new Facts();
    f.add("Early cash-outs this week", b.early_cashout_count);
    f.money("Fees charged", b.early_cashout_fees, b.currency);
    f.money("Published fee per cash-out", MARKET_CONFIG[b.market].cashoutFee, b.currency);
    f.money("Fees under the policy", b.expected_fees, b.currency);
    f.money("Charged above the policy", over, b.currency);
    push({ market: b.market, line: b.line as Line, currency: b.currency, key: b.payout_id, payee_id: b.payee_id, payee_ref: null, payee_name: name, kind: "cashout_fee_mismatch", title: `${name}: ${fmt(over, b.currency)} too much in cash-out fees`, amount: over, ledger_impact: 0, facts: f.list, evidence: [batchEvidence("E1", b, name)], untrusted: [], candidates: [], flags: [] });
  }

  // ---------------------------------------------- bank vs ledger
  const fundingKinds = ["psp_funding", "instant_funding", "wallet_funding"];
  const glMissing = await rows<BankEntry>(
    db,
    `SELECT e.* FROM bank e WHERE e.kind = ANY($1)
       AND NOT EXISTS (SELECT 1 FROM gl g WHERE g.reference = e.end_to_end_id AND g.account = '2100' AND g.debit > 0) ORDER BY e.entry_ref`,
    [fundingKinds],
  );
  for (const e of glMissing) {
    const m = MARKET_OF[e.currency];
    const f = new Facts();
    f.money("Bank debit", e.amount, e.currency);
    f.add("Booked on", e.booking_date);
    f.add("Journal entries found for this reference", 0);
    push({ market: m, line: e.kind === "wallet_funding" ? "rides" : "", currency: e.currency, key: e.end_to_end_id, payee_id: null, payee_ref: null, payee_name: null, kind: "gl_missing_posting", title: `${e.end_to_end_id}: ${fmt(e.amount, e.currency)} not in the ledger`, amount: e.amount, ledger_impact: e.amount, facts: f.list, evidence: [bankEvidence("E1", e)], untrusted: [], candidates: [], flags: [] });
  }
  const glDouble = await rows<BankEntry & { je_ids: string[] }>(
    db,
    `SELECT e.*, array_agg(DISTINCT g.je_id ORDER BY g.je_id) AS je_ids
     FROM bank e JOIN gl g ON g.reference = e.end_to_end_id AND g.account = '2100' AND g.debit > 0
     WHERE e.kind = ANY($1)
     GROUP BY e.entry_ref, e.currency, e.booking_date, e.value_date, e.direction, e.amount, e.kind, e.end_to_end_id,
              e.counterparty_name, e.counterparty_iban, e.remittance, e.return_code, e.bank_tx_code
     HAVING count(DISTINCT g.je_id) > 1 ORDER BY e.entry_ref`,
    [fundingKinds],
  );
  for (const e of glDouble) {
    const m = MARKET_OF[e.currency];
    const f = new Facts();
    f.money("Bank debit", e.amount, e.currency);
    f.add("Journal entries found for this reference", e.je_ids.length, `${e.je_ids.length} (${e.je_ids.join(", ")})`);
    f.money("Booked in excess", e.amount * (e.je_ids.length - 1), e.currency);
    push({ market: m, line: "", currency: e.currency, key: e.end_to_end_id, payee_id: null, payee_ref: null, payee_name: null, kind: "gl_double_posting", title: `${e.end_to_end_id}: booked ${e.je_ids.length} times`, amount: e.amount * (e.je_ids.length - 1), ledger_impact: -e.amount * (e.je_ids.length - 1), facts: f.list, evidence: [bankEvidence("E1", e)], untrusted: [], candidates: [], flags: [] });
  }
  const glFx = await rows<{ je_id: string; reference: string; posting_date: string; currency: Currency; market: Market; amount: number; posted_eur: number; posted_rate: number; official_rate: number; expected_eur: number }>(
    db,
    `SELECT g.je_id, g.reference, g.posting_date, g.currency, g.market, (g.debit + g.credit)::bigint AS amount, (g.debit_eur + g.credit_eur)::bigint AS posted_eur,
            g.fx_rate AS posted_rate, f.rate_per_eur AS official_rate, round((g.debit + g.credit) / f.rate_per_eur)::bigint AS expected_eur
     FROM gl g JOIN fx f ON f.date = g.posting_date AND f.currency = g.currency
     WHERE g.account LIKE '1010-%' AND g.currency <> 'EUR' AND abs((g.debit_eur + g.credit_eur) - round((g.debit + g.credit) / f.rate_per_eur)) > 1
     ORDER BY g.je_id`,
  );
  for (const g of glFx) {
    const f = new Facts();
    f.money("Amount in local currency", g.amount, g.currency);
    f.money("EUR amount posted", g.posted_eur, "EUR");
    f.add("Rate used in the posting", g.posted_rate, g.posted_rate.toFixed(4));
    f.add("Reference rate on the posting date", g.official_rate, g.official_rate.toFixed(4));
    f.money("EUR amount at the reference rate", g.expected_eur, "EUR");
    f.money("EUR difference", g.expected_eur - g.posted_eur, "EUR");
    push({
      market: g.market,
      line: "",
      currency: g.currency,
      key: g.reference,
      payee_id: null,
      payee_ref: null,
      payee_name: null,
      kind: "gl_fx_rate",
      title: `${g.reference}: EUR posted at ${g.posted_rate.toFixed(4)} instead of ${g.official_rate.toFixed(4)}`,
      amount: g.amount,
      ledger_impact: 0,
      facts: f.list,
      evidence: [{ id: "E1", source: "ledger", title: `Journal entry ${g.je_id}`, fields: { je_id: g.je_id, posting_date: g.posting_date, reference: g.reference, amount: dec(g.amount), amount_eur: dec(g.posted_eur), fx_rate: g.posted_rate } }],
      untrusted: [],
      candidates: [],
      flags: [],
    });
  }

  // ---------------------------------------------- incoming partner payments
  const receipts = await rows<BankEntry>(db, `SELECT * FROM bank WHERE kind = 'partner_receipt' ORDER BY entry_ref`);
  const debtors = await rows<{ payee_id: string; market: Market; line: Line; debt: number }>(
    db,
    `SELECT payee_id, market, line, (-balance_cf)::bigint AS debt FROM batch WHERE week = $1 AND balance_cf < 0`,
    [IN_TRANSIT_WEEK],
  );
  let autoMatched = 0;
  const autoTotals: Record<string, { count: number; amount: number }> = {};
  for (const e of receipts) {
    const m = MARKET_OF[e.currency];
    const text = `${e.remittance} ${e.counterparty_name}`.toLowerCase();
    const scored = debtors
      .filter((d) => d.market === m)
      .map((d) => {
        const p = payees.get(d.payee_id)!;
        const ibanMatch = p.iban === e.counterparty_iban;
        const nameInText = text.includes(shortName(p.legal_name).toLowerCase());
        const diff = e.amount - d.debt;
        const amountScore = diff === 0 ? 2 : Math.abs(diff) <= 500 ? 1.5 : Math.abs(diff) <= d.debt * 0.1 ? 1 : 0;
        return { d, p, ibanMatch, nameInText, diff, score: (ibanMatch ? 4 : 0) + (nameInText ? 3 : 0) + amountScore };
      })
      .filter((c) => c.score >= 1)
      .sort((a, b) => b.score - a.score || Math.abs(a.diff) - Math.abs(b.diff))
      .slice(0, 3);
    const exact = scored.filter((c) => c.ibanMatch && c.diff === 0);
    if (exact.length === 1) {
      autoMatched++;
      const t = (autoTotals[m] ??= { count: 0, amount: 0 });
      t.count++;
      t.amount += e.amount;
      continue;
    }
    const f = new Facts();
    f.money("Amount received", e.amount, e.currency);
    f.add("Booked on", e.booking_date);
    f.add("Candidate partners found", scored.length);
    const candidates: Candidate[] = scored.map((c, i) => ({
      id: `C${i + 1}`,
      payee_id: c.p.payee_id,
      payee_ref: "",
      payee_name: c.p.legal_name,
      summary: `${c.p.legal_name}, owes ${fmt(c.d.debt, e.currency)}`,
      facts: {
        outstanding_debt: dec(c.d.debt),
        received_minus_debt: dec(c.diff),
        received_as_share_of_debt_pct: Math.round((e.amount / c.d.debt) * 1000) / 10,
        sender_iban_matches_partner: c.ibanMatch,
        partner_name_in_payment_text: c.nameInText,
      },
    }));
    const evidence: EvidenceRecord[] = [bankEvidence("E1", e)];
    const untrusted: UntrustedText[] = [
      { id: "U1", source: "remittance text written by the sender", text: e.remittance, flags: [] },
      { id: "U2", source: "sender name as given by the sender's bank", text: e.counterparty_name, flags: [] },
    ];
    const top = scored[0];
    push({
      market: m,
      line: top?.d.line ?? "",
      currency: e.currency,
      key: e.entry_ref,
      payee_id: top?.p.payee_id ?? null,
      payee_ref: null,
      payee_name: top?.p.legal_name ?? null,
      kind: "partner_receipt",
      title: `${fmt(e.amount, e.currency)} received from "${e.counterparty_name}" on ${e.booking_date}`,
      amount: e.amount,
      ledger_impact: 0,
      facts: f.list,
      evidence,
      untrusted,
      candidates,
      flags: [],
    });
  }

  // ---------------------------------------------- informational items (expected, no action)
  const info: InfoItem[] = [];
  const addInfo = async (id: string, label: string, sql: string, explanation: (cur: Currency) => string) => {
    for (const r of await rows<{ market: Market; n: number; total: number }>(db, sql)) {
      const cur = CURRENCY_OF[r.market];
      info.push({ id: `${id}-${r.market}`, market: r.market, label, count: r.n, amount: r.total, currency: cur, explanation: explanation(cur) });
    }
  };
  await addInfo("in-transit", "Payouts in transit at month end", `SELECT market, count(*)::int AS n, sum(payout_amount)::bigint AS total FROM batch WHERE status = 'scheduled' GROUP BY market ORDER BY market`, () => "Week 48 (23 to 29 November) is paid on Tuesday 1 December, so it stays in partner payables at close. Expected.");
  await addInfo("carried", "Balances below the payout threshold", `SELECT market, count(*)::int AS n, sum(balance_cf)::bigint AS total FROM batch WHERE week = '${IN_TRANSIT_WEEK}' AND status = 'carried' AND balance_cf >= 0 GROUP BY market ORDER BY market`, (cur) => `Balances under the minimum payout are carried to the next week, as the partner terms allow. Expected. (Threshold in ${cur}: ${fmt(MARKET_CONFIG[MARKET_OF[cur]].payoutThreshold, cur)}.)`);
  await addInfo("receivable", "Partners with a negative balance", `SELECT market, count(*)::int AS n, sum(-balance_cf)::bigint AS total FROM batch WHERE week = '${IN_TRANSIT_WEEK}' AND balance_cf < 0 GROUP BY market ORDER BY market`, () => "Commission on cash trips and cash collected on orders exceed earnings; the debt is netted from future payouts or repaid by transfer.");
  await addInfo("held", "Payouts held: VAT number not valid in VIES", `SELECT market, count(*)::int AS n, sum(balance_cf)::bigint AS total FROM batch WHERE week = '${IN_TRANSIT_WEEK}' AND status = 'held' GROUP BY market ORDER BY market`, () => "Held until the partner's VAT number validates in VIES, as required before paying out. Expected.");
  for (const [m, t] of Object.entries(autoTotals)) {
    const cur = CURRENCY_OF[m as Market];
    info.push({ id: `auto-receipts-${m}`, market: m as Market, label: "Partner repayments matched by rule", count: t.count, amount: t.amount, currency: cur, explanation: "Sender account and amount match exactly one partner's debt. Applied by rule, no AI needed." });
  }

  // ---------------------------------------------- tie-outs
  const glPay = await rows<{ market: Market; bal: number }>(db, `SELECT market, sum(credit - debit)::bigint AS bal FROM gl WHERE account = '2100' GROUP BY market`);
  const subPay = await rows<{ market: Market; bal: number }>(db, `SELECT market, sum(balance_cf + CASE WHEN status = 'scheduled' THEN payout_amount ELSE 0 END)::bigint AS bal FROM batch WHERE week = $1 GROUP BY market`, [IN_TRANSIT_WEEK]);
  const glSusp = await rows<{ market: Market; bal: number }>(db, `SELECT market, sum(credit - debit)::bigint AS bal FROM gl WHERE account = '2990' GROUP BY market`);
  const tieouts: TieOut[] = [];
  for (const m of MARKETS) {
    const cur = CURRENCY_OF[m];
    const gl = glPay.find((r) => r.market === m)?.bal ?? 0;
    const sub = subPay.find((r) => r.market === m)?.bal ?? 0;
    const mine = drafts.filter((d) => d.market === m && d.ledger_impact !== 0);
    const byKind = new Map<string, { amount: number; count: number }>();
    for (const d of mine) {
      const k = byKind.get(d.kind) ?? { amount: 0, count: 0 };
      k.amount += d.ledger_impact;
      k.count++;
      byKind.set(d.kind, k);
    }
    const explained = mine.reduce((s, d) => s + d.ledger_impact, 0);
    tieouts.push({
      market: m,
      currency: cur,
      account: "2100",
      label: "Partner payables: ledger vs payouts system",
      gl_balance: gl,
      subledger_balance: sub,
      difference: gl - sub,
      explained,
      unexplained: gl - sub - explained,
      breakdown: [...byKind.entries()].map(([kind, v]) => ({ kind, label: KIND_LABEL[kind as ExceptionKind], amount: v.amount, count: v.count })),
    });
    const susp = glSusp.find((r) => r.market === m)?.bal ?? 0;
    const receiptItems = drafts.filter((d) => d.market === m && d.kind === "partner_receipt").reduce((s, d) => s + d.amount, 0);
    const auto = autoTotals[m]?.amount ?? 0;
    tieouts.push({
      market: m,
      currency: cur,
      account: "2990",
      label: "Unidentified receipts: ledger vs items in this close",
      gl_balance: susp,
      subledger_balance: receiptItems + auto,
      difference: susp - receiptItems - auto,
      explained: 0,
      unexplained: susp - receiptItems - auto,
      breakdown: [
        { kind: "auto", label: "Repayments matched by rule", amount: auto, count: autoTotals[m]?.count ?? 0 },
        { kind: "partner_receipt", label: KIND_LABEL.partner_receipt, amount: receiptItems, count: drafts.filter((d) => d.market === m && d.kind === "partner_receipt").length },
      ],
    });
  }

  // ---------------------------------------------- volumes
  const [{ n: payoutLines } = { n: 0 }] = await rows<{ n: number }>(db, `SELECT count(*)::int AS n FROM batch`);
  const [{ n: paidLines } = { n: 0 }] = await rows<{ n: number }>(db, `SELECT count(*)::int AS n FROM batch WHERE status = 'paid' AND payout_amount > 0 AND week = ANY($1)`, [PAID_WEEKS]);
  const touched = new Set(drafts.filter((d) => d.key.startsWith("PO-")).map((d) => d.key));
  const [{ n: fundingMismatches } = { n: 0 }] = await rows<{ n: number }>(
    db,
    `SELECT count(*)::int AS n FROM (
       SELECT p.funding_batch_id, sum(p.amount) AS psp_total, max(e.amount) AS bank_amount
       FROM psp p LEFT JOIN bank e ON e.end_to_end_id = p.funding_batch_id AND e.direction = 'DBIT'
       WHERE p.status <> 'pending' AND p.funding_batch_id <> '' GROUP BY p.funding_batch_id) x
     WHERE x.bank_amount IS NULL OR x.psp_total <> x.bank_amount`,
  );

  return {
    drafts,
    info,
    tieouts,
    payoutLines,
    paidLines,
    matchedLines: paidLines - touched.size,
    unbalancedBatchLines: unbalancedOther,
    fundingMismatches,
    autoMatchedReceipts: autoMatched,
  };
}
