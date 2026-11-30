// Kinds where a rule is enough. The explanation is a template filled with the
// numbers the code computed; no model is involved.

import type { Assessment, Fact } from "../shared/run-types.js";
import type { DraftException } from "../pipeline/detect.js";

const v = (facts: Fact[], label: string): string => facts.find((f) => f.label === label)?.display ?? "?";
const id = (facts: Fact[], label: string): string => facts.find((f) => f.label === label)?.id ?? "";

function rule(category: string, action: string, explanation: string, cited: string[]): Assessment {
  return {
    source: "rule",
    category,
    action,
    explanation,
    cited_facts: cited.filter(Boolean),
    cited_evidence: ["E1"],
    candidate_id: null,
    confidence: 1,
    model: null,
    stages: [],
    needs_human_reason: null,
  };
}

export function classifyByRule(d: DraftException): Assessment {
  const f = d.facts;
  switch (d.kind) {
    case "payout_returned": {
      const recent = d.flags.includes("recent_iban_change");
      return rule(
        "payout_returned",
        recent ? "verify_identity_then_update_iban" : "contact_partner_update_iban",
        recent
          ? `The bank returned ${v(f, "Amount returned")} (${v(f, "Return reason")}). The partner's bank account was changed ${v(f, "Days between the account change and the payout")} days before the payout, so the new details must be verified with the partner before anything is paid again.`
          : `The bank returned ${v(f, "Amount returned")} (${v(f, "Return reason")}) on ${v(f, "Returned on")}. The partner is owed this amount again; ask for correct bank details and pay once they are confirmed.`,
        [id(f, "Amount returned"), id(f, "Return reason"), id(f, "Returned on"), recent ? id(f, "Days between the account change and the payout") : ""],
      );
    }
    case "paid_on_both_rails":
      return rule(
        "paid_on_both_rails",
        "recover_via_netting",
        `${v(f, "Paid through the wallet this week")} went out through the wallet, but the batch deducted ${v(f, "Wallet amount deducted in the batch")}, so the weekly bank payout paid ${v(f, "Paid twice")} a second time.`,
        [id(f, "Paid through the wallet this week"), id(f, "Wallet amount deducted in the batch"), id(f, "Paid twice")],
      );
    case "duplicate_execution":
      return rule(
        "duplicate_execution",
        "recover_duplicate_payout",
        `The processor executed this payout ${v(f, "Times executed by the processor")} times for an instruction of ${v(f, "Amount in the batch")}; ${v(f, "Paid in excess")} was paid in excess.`,
        [id(f, "Times executed by the processor"), id(f, "Amount in the batch"), id(f, "Paid in excess")],
      );
    case "late_payout":
      return rule(
        "late_payout",
        "chase_psp",
        `The payout of ${v(f, "Amount owed to the partner")} scheduled for ${v(f, "Scheduled payout date")} is still ${v(f, "Processor status")} at the processor, ${v(f, "Days late at month end")} days late at month end. The partner has not been paid.`,
        [id(f, "Amount owed to the partner"), id(f, "Scheduled payout date"), id(f, "Days late at month end")],
      );
    case "vies_invalid_paid":
      return rule(
        "vies_invalid_paid",
        "compliance_review",
        `${v(f, "Payout released")} was paid on ${v(f, "Payout date")} although the partner's VAT number is not valid in VIES, where payouts must be held.`,
        [id(f, "Payout released"), id(f, "Payout date")],
      );
    case "cashout_fee_mismatch":
      return rule(
        "cashout_fee_mismatch",
        "refund_fee_difference",
        `${v(f, "Fees charged")} was charged for ${v(f, "Early cash-outs this week")} early cash-out(s); the published fee gives ${v(f, "Fees under the policy")}, so ${v(f, "Charged above the policy")} is owed back to the partner.`,
        [id(f, "Fees charged"), id(f, "Early cash-outs this week"), id(f, "Fees under the policy"), id(f, "Charged above the policy")],
      );
    case "gl_fx_rate":
      return rule(
        "gl_fx_rate",
        "post_fx_adjustment",
        `The entry was converted at ${v(f, "Rate used in the posting")} instead of the reference rate ${v(f, "Reference rate on the posting date")}; the EUR amount is off by ${v(f, "EUR difference")}.`,
        [id(f, "Rate used in the posting"), id(f, "Reference rate on the posting date"), id(f, "EUR difference")],
      );
    case "gl_missing_posting":
      return rule(
        "gl_missing_posting",
        "post_missing_entry",
        `The bank debit of ${v(f, "Bank debit")} on ${v(f, "Booked on")} has no journal entry, so partner payables are overstated by that amount.`,
        [id(f, "Bank debit"), id(f, "Booked on")],
      );
    case "gl_double_posting":
      return rule(
        "gl_double_posting",
        "reverse_duplicate_entry",
        `The bank debit of ${v(f, "Bank debit")} is booked in ${v(f, "Journal entries found for this reference")} journal entries; ${v(f, "Booked in excess")} must be reversed.`,
        [id(f, "Bank debit"), id(f, "Journal entries found for this reference"), id(f, "Booked in excess")],
      );
    default:
      throw new Error(`no rule for ${d.kind}; it needs judgement`);
  }
}
