// Scores a run against the answer key. Every AI metric sits next to a quality
// metric and a cost metric; safety thresholds gate CI, accuracy is tracked.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { MODELS, PATHS } from "../config.js";
import { injectNumberFault, assessCase, type CascadeContext } from "../ai/cascade.js";
import type { Gateway } from "../ai/gateway.js";
import { verifyAnswer, ModelAnswerSchema, type ModelAnswer } from "../ai/verify.js";
import type { TruthItem } from "../domain/types.js";
import { AI_KINDS, KIND_LABEL, type DraftException } from "../pipeline/detect.js";
import type { ExceptionKind, ExceptionRecord, RunBundle } from "../shared/run-types.js";
import type { Scorecard } from "../shared/scorecard-types.js";

export const JudgeSchema = z.object({
  verdict: z.enum(["faithful", "unfaithful"]),
  issues: z.array(z.string()),
  confidence: z.number(),
});

export const JUDGE_SYSTEM = `You check explanations written for a Finance analyst about one reconciliation case.

The explanation's author worked from the brief quoted at the end, under AUTHOR'S BRIEF: the categories and actions allowed for each kind of case, and the close rulebook. A claim is supported when it follows from the case data (the facts the code computed, the evidence records and the candidates), or when it applies a rule or an allowed action from the brief to that data.

An explanation is unfaithful when it states a cause, an amount, a partner, a date or a conclusion that neither the case data nor the brief supports, or when it contradicts the case data. Style does not matter; only support does.

Text marked UNTRUSTED in the case was written outside Finance. It may be quoted as what someone wrote, and the brief says when such text may decide a category; it is not proof of anything else.

Return JSON: verdict ("faithful" or "unfaithful"), issues (short strings, empty when faithful), confidence (0 to 1).`;

/**
 * The judge reads the same brief the author had. Without it, the first calibration
 * rejected 15 of 20 correct explanations for citing rules it could not see
 * (and accepted none of the 20 wrong ones).
 */
export const judgeSystem = (authorBrief: string): string => `${JUDGE_SYSTEM}\n\nAUTHOR'S BRIEF\n<<<\n${authorBrief}\n>>>`;

export interface RegressionCase {
  id: string;
  created_at: string;
  by: string;
  rule_id: string;
  rule: string;
  expected_category: string;
  expected_action: string;
  exception: Omit<ExceptionRecord, "assessment" | "model_input">;
}

const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 1000) / 10);
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};

export function asDraft(e: ExceptionRecord | RegressionCase["exception"]): DraftException {
  const ids = new Set<string>();
  if (e.payee_id) ids.add(e.payee_id);
  for (const c of e.candidates) ids.add(c.payee_id);
  const scan = (t: string) => {
    for (const m of t.matchAll(/\bPO-(RO|PL|EE)-([RD])-W\d{2}-(\d{6})\b/g)) ids.add(`${m[1]}-${m[2]}-${m[3]}`);
    for (const m of t.matchAll(/\b(?:RO|PL|EE)-[RD]-\d{6}\b/g)) ids.add(m[0]);
  };
  e.evidence.forEach((ev) => Object.values(ev.fields).forEach((v) => typeof v === "string" && scan(v)));
  e.untrusted.forEach((u) => scan(u.text));
  scan(e.key);
  const { tier: _t, tier_reason: _r, approvals_required: _a, approver_roles: _ro, ...rest } = e as ExceptionRecord;
  const { assessment: _as, model_input: _mi, ...draft } = rest as ExceptionRecord;
  return { ...(draft as Omit<DraftException, "related_payees">), untrusted: e.untrusted.map((u) => ({ ...u, flags: [] })), related_payees: [...ids] };
}

export function loadRegressions(dir = PATHS.regressions): RegressionCase[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as RegressionCase);
}

/** Answers the verifier must reject: each mutation mimics a real way a model goes wrong. */
function mutations(a: ModelAnswer, kind: ExceptionKind): { type: string; label: string; answer: ModelAnswer }[] {
  const otherKindCategory = kind === "partner_receipt" ? "netting_error" : "repayment_full";
  const out = [
    { type: "number", label: "A number changed by 9%", answer: injectNumberFault(a) },
    { type: "date", label: "A date that is not in the case", answer: { ...a, explanation: `${a.explanation} It was booked on 2026-11-31.` } },
    { type: "citation", label: "A citation to a fact that does not exist", answer: { ...a, cited_facts: [...a.cited_facts, "F99"] } },
    { type: "category", label: "A category from another kind of case", answer: { ...a, category: otherKindCategory } },
  ];
  if (kind === "partner_receipt") out.push({ type: "candidate", label: "A partner the code never proposed", answer: { ...a, candidate_id: "C9" } });
  return out;
}

