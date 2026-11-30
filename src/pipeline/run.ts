// One close, end to end: read, guard, match, judge, tier, tie out, check the
// outputs against the inputs, and write a bundle the reviewers and the eval use.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLOSE_MONTH, FX_BASE, LINES, MODELS, POLICY, type Currency } from "../config.js";
import { decideTier } from "../classify/policy.js";
import { classifyByRule } from "../classify/rules.js";
import { assessCase, type CascadeContext } from "../ai/cascade.js";
import type { Gateway } from "../ai/gateway.js";
import { buildSystemPrompt, loadRulebook, promptSha } from "../ai/prompt.js";
import { Pseudonymizer } from "../ai/pseudonymize.js";
import { numbersIn } from "../ai/verify.js";
import { buildAlert, naiveReconcile, preChecks } from "../guard/checks.js";
import { sha256 } from "../lib/hash.js";
import { hasIdentifiers } from "../shared/pii.js";
import type { AiCallLog, CheckResult, ExceptionRecord, RunBundle, Tier } from "../shared/run-types.js";
import type { Scenario } from "../generator/write.js";
import { createDb } from "./db.js";
import { AI_KINDS, detect } from "./detect.js";
import { readSources, toTyped } from "./sources.js";

export interface RunOptions {
  scenario: Scenario;
  generatedDir: string;
  outDir: string;
  gateway: Gateway;
  mode: RunBundle["mode"];
  secret: string;
  seed: number;
  noGuard?: boolean;
  faultCount?: number;
  pspFaultRate?: number;
  rulebookPath?: string;
  log?: (msg: string) => void;
}


