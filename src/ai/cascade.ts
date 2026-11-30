// The judgement path for one case: a small, cheap model first; the large model
// only when the first answer fails a check, is not confident enough, touches a
// large amount or carries text aimed at an AI; a person when neither suffices.

import { MODELS, POLICY } from "../config.js";
import type { Payee } from "../domain/types.js";
import type { DraftException } from "../pipeline/detect.js";
import type { AiCallLog, AiStage, Assessment } from "../shared/run-types.js";
import { FatalGatewayError, MissingRecordingError, type Gateway } from "./gateway.js";
import { scanForInstructions } from "./injection.js";
import { buildUserPrompt } from "./prompt.js";
import type { Pseudonymizer } from "./pseudonymize.js";
import { ModelAnswerSchema, numbersIn, verifyAnswer, type ModelAnswer } from "./verify.js";

export interface CascadeContext {
  gateway: Gateway;
  system: string;
  payees: Map<string, Payee>;
  pseudo: Pseudonymizer;
  /** Numbers that appear in the policy and rulebook, which explanations may quote. */
  extraNumbers: number[];
  /** Cases whose first answer gets a deliberately wrong number, to prove the check catches it. */
  faultIds: Set<string>;
}

export interface CascadeResult {
  assessment: Assessment;
  calls: AiCallLog[];
  flags: string[];
  prompt: string;
}

/** Changes one number in the explanation by +9%, the way a hallucinated figure would look. */
export function injectNumberFault(a: ModelAnswer): ModelAnswer {
  const n = numbersIn(a.explanation).find((x) => x.values.some((v) => Math.abs(v) >= 1));
  if (!n) return { ...a, explanation: `${a.explanation} The difference is 17.30.` };
  const v = n.values[0]! * 1.09;
  const wrong = v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return { ...a, explanation: a.explanation.replace(n.raw, wrong) };
}

const firstFail = (s: AiStage) => {
  const c = s.checks.find((x) => !x.ok);
  return c ? `${c.label.toLowerCase()}${c.detail ? ` (${c.detail})` : ""}` : "unknown";
};

export async function assessCase(d: DraftException, ctx: CascadeContext): Promise<CascadeResult> {
  const flags = new Set(d.flags);
  for (const u of d.untrusted) {
    u.flags = scanForInstructions(u.text);
    if (u.flags.length) flags.add("instruction_like_text");
  }
  const prompt = buildUserPrompt(d, ctx.payees, ctx.pseudo);
  const stages: AiStage[] = [];
  const calls: AiCallLog[] = [];

  const runStage = async (model: typeof MODELS.small | typeof MODELS.large, stage: "small" | "large"): Promise<AiStage> => {
    const effort = stage === "small" ? "low" : "medium";
    const empty = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, latency_ms: 0, cost_usd: 0 };
    let res;
    try {
      // Thinking and the answer share max_tokens on Claude 5.5; the limit is generous because only used tokens are billed.
      res = await ctx.gateway.call({ model, effort, system: ctx.system, user: prompt, maxTokens: stage === "small" ? 8_000 : 16_000, schemaName: "assessment" }, ModelAnswerSchema);
    } catch (err) {
      // A missing recording, a bad key or no credit stops the run; an outage sends the case to a person.
      if (err instanceof MissingRecordingError || err instanceof FatalGatewayError) throw err;
      return {
        model, category: "", action: "", candidate_id: null, confidence: 0, explanation: "", cited_facts: [], cited_evidence: [], needs_human_reason: null,
        valid: false, checks: [{ id: "api", label: "The model answered", ok: false, detail: err instanceof Error ? err.message : String(err) }],
        escalation_reason: null, stop_reason: "error", ...empty,
      };
    }
    calls.push({
      exception_id: d.id, model: res.servedModel, stage,
      input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens,
      cache_read_tokens: res.usage.cache_read_input_tokens, cache_write_tokens: res.usage.cache_creation_input_tokens,
      latency_ms: res.latencyMs, cost_usd: res.costUsd, replayed: res.replayed,
      ...(res.route ? { route: res.route } : {}),
    });
    const usage = {
      input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens,
      cache_read_tokens: res.usage.cache_read_input_tokens, cache_write_tokens: res.usage.cache_creation_input_tokens,
      latency_ms: res.latencyMs, cost_usd: res.costUsd,
      ...(res.route ? { route: res.route } : {}),
    };
    if (!res.parsed) {
      const why = res.refusal ? `the model declined (${res.refusal.category ?? "no category"})` : (res.parseError ?? "no answer");
      return {
        model: res.servedModel, category: "", action: "", candidate_id: null, confidence: 0, explanation: "", cited_facts: [], cited_evidence: [], needs_human_reason: null,
        valid: false, checks: [{ id: "schema", label: "Answer matches the output schema", ok: false, detail: why }], escalation_reason: null, stop_reason: res.stopReason, ...usage,
      };
    }
    let answer = res.parsed;
    const fault = stage === "small" && ctx.faultIds.has(d.id);
    if (fault) answer = injectNumberFault(answer);
    const checks = verifyAnswer(answer, d, ctx.extraNumbers);
    return { model: res.servedModel, ...answer, valid: checks.every((c) => c.ok), checks, escalation_reason: null, stop_reason: res.stopReason, ...usage, ...(fault ? { fault_injected: true } : {}) };
  };

  const first = await runStage(MODELS.small, "small");
  stages.push(first);
  const reasons: string[] = [];
  if (!first.valid) reasons.push(`the first answer failed a check: ${firstFail(first)}`);
  if (first.valid && first.confidence < POLICY.escalateBelowConfidence) reasons.push(`confidence ${first.confidence.toFixed(2)} is below ${POLICY.escalateBelowConfidence}`);
  if (flags.has("instruction_like_text")) reasons.push("the payment text addresses an AI system");
  if (d.amount_eur > POLICY.twoApprovalsAboveEur * 100) reasons.push(`the amount is above EUR ${POLICY.twoApprovalsAboveEur.toLocaleString("en-US")}`);

  let final = first;
  if (reasons.length) {
    first.escalation_reason = reasons.join("; ");
    final = await runStage(MODELS.large, "large");
    stages.push(final);
  }

  const confident = final.valid && final.confidence >= POLICY.humanBelowConfidence;
  const assessment: Assessment = confident
    ? {
        source: "ai",
        category: final.category,
        action: final.action,
        explanation: final.explanation,
        cited_facts: final.cited_facts,
        cited_evidence: final.cited_evidence,
        candidate_id: final.candidate_id,
        confidence: final.confidence,
        model: final.model,
        stages,
        needs_human_reason: final.needs_human_reason,
      }
    : {
        source: "human",
        category: final.valid ? final.category : "unresolved",
        action: final.valid ? final.action : "investigate",
        explanation: final.valid ? final.explanation : "No answer passed the checks. A person investigates this case; everything already checked is listed below.",
        cited_facts: final.valid ? final.cited_facts : [],
        cited_evidence: final.valid ? final.cited_evidence : [],
        candidate_id: final.valid ? final.candidate_id : null,
        confidence: final.valid ? final.confidence : null,
        model: final.model,
        stages,
        needs_human_reason: final.valid
          ? `confidence ${final.confidence.toFixed(2)} is below ${POLICY.humanBelowConfidence}${final.needs_human_reason ? `: ${final.needs_human_reason}` : ""}`
          : `no validated answer: ${firstFail(final)}`,
      };
  return { assessment, calls, flags: [...flags], prompt };
}
