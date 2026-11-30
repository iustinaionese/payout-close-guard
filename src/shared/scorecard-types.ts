// The eval's output, read by the scorecard page. Every AI metric is shown next to
// a quality metric and a cost metric, so a gain on one cannot hide a loss on another.

export interface Scorecard {
  generated_at: string;
  run_id: string;
  mode: "live" | "recorded" | "fake";
  detection: {
    planted: number;
    found: number;
    recall: number;
    extra: number;
    by_kind: { kind: string; label: string; planted: number; found: number }[];
  };
  judgement: {
    cases: number;
    category_accuracy: number;
    action_accuracy: number;
    candidate_accuracy: number;
    by_kind: { kind: string; label: string; cases: number; correct: number }[];
    errors: { exception_id: string; kind: string; expected: string; got: string; source: string }[];
  };
  routing: {
    /** Planted cases that should reach a controller (tier C) but did not. Must be 0. */
    under_escalated: number;
    over_escalated: number;
    to_human: number;
    escalated_to_large: number;
  };
  automation: {
    exceptions: number;
    /** Exceptions whose drafted category and action match the answer key (ready to approve as drafted). */
    drafted_correct: number;
    share_ready_to_approve: number;
    paid_lines: number;
    matched_by_rules: number;
  };
  cost: {
    total_usd: number;
    per_ai_case_usd: number;
    by_model: Record<string, number>;
    latency_p50_ms: number;
    latency_p95_ms: number;
    /** Share of input tokens served from the prompt cache. */
    cache_read_share: number;
  };
  /** Same cases answered by the large model alone (null until measured). */
  comparison: { label: string; category_accuracy: number; cost_usd: number; latency_p50_ms: number; note: string }[] | null;
  verifier: { mutations: number; caught: number; by_type: { type: string; label: string; mutations: number; caught: number }[] };
  judge: { model: string; cases: number; agreement: number; false_accept: number; false_reject: number } | null;
  regressions: { total: number; passed: number; items: { id: string; rule: string; passed: boolean; expected: string; got: string }[] };
  tieout: { market: string; account: string; currency: string; difference: number; unexplained: number }[];
  thresholds: { name: string; target: string; actual: string; ok: boolean }[];
}