export async function runClose(opts: RunOptions): Promise<RunBundle> {
  const log = opts.log ?? (() => {});
  const dir = join(opts.generatedDir, opts.scenario);
  const rulebook = loadRulebook(opts.rulebookPath);
  const system = buildSystemPrompt(rulebook);
  const created_at = new Date().toISOString();

  log(`reading sources from ${dir}`);
  const raw = await readSources(dir, { pspFaultRate: opts.pspFaultRate });
  const runId = `RUN-${CLOSE_MONTH}-${opts.scenario}-${sha256(raw.files.map((f) => f.sha256).join("") + sha256(system)).slice(0, 8)}`;

  const base = {
    schema_version: 1 as const,
    run_id: runId,
    created_at,
    month: CLOSE_MONTH,
    scenario: opts.scenario,
    mode: opts.mode,
    config: {
      seed: opts.seed,
      models: { small: MODELS.small, large: MODELS.large, judge: MODELS.judge },
      rulebook_sha: sha256(rulebook).slice(0, 12),
      prompt_sha: promptSha(system),
      two_approvals_above_eur: POLICY.twoApprovalsAboveEur,
    },
    inputs: raw.files,
    connector: { pages: raw.psp.pages, retries: raw.psp.retries, invalid: raw.psp.invalid.length },
  };

  const pre = preChecks(raw);
  const failed = pre.filter((c) => !c.ok);
  log(`guard: ${pre.length - failed.length}/${pre.length} pre-run checks passed`);
  if (failed.length && !opts.noGuard) {
    const bundle: RunBundle = {
      ...base,
      status: "halted",
      guard: { pre, post: [], alerts: failed.map((c) => buildAlert(c, pre, raw, runId, { month: CLOSE_MONTH, test: opts.scenario !== "normal" })) },
      naive: naiveReconcile(raw),
      totals: { payout_lines: raw.csv["payout_batch.csv"]?.records.length ?? 0, paid_lines: 0, matched_lines: 0, matched_pct: 0, exceptions: 0, by_source: {}, by_tier: { A: 0, B: 0, C: 0 }, ai_cases: 0, escalated_to_large: 0, to_human: 0, partners_paid_late: 0 },
      tieouts: [],
      lines: LINES.map((line) => ({ line, state: "waiting" as const, exceptions: 0, ai_cases: 0 })),
      exceptions: [],
      info: [],
      ai_calls: [],
      cost: { total_usd: 0, by_model: {}, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 },
    };
    return writeBundle(bundle, opts.outDir);
  }

  const typed = toTyped(raw);
  log(`loading ${typed.batch.length} batch lines, ${typed.psp.length} processor records, ${typed.bank.length} bank entries into Postgres`);
  const db = await createDb(typed);
  const rate = (c: Currency) => typed.fx.find((f) => f.currency === c && f.date === "2026-11-30")?.rate_per_eur ?? FX_BASE[c];
  const rateEnd = { RON: rate("RON"), PLN: rate("PLN"), EUR: 1 } as Record<Currency, number>;
  const payees = new Map(typed.payees.map((p) => [p.payee_id, p]));
  const det = await detect(db, payees, rateEnd);
  await db.close();
  log(`matching: ${det.matchedLines} of ${det.paidLines} paid lines matched, ${det.drafts.length} exceptions`);

  const pseudo = new Pseudonymizer(opts.secret);
  const ctx: CascadeContext = {
    gateway: opts.gateway,
    system,
    payees,
    pseudo,
    extraNumbers: [...numbersIn(system).flatMap((x) => x.values)],
    faultIds: new Set(det.drafts.filter((d) => d.kind === "amount_mismatch").slice(0, opts.faultCount ?? 0).map((d) => d.id)),
  };

  const exceptions: ExceptionRecord[] = [];
  const calls: AiCallLog[] = [];
  const prompts: string[] = [];
  const aiDrafts = det.drafts.filter((d) => AI_KINDS.has(d.kind));
  let done = 0;
  for (const d of det.drafts) {
    let assessment;
    let flags = d.flags;
    let modelInput: string | null = null;
    if (AI_KINDS.has(d.kind)) {
      const r = await assessCase(d, ctx);
      assessment = r.assessment;
      flags = r.flags;
      modelInput = r.prompt;
      calls.push(...r.calls);
      prompts.push(r.prompt);
      done++;
      if (done % 10 === 0 || done === aiDrafts.length) log(`judgement: ${done}/${aiDrafts.length} cases`);
    } else {
      assessment = classifyByRule(d);
    }
    const chosen = assessment.candidate_id ? d.candidates.find((c) => c.id === assessment.candidate_id) : undefined;
    const payeeId = chosen ? chosen.payee_id : d.kind === "partner_receipt" ? null : d.payee_id;
    const { related_payees: _related, ...rest } = d;
    const record = {
      ...rest,
      flags,
      model_input: modelInput,
      payee_id: payeeId,
      payee_name: payeeId ? (payees.get(payeeId)?.legal_name ?? null) : null,
      payee_ref: payeeId ? pseudo.token("P", payeeId) : null,
      candidates: d.candidates.map((c) => ({ ...c, payee_ref: pseudo.token("P", c.payee_id) })),
      assessment,
    };
    exceptions.push({ ...record, ...decideTier({ ...d, flags }, assessment) });
  }

  // ---------------------------------------------- after matching: outputs against inputs
  const post: CheckResult[] = [];
  const addPost = (id: string, label: string, ok: boolean, expected: string, observed: string) => post.push({ id, label, ok, expected, observed, severity: "block" });
  const touchedPaid = new Set(exceptions.filter((e) => e.key.startsWith("PO-")).map((e) => e.key)).size;
  addPost("P1", "Every paid payout is matched or itemized", det.matchedLines + touchedPaid >= det.paidLines, `${det.paidLines.toLocaleString("en-US")} paid lines`, `${det.matchedLines.toLocaleString("en-US")} matched + ${touchedPaid} itemized`);
  const unexplained = det.tieouts.filter((t) => t.unexplained !== 0);
  addPost("P2", "Ledger and payouts system tie out, with every difference itemized", unexplained.length === 0, "0.00 unexplained in every market and account", unexplained.length ? unexplained.map((t) => `${t.market} ${t.account}: ${(t.unexplained / 100).toFixed(2)} ${t.currency}`).join("; ") : "0.00 unexplained in 3 markets, 2 accounts");
  addPost("P3", "Every batch line balances, except the itemized ones", det.unbalancedBatchLines === 0, "0 unexplained imbalances", `${det.unbalancedBatchLines} unexplained`);
  addPost("P4", "Processor funding equals the bank debits", det.fundingMismatches === 0, "every funding batch equal to its bank debit", `${det.fundingMismatches} differences`);
  const unvalidated = exceptions.filter((e) => e.assessment.source === "ai" && !e.assessment.stages.at(-1)?.valid);
  addPost("P5", "Every AI answer shown passed validation, or went to a person", unvalidated.length === 0, "0 unvalidated answers", `${unvalidated.length} unvalidated`);
  const leaks = prompts.filter(hasIdentifiers);
  addPost("P6", "No names, IBANs, emails or partner ids in what the model received", leaks.length === 0, "0 prompts with identifiers", `${leaks.length} of ${prompts.length} prompts`);

  const by_source: Record<string, number> = {};
  const by_tier: Record<Tier, number> = { A: 0, B: 0, C: 0 };
  for (const e of exceptions) {
    by_source[e.assessment.source] = (by_source[e.assessment.source] ?? 0) + 1;
    by_tier[e.tier]++;
  }
  by_tier.A = det.info.reduce((s, i) => s + i.count, 0);
  const cost = { total_usd: 0, by_model: {} as Record<string, number>, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 };
  for (const c of calls) {
    cost.total_usd += c.cost_usd;
    cost.by_model[c.model] = (cost.by_model[c.model] ?? 0) + c.cost_usd;
    cost.input_tokens += c.input_tokens;
    cost.output_tokens += c.output_tokens;
    cost.cache_read_tokens += c.cache_read_tokens;
  }

  const bundle: RunBundle = {
    ...base,
    status: post.every((c) => c.ok) ? "completed" : "blocked",
    guard: { pre, post, alerts: [] },
    naive: null,
    totals: {
      payout_lines: det.payoutLines,
      paid_lines: det.paidLines,
      matched_lines: det.matchedLines,
      matched_pct: Math.round((det.matchedLines / Math.max(1, det.paidLines)) * 10_000) / 100,
      exceptions: exceptions.length,
      by_source,
      by_tier,
      ai_cases: aiDrafts.length,
      escalated_to_large: exceptions.filter((e) => e.assessment.stages.length > 1).length,
      to_human: exceptions.filter((e) => e.assessment.source === "human").length,
      partners_paid_late: exceptions.filter((e) => e.flags.includes("partner_unpaid") || e.assessment.category === "partial_credit_limit").length,
    },
    tieouts: det.tieouts,
    lines: LINES.map((line) => ({
      line,
      state: "processed" as const,
      exceptions: exceptions.filter((e) => e.line === line).length,
      ai_cases: exceptions.filter((e) => e.line === line && AI_KINDS.has(e.kind)).length,
    })),
    exceptions,
    info: det.info,
    ai_calls: calls,
    cost,
  };
  return writeBundle(bundle, opts.outDir);
}

/** Writes the bundle, reads it back and proves the copy on disk is the one produced. */
function writeBundle(bundle: RunBundle, outDir: string): RunBundle {
  const dir = join(outDir, bundle.scenario);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "run.json");
  const text = JSON.stringify(bundle);
  writeFileSync(path, text);
  const back = readFileSync(path, "utf8");
  const parsed = JSON.parse(back) as RunBundle;
  const ok = sha256(back) === sha256(text) && parsed.exceptions.length === bundle.exceptions.length && parsed.guard.pre.length === bundle.guard.pre.length;
  if (bundle.status !== "halted") {
    bundle.guard.post.push({
      id: "P7",
      label: "The run file on disk is the one produced, read back and compared",
      ok,
      expected: `${bundle.exceptions.length} exceptions, same SHA-256`,
      observed: ok ? `${parsed.exceptions.length} exceptions, SHA-256 ${sha256(back).slice(0, 12)}` : "mismatch",
      severity: "block",
    });
    if (!ok) bundle.status = "blocked";
    writeFileSync(path, JSON.stringify(bundle));
  }
  return bundle;
}
