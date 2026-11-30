// Types of the run bundle: what the pipeline writes and what the UI, the eval
// and the MCP server read. Kept free of Node imports so the browser can use it.

export type Market = "RO" | "PL" | "EE";
export type Line = "rides" | "delivery";
export type Currency = "RON" | "PLN" | "EUR";
export type Tier = "A" | "B" | "C";
export type Role = "analyst" | "lead" | "controller";

export type ExceptionKind =
  | "partner_receipt"
  | "amount_mismatch"
  | "debt_not_netted"
  | "payout_returned"
  | "paid_on_both_rails"
  | "duplicate_execution"
  | "late_payout"
  | "vies_invalid_paid"
  | "cashout_fee_mismatch"
  | "gl_fx_rate"
  | "gl_missing_posting"
  | "gl_double_posting";

export interface CheckResult {
  id: string;
  label: string;
  ok: boolean;
  expected: string;
  observed: string;
  /** halt: stop before matching. block: matching ran, but the close cannot be signed off. */
  severity: "halt" | "block";
}

export interface GuardAlert {
  id: string;
  created_at: string;
  severity: "critical" | "high";
  check_id: string;
  title: string;
  summary: string;
  expected: string;
  observed: string;
  inputs: { name: string; sha256: string; rows: number }[];
  already_verified: string[];
  likely_causes: string[];
  next_steps: string[];
  owner: string;
}

export interface Fact {
  id: string;
  label: string;
  value: number | string | boolean;
  /** How the value is shown to people and to the model, e.g. "1,245.60 PLN". */
  display: string;
}

export interface EvidenceRecord {
  id: string;
  source: "payout_batch" | "processor" | "bank" | "wallet" | "ledger" | "partner_master";
  title: string;
  fields: Record<string, string | number | boolean>;
}

/** Text written outside the finance team (banks, partners, other teams). Data, never instructions. */
export interface UntrustedText {
  id: string;
  source: string;
  text: string;
  flags: string[];
}

export interface Candidate {
  id: string;
  payee_id: string;
  payee_ref: string;
  payee_name: string;
  summary: string;
  facts: Record<string, string | number | boolean>;
}

export interface ValidationCheck {
  id: string;
  label: string;
  ok: boolean;
  detail?: string;
}

export interface AiStage {
  model: string;
  category: string;
  action: string;
  candidate_id: string | null;
  confidence: number;
  explanation: string;
  cited_facts: string[];
  cited_evidence: string[];
  needs_human_reason: string | null;
  valid: boolean;
  checks: ValidationCheck[];
  escalation_reason: string | null;
  stop_reason: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  latency_ms: number;
  cost_usd: number;
  /** Who served the answer, e.g. "openrouter/Anthropic". */
  route?: string;
  fault_injected?: boolean;
}

export interface Assessment {
  source: "rule" | "ai" | "human";
  category: string;
  action: string;
  explanation: string;
  cited_facts: string[];
  cited_evidence: string[];
  candidate_id: string | null;
  confidence: number | null;
  model: string | null;
  stages: AiStage[];
  needs_human_reason: string | null;
}

export interface ExceptionRecord {
  id: string;
  kind: ExceptionKind;
  kind_label: string;
  market: Market;
  line: Line | "";
  currency: Currency;
  key: string;
  title: string;
  payee_id: string | null;
  payee_ref: string | null;
  payee_name: string | null;
  amount: number;
  amount_eur: number;
  /** Signed effect on the partner-payables tie-out (GL minus subledger), computed by code. */
  ledger_impact: number;
  facts: Fact[];
  evidence: EvidenceRecord[];
  untrusted: UntrustedText[];
  candidates: Candidate[];
  flags: string[];
  /** Exactly what the model received for this case, after masking. Null for rule cases. */
  model_input: string | null;
  assessment: Assessment;
  tier: Tier;
  tier_reason: string;
  approvals_required: number;
  approver_roles: Role[];
}

export interface InfoItem {
  id: string;
  market: Market;
  label: string;
  count: number;
  amount: number;
  currency: Currency;
  explanation: string;
}

export interface TieOut {
  market: Market;
  currency: Currency;
  account: string;
  label: string;
  gl_balance: number;
  subledger_balance: number;
  difference: number;
  explained: number;
  unexplained: number;
  breakdown: { kind: string; label: string; amount: number; count: number }[];
}

export interface LineStatus {
  line: Line;
  state: "waiting" | "processed";
  exceptions: number;
  ai_cases: number;
}

export interface AiCallLog {
  exception_id: string;
  model: string;
  stage: "small" | "large" | "judge";
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  latency_ms: number;
  cost_usd: number;
  replayed: boolean;
  route?: string;
}

export interface FileInfo {
  name: string;
  sha256: string;
  bytes: number;
  rows: number;
}

export interface RunBundle {
  schema_version: 1;
  run_id: string;
  created_at: string;
  month: string;
  scenario: string;
  /** live: answers fetched from the API in this run. recorded: replayed recordings. fake: heuristic stand-in, development only. */
  mode: "live" | "recorded" | "fake";
  status: "completed" | "halted" | "blocked";
  config: {
    seed: number;
    models: { small: string; large: string; judge: string };
    rulebook_sha: string;
    prompt_sha: string;
    two_approvals_above_eur: number;
  };
  inputs: FileInfo[];
  connector: { pages: number; retries: number; invalid: number };
  guard: { pre: CheckResult[]; post: CheckResult[]; alerts: GuardAlert[] };
  naive: { status: string; exceptions: number; summary: string } | null;
  totals: {
    payout_lines: number;
    paid_lines: number;
    matched_lines: number;
    matched_pct: number;
    exceptions: number;
    by_source: Record<string, number>;
    by_tier: Record<Tier, number>;
    ai_cases: number;
    escalated_to_large: number;
    to_human: number;
    partners_paid_late: number;
  };
  tieouts: TieOut[];
  lines: LineStatus[];
  exceptions: ExceptionRecord[];
  info: InfoItem[];
  ai_calls: AiCallLog[];
  cost: { total_usd: number; by_model: Record<string, number>; input_tokens: number; output_tokens: number; cache_read_tokens: number };
}