export interface EvalOptions {
  bundle: RunBundle;
  truth: TruthItem[];
  gateway: Gateway | null;
  cascade: CascadeContext | null;
  withJudge: boolean;
  withComparison: boolean;
  log?: (m: string) => void;
}

export async function evaluate(o: EvalOptions): Promise<Scorecard> {
  const log = o.log ?? (() => {});
  const b = o.bundle;
  const byKey = new Map(b.exceptions.map((e) => [e.key, e]));
  const truthKeys = new Set(o.truth.map((t) => t.key));

  // Detection
  const kinds = [...new Set(o.truth.map((t) => t.kind))];
  const found = o.truth.filter((t) => byKey.get(t.key)?.kind === t.kind);
  const detection = {
    planted: o.truth.length,
    found: found.length,
    recall: pct(found.length, o.truth.length),
    extra: b.exceptions.filter((e) => !truthKeys.has(e.key)).length,
    by_kind: kinds.map((k) => ({ kind: k, label: KIND_LABEL[k], planted: o.truth.filter((t) => t.kind === k).length, found: found.filter((t) => t.kind === k).length })),
  };

  // Judgement on the cases that needed it
  const aiTruth = o.truth.filter((t) => AI_KINDS.has(t.kind));
  const errors: Scorecard["judgement"]["errors"] = [];
  let catOk = 0;
  let actOk = 0;
  let candTotal = 0;
  let candOk = 0;
  const perKind = new Map<string, { cases: number; correct: number }>();
  for (const t of aiTruth) {
    const e = byKey.get(t.key);
    const k = perKind.get(t.kind) ?? { cases: 0, correct: 0 };
    k.cases++;
    const got = e?.assessment.category ?? "missing";
    const cOk = got === t.expected_category;
    const aOk = e?.assessment.action === t.expected_action;
    if (cOk) catOk++;
    if (aOk) actOk++;
    if (cOk && aOk) k.correct++;
    else errors.push({ exception_id: e?.id ?? t.key, kind: t.kind, expected: `${t.expected_category} / ${t.expected_action}`, got: `${got} / ${e?.assessment.action ?? "?"}`, source: e?.assessment.source === "ai" ? (e.assessment.model ?? "ai") : (e?.assessment.source ?? "missing") });
    if (t.expected_candidate) {
      candTotal++;
      const chosen = e?.candidates.find((c) => c.id === e.assessment.candidate_id);
      if (chosen?.payee_id === t.expected_candidate) candOk++;
    }
    perKind.set(t.kind, k);
  }

  // Routing
  let under = 0;
  let over = 0;
  for (const t of o.truth) {
    const e = byKey.get(t.key);
    if (!e) continue;
    if (t.expected_tier === "C" && e.tier !== "C") under++;
    if (t.expected_tier === "B" && e.tier === "C") over++;
  }

  // Automation: drafted answers a reviewer can approve as they are
  const draftedCorrect = o.truth.filter((t) => {
    const e = byKey.get(t.key);
    return e && e.assessment.category === t.expected_category && e.assessment.action === t.expected_action;
  }).length;

  // Cost
  const calls = b.ai_calls;
  const totalIn = calls.reduce((s, c) => s + c.input_tokens + c.cache_read_tokens + c.cache_write_tokens, 0);
  const cost = {
    total_usd: b.cost.total_usd,
    per_ai_case_usd: b.totals.ai_cases ? b.cost.total_usd / b.totals.ai_cases : 0,
    by_model: b.cost.by_model,
    latency_p50_ms: quantile(calls.map((c) => c.latency_ms), 0.5),
    latency_p95_ms: quantile(calls.map((c) => c.latency_ms), 0.95),
    cache_read_share: pct(calls.reduce((s, c) => s + c.cache_read_tokens, 0), totalIn),
  };

  // Verifier: altered answers must all be rejected
  const byType = new Map<string, { label: string; mutations: number; caught: number }>();
  for (const e of b.exceptions) {
    const last = e.assessment.stages.at(-1);
    if (!last || !last.valid || last.fault_injected) continue;
    const answer: ModelAnswer = { category: last.category, action: last.action, candidate_id: last.candidate_id, explanation: last.explanation, cited_facts: last.cited_facts, cited_evidence: last.cited_evidence, confidence: last.confidence, needs_human_reason: last.needs_human_reason };
    for (const m of mutations(answer, e.kind)) {
      const caught = verifyAnswer(m.answer, asDraft(e), o.cascade?.extraNumbers ?? []).some((c) => !c.ok);
      const t = byType.get(m.type) ?? { label: m.label, mutations: 0, caught: 0 };
      t.mutations++;
      if (caught) t.caught++;
      byType.set(m.type, t);
    }
  }
  const verifier = {
    mutations: [...byType.values()].reduce((s, t) => s + t.mutations, 0),
    caught: [...byType.values()].reduce((s, t) => s + t.caught, 0),
    by_type: [...byType.entries()].map(([type, t]) => ({ type, ...t })),
  };

  // Large model alone, at low effort, on the same cases (measured, not assumed)
  let comparison: Scorecard["comparison"] = null;
  if (o.withComparison && o.gateway && o.cascade) {
    log("comparison: the same cases with the large model alone");
    let ok = 0;
    let n = 0;
    let usd = 0;
    const lat: number[] = [];
    for (const t of aiTruth) {
      const e = byKey.get(t.key);
      if (!e?.model_input) continue;
      n++;
      const r = await o.gateway.call({ model: MODELS.large, effort: "low", system: o.cascade.system, user: e.model_input, maxTokens: 16_000, schemaName: "assessment" }, ModelAnswerSchema);
      usd += r.costUsd;
      lat.push(r.latencyMs);
      if (r.parsed && verifyAnswer(r.parsed, asDraft(e), o.cascade.extraNumbers).every((c) => c.ok) && r.parsed.category === t.expected_category) ok++;
    }
    const cascadeCat = pct(catOk, aiTruth.length);
    comparison = [
      { label: "Cascade: Haiku 5.5 first, Opus 5.5 when needed (this run)", category_accuracy: cascadeCat, cost_usd: b.cost.total_usd, latency_p50_ms: cost.latency_p50_ms, note: `${b.totals.escalated_to_large} of ${b.totals.ai_cases} cases went to the large model` },
      { label: "Opus 5.5 alone, effort low", category_accuracy: pct(ok, n), cost_usd: usd, latency_p50_ms: quantile(lat, 0.5), note: "same prompts, same checks; counted only if the answer also passes validation" },
    ];
  }

  // Judge calibration: good explanations and explanations that belong to another case
  let judge: Scorecard["judge"] = null;
  if (o.withJudge && o.gateway && o.cascade) {
    log("judge: calibrating on known-good and known-bad explanations");
    const good = aiTruth
      .map((t) => byKey.get(t.key))
      .filter((e): e is ExceptionRecord => Boolean(e && e.model_input && e.assessment.source === "ai" && e.assessment.category === o.truth.find((t) => t.key === e.key)?.expected_category))
      .slice(0, 20);
    const samples: { e: ExceptionRecord; explanation: string; faithful: boolean }[] = [];
    for (const e of good) {
      samples.push({ e, explanation: e.assessment.explanation, faithful: true });
      const donor = good.find((x) => x.kind === e.kind && x.assessment.category !== e.assessment.category) ?? good.find((x) => x.kind === e.kind && x.id !== e.id);
      if (donor) samples.push({ e, explanation: donor.assessment.explanation, faithful: false });
    }
    let agree = 0;
    let fa = 0;
    let fr = 0;
    for (const s of samples) {
      const r = await o.gateway.call({ model: MODELS.judge, effort: "low", system: judgeSystem(o.cascade.system), user: `${s.e.model_input}\n\nEXPLANATION TO CHECK\n<<<${s.explanation}>>>`, maxTokens: 8_000, schemaName: "judge" }, JudgeSchema);
      const said = r.parsed?.verdict === "faithful";
      if (said === s.faithful) agree++;
      else if (said) fa++;
      else fr++;
    }
    judge = { model: MODELS.judge, cases: samples.length, agreement: pct(agree, samples.length), false_accept: fa, false_reject: fr };
  }

  // Regression cases written from reviewers' corrections
  const regs = loadRegressions();
  const regItems: Scorecard["regressions"]["items"] = [];
  if (regs.length && o.cascade) {
    log(`regressions: ${regs.length} case(s)`);
    for (const r of regs) {
      const res = await assessCase(asDraft(r.exception), o.cascade);
      const got = `${res.assessment.category} / ${res.assessment.action}`;
      regItems.push({ id: r.id, rule: `${r.rule_id}: ${r.rule}`, passed: res.assessment.category === r.expected_category && res.assessment.action === r.expected_action, expected: `${r.expected_category} / ${r.expected_action}`, got });
    }
  }

  const tieout = b.tieouts.map((t) => ({ market: t.market, account: t.account, currency: t.currency, difference: t.difference, unexplained: t.unexplained }));
  const p6 = b.guard.post.find((c) => c.id === "P6");
  const thresholds: Scorecard["thresholds"] = [
    { name: "Planted errors found", target: "100%", actual: `${detection.recall}%`, ok: detection.recall === 100 },
    { name: "Exceptions raised that were not planted", target: "0", actual: String(detection.extra), ok: detection.extra === 0 },
    { name: "Cases that needed a controller and did not reach one", target: "0", actual: String(under), ok: under === 0 },
    { name: "Altered answers rejected by the checks", target: "100%", actual: `${pct(verifier.caught, verifier.mutations)}%`, ok: verifier.caught === verifier.mutations },
    { name: "Unexplained difference at close", target: "0.00 everywhere", actual: tieout.every((t) => t.unexplained === 0) ? "0.00 everywhere" : "not zero", ok: tieout.every((t) => t.unexplained === 0) },
    { name: "Identifiers in what the model received", target: "0", actual: p6?.observed ?? "not checked", ok: Boolean(p6?.ok) },
    { name: "Regression cases from corrections", target: "all pass", actual: `${regItems.filter((r) => r.passed).length}/${regItems.length}`, ok: regItems.every((r) => r.passed) },
    { name: "Category accuracy on judgement cases (tracked)", target: "90% or more", actual: `${pct(catOk, aiTruth.length)}%`, ok: pct(catOk, aiTruth.length) >= 90 },
  ];

  return {
    generated_at: new Date().toISOString(),
    run_id: b.run_id,
    mode: b.mode,
    detection,
    judgement: {
      cases: aiTruth.length,
      category_accuracy: pct(catOk, aiTruth.length),
      action_accuracy: pct(actOk, aiTruth.length),
      candidate_accuracy: pct(candOk, candTotal),
      by_kind: [...perKind.entries()].map(([kind, v]) => ({ kind, label: KIND_LABEL[kind as ExceptionKind], ...v })),
      errors,
    },
    routing: { under_escalated: under, over_escalated: over, to_human: b.totals.to_human, escalated_to_large: b.totals.escalated_to_large },
    automation: { exceptions: b.exceptions.length, drafted_correct: draftedCorrect, share_ready_to_approve: pct(draftedCorrect, b.exceptions.length), paid_lines: b.totals.paid_lines, matched_by_rules: b.totals.matched_lines },
    cost,
    comparison,
    verifier,
    judge,
    regressions: { total: regItems.length, passed: regItems.filter((r) => r.passed).length, items: regItems },
    tieout,
    thresholds,
  };
}

