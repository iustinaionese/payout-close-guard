// Checks every model answer before anyone sees it. The central check: every
// number in the explanation must exist in the case data the code computed.

import { z } from "zod";
import { AI_ACTIONS, AI_CATEGORIES, TAXONOMY } from "../classify/taxonomy.js";
import type { DraftException } from "../pipeline/detect.js";
import type { ValidationCheck } from "../shared/run-types.js";

export const ModelAnswerSchema = z.object({
  category: z.enum(AI_CATEGORIES as [string, ...string[]]),
  action: z.enum(AI_ACTIONS as [string, ...string[]]),
  candidate_id: z.string().nullable(),
  explanation: z.string(),
  cited_facts: z.array(z.string()),
  cited_evidence: z.array(z.string()),
  confidence: z.number(),
  needs_human_reason: z.string().nullable(),
});
export type ModelAnswer = z.infer<typeof ModelAnswerSchema>;

const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const NUMBER = /(?<![\w.,])[-−]?\d{1,3}(?:[,.  ]\d{3})+(?:[.,]\d{1,2})?(?![\w])%?|(?<![\w.,])[-−]?\d+(?:[.,]\d+)?(?![\w])%?/g;

/** Every value a written number could stand for, e.g. "1,245" is 1245 or 1.245. */
export function readings(raw: string): number[] {
  const s = raw.replace(/%$/, "").replace("−", "-").replace(/[  ]/g, " ");
  const neg = s.startsWith("-");
  const body = neg ? s.slice(1) : s;
  const out = new Set<number>();
  const push = (v: number) => {
    if (Number.isFinite(v)) out.add(neg ? -v : v);
  };
  const lastSep = Math.max(body.lastIndexOf(","), body.lastIndexOf("."));
  if (lastSep === -1) push(Number(body.replace(/ /g, "")));
  else {
    const tail = body.slice(lastSep + 1);
    const head = body.slice(0, lastSep).replace(/[ ,.]/g, "");
    if (tail.length <= 2) push(Number(`${head}.${tail}`));
    else {
      push(Number(`${head}${tail}`));
      push(Number(`${head}.${tail}`));
    }
  }
  return [...out];
}

export function numbersIn(text: string): { raw: string; values: number[] }[] {
  const cleaned = text.replace(ISO_DATE, " ");
  return [...cleaned.matchAll(NUMBER)].map((m) => ({ raw: m[0].trim(), values: readings(m[0].trim()) }));
}

/** Every number the case data contains: fact values, evidence fields, candidate facts, dates' parts, texts. */
export function allowedNumbers(d: DraftException, extra: number[] = []): number[] {
  const set = new Set<number>(extra);
  const addText = (t: string) => {
    for (const date of t.match(ISO_DATE) ?? []) for (const part of date.split("-")) set.add(Number(part));
    for (const n of numbersIn(t)) for (const v of n.values) set.add(v);
  };
  for (const f of d.facts) {
    if (typeof f.value === "number") set.add(f.value);
    addText(f.display);
    if (typeof f.value === "string") addText(f.value);
  }
  for (const e of d.evidence) for (const v of Object.values(e.fields)) typeof v === "number" ? set.add(v) : typeof v === "string" ? addText(v) : null;
  for (const c of d.candidates) for (const v of Object.values(c.facts)) typeof v === "number" ? set.add(v) : null;
  for (const u of d.untrusted) addText(u.text);
  return [...set];
}

export function allDates(d: DraftException): Set<string> {
  const s = new Set<string>();
  const add = (t: string) => (t.match(ISO_DATE) ?? []).forEach((x) => s.add(x));
  d.facts.forEach((f) => add(`${f.display} ${String(f.value)}`));
  d.evidence.forEach((e) => Object.values(e.fields).forEach((v) => typeof v === "string" && add(v)));
  d.untrusted.forEach((u) => add(u.text));
  return s;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.0051 || Math.abs(Math.abs(a) - Math.abs(b)) < 0.0051;

export function verifyAnswer(answer: ModelAnswer, d: DraftException, extraNumbers: number[] = []): ValidationCheck[] {
  const tax = TAXONOMY[d.kind];
  const checks: ValidationCheck[] = [];
  const add = (id: string, label: string, ok: boolean, detail?: string) => checks.push({ id, label, ok, ...(detail ? { detail } : {}) });

  add("schema", "Answer matches the output schema", true);
  const catOk = answer.category in tax.categories;
  add("category", "Category belongs to this kind of case", catOk, catOk ? undefined : `"${answer.category}" is not a ${d.kind} category`);
  const actOk = catOk && (tax.actions[answer.category] ?? []).includes(answer.action);
  add("action", "Action is allowed for that category", actOk, actOk ? undefined : `"${answer.action}" is not allowed for "${answer.category}"`);

  if (d.kind === "partner_receipt") {
    const ids = new Set(d.candidates.map((c) => c.id));
    const ok = answer.category === "unidentified_receipt" ? answer.candidate_id === null : answer.candidate_id !== null && ids.has(answer.candidate_id);
    add("candidate", "Chosen partner is one of the candidates the code found", ok, ok ? undefined : `candidate_id ${JSON.stringify(answer.candidate_id)} with category ${answer.category}`);
  } else {
    add("candidate", "No candidate for this kind of case", answer.candidate_id === null, answer.candidate_id === null ? undefined : "candidate_id should be null");
  }

  const factIds = new Set(d.facts.map((f) => f.id));
  const evIds = new Set([...d.evidence.map((e) => e.id), ...d.untrusted.map((u) => u.id), ...d.candidates.map((c) => c.id)]);
  const badFacts = answer.cited_facts.filter((x) => !factIds.has(x));
  const badEv = answer.cited_evidence.filter((x) => !evIds.has(x));
  const citesOk = answer.cited_facts.length > 0 && badFacts.length === 0 && badEv.length === 0;
  add("citations", "Cites at least one fact, and only ids that exist", citesOk, citesOk ? undefined : `${answer.cited_facts.length === 0 ? "no fact cited; " : ""}${[...badFacts, ...badEv].length ? `unknown ids: ${[...badFacts, ...badEv].join(", ")}` : ""}`.trim());

  const allowed = allowedNumbers(d, extraNumbers);
  const ungrounded = numbersIn(answer.explanation).filter((n) => !n.values.some((v) => allowed.some((a) => near(a, v))));
  add(
    "numbers",
    "Every number in the explanation was computed by the code",
    ungrounded.length === 0,
    ungrounded.length ? `not in the case data: ${ungrounded.map((n) => n.raw).join(", ")}` : undefined,
  );
  const dates = allDates(d);
  const badDates = (answer.explanation.match(ISO_DATE) ?? []).filter((x) => !dates.has(x));
  add("dates", "Every date in the explanation is in the case data", badDates.length === 0, badDates.length ? `not in the case data: ${badDates.join(", ")}` : undefined);

  const conf = answer.confidence >= 0 && answer.confidence <= 1;
  add("confidence", "Confidence is between 0 and 1", conf, conf ? undefined : String(answer.confidence));
  const len = answer.explanation.trim().length;
  add("length", "Explanation is present and short", len > 0 && len <= 700, len > 700 ? `${len} characters` : len === 0 ? "empty" : undefined);
  return checks;
}
