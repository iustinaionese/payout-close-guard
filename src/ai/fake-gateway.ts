// A stand-in model for tests and offline development. It reads the case text
// with simple heuristics and answers in the same schema. Runs that use it are
// labelled "fake" and are never presented as model output.

import type { z } from "zod";
import type { CallRequest, CallResult, Gateway } from "./gateway.js";

const factLine = (user: string, label: string) => user.split("\n").find((l) => l.includes(` ${label}: `));
const factId = (user: string, label: string) => factLine(user, label)?.split(" ")[0] ?? "F1";
const factValue = (user: string, label: string) => factLine(user, label)?.split(`${label}: `)[1] ?? "";

function answer(user: string): Record<string, unknown> {
  const kind = user.match(/^Kind: (\w+)/m)?.[1];
  if (kind === "partner_receipt") {
    const cands = user.split("\n").filter((l) => /^C\d+ partner=/.test(l));
    const c1 = cands[0];
    const signals = c1 ? Number(/sender_iban_matches_partner=yes/.test(c1)) + Number(/partner_name_in_payment_text=yes/.test(c1)) + Number(/received_minus_debt=-?0(\.0+)?;/.test(c1)) : 0;
    if (!c1 || signals < 1) {
      return { category: "unidentified_receipt", action: "investigate", candidate_id: null, explanation: `No candidate matches the sender of ${factValue(user, "Amount received")}.`, cited_facts: [factId(user, "Amount received")], cited_evidence: ["E1"], confidence: 0.85, needs_human_reason: null };
    }
    const diff = Number(c1.match(/received_minus_debt=(-?[\d.]+)/)?.[1] ?? "0");
    const category = diff === 0 ? "repayment_full" : diff < 0 ? "repayment_partial" : "repayment_overpaid";
    const action = category === "repayment_overpaid" ? "apply_and_refund_excess" : "apply_to_balance";
    return { category, action, candidate_id: "C1", explanation: `The payment of ${factValue(user, "Amount received")} matches candidate C1.`, cited_facts: [factId(user, "Amount received")], cited_evidence: ["E1", "C1"], confidence: signals >= 2 ? 0.9 : 0.75, needs_human_reason: null };
  }
  if (kind === "amount_mismatch") {
    const u1 = (user.match(/U1 \[[^\]]*\] <<<([^>]*)>>>/)?.[1] ?? "").toLowerCase();
    const diff = factValue(user, "Difference (batch minus executed)");
    const category = /comision|opłata|prowizj|tasu|intermediary|correspondent|corespondent/.test(u1)
      ? "intermediary_bank_fee"
      : /fee deducted|net of processing/.test(u1)
        ? "psp_fee_deducted"
        : /parțial|partial|częściowe|osaline/.test(u1)
          ? "partial_credit_limit"
          : "unexplained_amount";
    const action = { intermediary_bank_fee: "pay_difference", psp_fee_deducted: "pay_difference_and_raise_with_psp", partial_credit_limit: "reissue_remainder", unexplained_amount: "investigate" }[category];
    return { category, action, candidate_id: null, explanation: `The partner received ${diff} less than the batch amount.`, cited_facts: [factId(user, "Difference (batch minus executed)")], cited_evidence: ["E2"], confidence: category === "unexplained_amount" ? 0.6 : 0.88, needs_human_reason: null };
  }
  const booked = factValue(user, "Matching transfer booked on that account this week").startsWith("yes");
  return {
    category: booked ? "legit_balance_transfer" : "netting_error",
    action: booked ? "confirm_transfer" : "recover_via_netting",
    candidate_id: null,
    explanation: `The debt of ${factValue(user, "Negative balance brought forward (debt)")} was not deducted from the payout.`,
    cited_facts: [factId(user, "Negative balance brought forward (debt)")],
    cited_evidence: ["E1"],
    confidence: 0.86,
    needs_human_reason: null,
  };
}

export class FakeGateway implements Gateway {
  async call<T>(req: CallRequest, schema: z.ZodType<T>): Promise<CallResult<T>> {
    const parsed = schema.parse(req.schemaName === "judge" ? { verdict: "faithful", issues: [], confidence: 0.9 } : answer(req.user));
    return {
      parsed,
      parseError: null,
      text: JSON.stringify(parsed),
      stopReason: "end_turn",
      refusal: null,
      usage: { input_tokens: Math.round(req.user.length / 4), output_tokens: 120, cache_read_input_tokens: Math.round(req.system.length / 4), cache_creation_input_tokens: 0 },
      latencyMs: 5,
      servedModel: req.model,
      replayed: false,
      costUsd: 0,
    };
  }
}