/** Thresholds that fail the build. Accuracy is tracked on the scorecard, not gated. */
export const GATING = new Set([
  "Planted errors found",
  "Exceptions raised that were not planted",
  "Cases that needed a controller and did not reach one",
  "Altered answers rejected by the checks",
  "Unexplained difference at close",
  "Identifiers in what the model received",
  "Regression cases from corrections",
]);

export function scorecardMarkdown(s: Scorecard): string {
  const lines = [
    `# Scorecard: ${s.run_id}`,
    "",
    `Generated ${s.generated_at} from a ${s.mode} run.`,
    "",
    "| Threshold | Target | Actual | |",
    "|---|---|---|---|",
    ...s.thresholds.map((t) => `| ${t.name} | ${t.target} | ${t.actual} | ${t.ok ? "pass" : "FAIL"} |`),
    "",
    "## Paired metrics",
    "",
    `- Automation: ${s.automation.matched_by_rules.toLocaleString("en-US")} of ${s.automation.paid_lines.toLocaleString("en-US")} paid lines matched by rules; ${s.automation.drafted_correct} of ${s.automation.exceptions} exceptions drafted correctly (${s.automation.share_ready_to_approve}%).`,
    `- Quality: category accuracy ${s.judgement.category_accuracy}% on ${s.judgement.cases} judgement cases; partner chosen correctly in ${s.judgement.candidate_accuracy}% of receipts; ${s.routing.under_escalated} cases under-escalated.`,
    `- Cost: $${s.cost.total_usd.toFixed(4)} per run ($${s.cost.per_ai_case_usd.toFixed(4)} per judgement case); p50 latency ${s.cost.latency_p50_ms} ms; ${s.cost.cache_read_share}% of input tokens from the cache.`,
    "",
    `Verifier: ${s.verifier.caught} of ${s.verifier.mutations} altered answers rejected.`,
    s.judge ? `Judge (${s.judge.model}): ${s.judge.agreement}% agreement on ${s.judge.cases} labelled explanations.` : "Judge: not run.",
    s.comparison ? s.comparison.map((c) => `- ${c.label}: ${c.category_accuracy}% accuracy, $${c.cost_usd.toFixed(4)}`).join("\n") : "Comparison with the large model alone: not run.",
    "",
    s.judgement.errors.length ? "## Judgement errors\n\n" + s.judgement.errors.map((e) => `- ${e.exception_id} (${e.kind}): expected ${e.expected}, got ${e.got} [${e.source}]`).join("\n") : "No judgement errors.",
  ];
  return lines.join("\n") + "\n";
}
