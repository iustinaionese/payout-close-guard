// Today's mistake becomes tomorrow's guardrail: a reviewer's correction writes a
// rule into the rulebook and a regression case into evals/regressions, then the
// model is asked again with the new rule. The eval runs every regression case,
// so the same mistake cannot come back without failing the build.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PATHS } from "../config.js";
import { assessCase, type CascadeContext } from "../ai/cascade.js";
import { buildSystemPrompt, loadRulebook } from "../ai/prompt.js";
import { numbersIn } from "../ai/verify.js";
import { decideTier } from "../classify/policy.js";
import { TAXONOMY } from "../classify/taxonomy.js";
import { AI_KINDS } from "../pipeline/detect.js";
import { actorById } from "../shared/events.js";
import type { ExceptionRecord, RunBundle } from "../shared/run-types.js";
import { asDraft, type RegressionCase } from "./evaluate.js";

export interface CorrectionResult {
  rule_id: string;
  rule_line: string;
  regression_path: string;
  regression: RegressionCase;
  rerun: ExceptionRecord | null;
  rerun_error: string | null;
}

export function nextRuleId(rulebook: string): string {
  const used = new Set([...rulebook.matchAll(/^R-(\d{3})\b/gm)].map((m) => Number(m[1])));
  let n = 1;
  while (used.has(n)) n++;
  return `R-${String(n).padStart(3, "0")}`;
}

export async function applyCorrection(args: {
  bundle: RunBundle;
  exceptionId: string;
  category: string;
  action: string;
  rule: string;
  actor: string;
  baseContext: Omit<CascadeContext, "system" | "extraNumbers"> | null;
  rulebookPath?: string;
  regressionsDir?: string;
  now?: Date;
}): Promise<CorrectionResult> {
  const e = args.bundle.exceptions.find((x) => x.id === args.exceptionId);
  if (!e) throw new Error("Unknown exception.");
  const tax = TAXONOMY[e.kind];
  if (!(args.category in tax.categories)) throw new Error(`"${args.category}" is not a category for ${e.kind}.`);
  if (!(tax.actions[args.category] ?? []).includes(args.action)) throw new Error(`"${args.action}" is not allowed for ${args.category}.`);
  const rule = args.rule.trim().replace(/\s+/g, " ");
  if (rule.length < 20) throw new Error("Write the rule as a full sentence, so the next reviewer understands it.");
  const who = actorById(args.actor)?.name ?? args.actor;
  const date = (args.now ?? new Date()).toISOString().slice(0, 10);
  const rulebookPath = args.rulebookPath ?? PATHS.rulebook;

  const rulebook = loadRulebook(rulebookPath);
  const rule_id = nextRuleId(rulebook);
  const rule_line = `${rule_id} (${date}, from the correction of ${e.id} by ${who}) ${rule}\nWhy: ${e.id} was drafted as ${e.assessment.category} instead of ${args.category}.`;
  const updated = `${rulebook.trimEnd()}\n\n${rule_line}\n`;
  writeFileSync(rulebookPath, updated);

  const { assessment: _a, model_input: _m, ...snapshot } = e;
  const regression: RegressionCase = { id: e.id, created_at: (args.now ?? new Date()).toISOString(), by: who, rule_id, rule, expected_category: args.category, expected_action: args.action, exception: snapshot };
  const dir = args.regressionsDir ?? PATHS.regressions;
  mkdirSync(dir, { recursive: true });
  const regression_path = join(dir, `${e.id}.json`);
  writeFileSync(regression_path, JSON.stringify(regression, null, 2) + "\n");

  let rerun: ExceptionRecord | null = null;
  let rerun_error: string | null = null;
  if (args.baseContext && AI_KINDS.has(e.kind)) {
    try {
      const system = buildSystemPrompt(updated);
      const ctx: CascadeContext = { ...args.baseContext, system, extraNumbers: numbersIn(system).flatMap((x) => x.values) };
      const draft = asDraft(e);
      const r = await assessCase(draft, ctx);
      rerun = { ...e, flags: r.flags, model_input: r.prompt, assessment: r.assessment, ...decideTier({ ...draft, flags: r.flags }, r.assessment) };
    } catch (err) {
      rerun_error = err instanceof Error ? err.message : String(err);
    }
  }
  return { rule_id, rule_line, regression_path, regression, rerun, rerun_error };
}
