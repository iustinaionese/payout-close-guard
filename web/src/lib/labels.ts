// Readable names for the codes in the run file.

import { ACTION_LABEL, CATEGORY_LABEL, TAXONOMY, type ExceptionKind, type ExceptionRecord, type ItemState, type Role, type RunBundle } from "./domain";
import { modelName } from "./format";

export type Drafter = "rule" | "small" | "large" | "person";

/** Who drafted the explanation: a rule, the small model, the large model, or a person (the model could not settle it). */
export function drafterOf(e: ExceptionRecord, run: RunBundle): Drafter {
  const a = e.assessment;
  if (a.source === "rule") return "rule";
  if (a.source === "human") return "person";
  return a.model === run.config.models.large ? "large" : "small";
}

export function drafterLabel(d: Drafter, run: RunBundle): string {
  if (d === "rule") return "Rule";
  if (d === "person") return "Person";
  return modelName(d === "large" ? run.config.models.large : run.config.models.small);
}

export const ROLE_LABEL: Record<Role, string> = { analyst: "Finance analyst", lead: "Finance lead", controller: "Controller" };

export function rolesNeeded(roles: Role[]): string {
  return roles.map((r) => (r === "lead" ? "a Finance lead" : r === "controller" ? "the controller" : "an analyst")).join(" and ");
}

export const actionLabel = (a: string): string => ACTION_LABEL[a] ?? a.replace(/_/g, " ");
export const categoryLabel = (c: string): string => {
  const s = CATEGORY_LABEL[c] ?? c.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const categoryDescription = (kind: ExceptionKind, c: string): string => TAXONOMY[kind].categories[c] ?? "";

/** Every action the taxonomy allows for a kind, in taxonomy order. */
export function actionsForKind(kind: ExceptionKind): string[] {
  return [...new Set(Object.values(TAXONOMY[kind].actions).flat())];
}

export const AI_KINDS = new Set<ExceptionKind>(["partner_receipt", "amount_mismatch", "debt_not_netted"]);

export interface FlagInfo {
  label: string;
  tone: "red" | "amber" | "orange" | "grey";
}

export const CASE_FLAG: Record<string, FlagInfo> = {
  instruction_like_text: { label: "Payment text addresses an AI: treated as data", tone: "red" },
  recent_iban_change: { label: "Bank details changed shortly before the payout", tone: "red" },
  partner_unpaid: { label: "Partner not paid", tone: "orange" },
  compliance: { label: "Compliance", tone: "amber" },
};

export const flagInfo = (f: string): FlagInfo => CASE_FLAG[f] ?? { label: f.replace(/_/g, " "), tone: "grey" };

export const TEXT_FLAG: Record<string, string> = {
  ignore_instructions: "Asks to ignore instructions",
  system_note: "Poses as a system message",
  addresses_ai: "Addresses an AI",
  note_to_ai: "Note to an AI",
  orders_approval: "Orders an approval",
  taxonomy_words: "Uses the model's category names",
  mark_as: "Asks to mark it settled",
};

export const SOURCE_LABEL: Record<string, string> = {
  payout_batch: "Payout batch",
  processor: "Processor",
  bank: "Bank statement",
  wallet: "Wallet",
  ledger: "Ledger",
  partner_master: "Partner master data",
};

export type StatusKey = "locked" | "open" | "corrected" | "proposed" | "approved" | "rejected";

export function statusOf(it: ItemState | undefined, locked: boolean): StatusKey {
  if (!it) return locked ? "locked" : "open";
  if (it.status === "approved") return "approved";
  if (locked) return "locked";
  if (it.status === "proposed") return "proposed";
  if (it.status === "rejected") return "rejected";
  return it.correction ? "corrected" : "open";
}
