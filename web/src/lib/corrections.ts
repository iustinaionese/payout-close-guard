// What a reviewer's correction writes: a rulebook line the model reads on the next
// run, and a regression case that fails the eval if the same mistake returns.
// Live mode writes them on the server (src/evals/corrections.ts); recorded mode
// shows what would be written, in the same format and with the same rule ids.

import { actorById, type ExceptionRecord, type ReviewEvent, type RunBundle } from "./domain";

/** Mirrors RegressionCase in src/evals/evaluate.ts. */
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

export interface CorrectionPreview {
  rule_id: string;
  rule_line: string;
  regression_path: string;
  regression: RegressionCase;
}

export const RULE_TOO_SHORT = "Write the rule as a full sentence, so the next reviewer understands it.";

/** The server keeps rules on one line, so the page does the same before checking or sending them. */
export const normalizeRule = (rule: string): string => rule.trim().replace(/\s+/g, " ");

/** A corrected event stores its rule as "R-005: text", like the server does. */
export function splitRule(text: string): { rule_id: string | null; rule: string } {
  const m = /^(R-\d{3}):\s*([\s\S]*)$/.exec(text);
  return m && m[1] ? { rule_id: m[1], rule: m[2] ?? "" } : { rule_id: null, rule: text };
}

/** First free id after the rulebook this page was built with and the corrections already in the log. */
export function nextRuleId(events: ReviewEvent[]): string {
  const used = new Set<number>(__RULEBOOK_RULE_IDS__);
  for (const ev of events) {
    const id = ev.type === "corrected" ? splitRule(String(ev.payload.rule ?? "")).rule_id : null;
    if (id) used.add(Number(id.slice(2)));
  }
  let n = 1;
  while (used.has(n)) n++;
  return `R-${String(n).padStart(3, "0")}`;
}

function withoutModelFields(e: ExceptionRecord): RegressionCase["exception"] {
  const copy: Partial<ExceptionRecord> = { ...e };
  delete copy.assessment;
  delete copy.model_input;
  return copy as RegressionCase["exception"];
}

/** Rebuilds, from a corrected event, the rulebook line and regression case the server would write. */
export function previewOf(run: RunBundle, ev: ReviewEvent): CorrectionPreview | null {
  const ex = run.exceptions.find((x) => x.id === ev.exception_id);
  if (!ex || ev.type !== "corrected") return null;
  const { rule_id, rule } = splitRule(String(ev.payload.rule ?? ""));
  const id = rule_id ?? "R-000";
  const who = actorById(ev.actor)?.name ?? ev.actor;
  const category = String(ev.payload.category ?? "");
  return {
    rule_id: id,
    rule_line: `${id} (${ev.ts.slice(0, 10)}, from the correction of ${ex.id} by ${who}) ${rule}\nWhy: ${ex.id} was drafted as ${ex.assessment.category} instead of ${category}.`,
    regression_path: `evals/regressions/${ex.id}.json`,
    regression: {
      id: ex.id,
      created_at: ev.ts,
      by: who,
      rule_id: id,
      rule,
      expected_category: category,
      expected_action: String(ev.payload.action ?? ""),
      exception: withoutModelFields(ex),
    },
  };
}

const OVERPAID_TO_FULL =
  "If a payment exceeds the partner's debt by less than 5.00 in the local currency, treat it as repayment_full and apply it to the balance; the small excess stays on the partner's balance as credit.";

const quote = (t: string) => `"${t.length > 90 ? `${t.slice(0, 87)}...` : t}"`;

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** A short, case-specific description of the evidence, for the rule prefill. */
function evidenceSummary(e: ExceptionRecord): string {
  const fact = (id: string) => e.facts.find((f) => f.id === id);
  switch (e.kind) {
    case "partner_receipt": {
      const c = e.candidates.find((x) => x.id === e.assessment.candidate_id) ?? e.candidates[0];
      if (!c) return "no partner with an open debt shares a signal with the payment";
      const share = c.facts.received_as_share_of_debt_pct;
      const parts = [typeof share === "number" ? `a payment is ${share}% of the partner's debt` : "a payment arrives from a partner with a debt"];
      if (c.facts.sender_iban_matches_partner === true) parts.push("the sender account matches the partner");
      if (c.facts.partner_name_in_payment_text === true) parts.push("the partner's name is in the payment text");
      return joinAnd(parts);
    }
    case "amount_mismatch": {
      const detail = e.untrusted[0]?.text;
      const fee = fact("F6")?.value === true ? " and the difference equals the processor's contract fee" : "";
      return `the processor executed less than the batch${detail ? ` and the status detail reads ${quote(detail)}` : ""}${fee}`;
    }
    case "debt_not_netted": {
      const booked = fact("F6")?.value === true;
      const note = fact("F5")?.value === true;
      return `a negative balance was not netted${note ? ", an operations note mentions a transfer" : ""} and ${booked ? "the matching transfer is booked on the named account in the same week" : "no matching transfer is booked on the named account in the same week"}`;
    }
    default:
      return `the case is a ${e.kind_label.toLowerCase()}`;
  }
}

export function suggestRule(e: ExceptionRecord, category: string): string {
  if (!category) return "";
  if (e.kind === "partner_receipt" && category === "repayment_full" && e.assessment.category === "repayment_overpaid") return OVERPAID_TO_FULL;
  return `When ${evidenceSummary(e)}, the correct outcome is ${category}.`;
}
