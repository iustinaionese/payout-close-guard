// Where people step in. Nothing that moves money or changes a partner balance
// happens without a person; the size of the amount and the risk decide who.
//
//   B: confident, but costly to undo   -> a Finance lead approves (two people above the EUR limit)
//   C: not confident, or risky by nature -> the controller decides
// The person who proposes an action can never approve it (see src/shared/events.ts).

import { POLICY } from "../config.js";
import type { Assessment, Role, Tier } from "../shared/run-types.js";
import type { DraftException } from "../pipeline/detect.js";

const ALWAYS_C = new Set(["unidentified_receipt", "unexplained_amount", "late_payout", "vies_invalid_paid"]);

export interface TierDecision {
  tier: Tier;
  tier_reason: string;
  approvals_required: number;
  approver_roles: Role[];
}

export function decideTier(d: DraftException, a: Assessment): TierDecision {
  const big = d.amount_eur > POLICY.twoApprovalsAboveEur * 100;
  const c = (reason: string): TierDecision => ({
    tier: "C",
    tier_reason: reason,
    approvals_required: big ? 2 : 1,
    approver_roles: big ? ["controller", "lead"] : ["controller"],
  });

  if (a.source === "human") return c(a.needs_human_reason ?? "The model could not reach a valid, confident answer.");
  if (d.flags.includes("instruction_like_text")) return c("The payment text contains instructions aimed at an AI system. A controller decides, whatever the model concluded.");
  if (d.flags.includes("recent_iban_change")) return c("Bank details changed shortly before the payout. Changing them again is a fraud-sensitive step.");
  if (ALWAYS_C.has(a.category)) return c("This outcome always goes to a controller: there is either a partner left unpaid, a compliance issue, or no reliable explanation.");
  return {
    tier: "B",
    tier_reason: big
      ? `Moves money or a partner balance and exceeds EUR ${POLICY.twoApprovalsAboveEur.toLocaleString("en-US")}: two approvers, neither of them the proposer.`
      : "Moves money or a partner balance: a Finance lead approves the proposed action.",
    approvals_required: big ? 2 : 1,
    approver_roles: big ? ["lead", "controller"] : ["lead"],
  };
}
