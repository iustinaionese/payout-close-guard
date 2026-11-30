// Central configuration for the November 2026 close. Every number here is a
// synthetic assumption unless a comment says otherwise; docs/data-model.md
// lists which parts mirror public information about partner payouts.

export const CLOSE_MONTH = "2026-11";
export const MONTH_START = "2026-11-01";
export const MONTH_END = "2026-11-30";
export const DEFAULT_SEED = 20261130;

export type Market = "RO" | "PL" | "EE";
export type Line = "rides" | "delivery";
export type Currency = "RON" | "PLN" | "EUR";

export const MARKETS: Market[] = ["RO", "PL", "EE"];
export const LINES: Line[] = ["rides", "delivery"];

export interface MarketConfig {
  name: string;
  currency: Currency;
  /** Minimum payout, in minor units. Below it the balance is carried forward. */
  payoutThreshold: number;
  /** Fee per early cash-out, in minor units. */
  cashoutFee: number;
  /** Fee the payment processor may charge per payout under the contract, in minor units. */
  pspFeePerPayout: number;
  /** Share of ride value paid in cash. */
  rideCashShare: number;
  /** Share of delivery orders paid in cash (the courier collects and owes it). */
  deliveryCashShare: number;
  avgFare: number; // minor units
  feePerDelivery: number; // minor units
  avgOrderValue: number; // minor units
  rideCommission: number;
}

export const MARKET_CONFIG: Record<Market, MarketConfig> = {
  RO: {
    name: "Romania",
    currency: "RON",
    payoutThreshold: 5_000,
    cashoutFee: 300,
    pspFeePerPayout: 150,
    rideCashShare: 0.25,
    deliveryCashShare: 0.12,
    avgFare: 2_200,
    feePerDelivery: 900,
    avgOrderValue: 6_000,
    rideCommission: 0.2,
  },
  PL: {
    name: "Poland",
    currency: "PLN",
    payoutThreshold: 5_000,
    cashoutFee: 250,
    pspFeePerPayout: 120,
    rideCashShare: 0.15,
    deliveryCashShare: 0.08,
    avgFare: 2_800,
    feePerDelivery: 1_100,
    avgOrderValue: 7_000,
    rideCommission: 0.25,
  },
  EE: {
    name: "Estonia",
    currency: "EUR",
    payoutThreshold: 1_000,
    cashoutFee: 60,
    pspFeePerPayout: 30,
    rideCashShare: 0.05,
    deliveryCashShare: 0.03,
    avgFare: 750,
    feePerDelivery: 320,
    avgOrderValue: 1_800,
    rideCommission: 0.2,
  },
};

export type PayeeType =
  | "fleet"
  | "small_operator"
  | "self_employed"
  | "individual"
  | "company"
  | "courier"
  | "courier_fleet";

/** Who receives the money, per market and line (see docs/data-model.md). */
export const PAYEE_MIX: Record<Market, Record<Line, { count: number; types: [PayeeType, number][] }>> = {
  RO: {
    rides: { count: 2_400, types: [["fleet", 0.55], ["small_operator", 0.45]] },
    delivery: { count: 1_600, types: [["courier", 0.6], ["courier_fleet", 0.4]] },
  },
  PL: {
    rides: { count: 2_800, types: [["fleet", 0.7], ["self_employed", 0.3]] },
    delivery: { count: 1_800, types: [["courier", 0.55], ["courier_fleet", 0.45]] },
  },
  EE: {
    rides: { count: 900, types: [["individual", 0.6], ["company", 0.4]] },
    delivery: { count: 500, types: [["courier", 0.8], ["courier_fleet", 0.2]] },
  },
};

/** Earnings weeks run Monday to Sunday and are paid on the following Tuesday. */
export interface Week {
  id: string;
  start: string;
  end: string;
  payoutDate: string;
}

export const WEEKS: Week[] = [
  { id: "W44", start: "2026-10-26", end: "2026-11-01", payoutDate: "2026-11-03" },
  { id: "W45", start: "2026-11-02", end: "2026-11-08", payoutDate: "2026-11-10" },
  { id: "W46", start: "2026-11-09", end: "2026-11-15", payoutDate: "2026-11-17" },
  { id: "W47", start: "2026-11-16", end: "2026-11-22", payoutDate: "2026-11-24" },
  { id: "W48", start: "2026-11-23", end: "2026-11-29", payoutDate: "2026-12-01" },
];

/** Weeks whose payout is executed inside the close month. W48 is paid on 1 December. */
export const PAID_WEEKS = WEEKS.filter((w) => w.payoutDate <= MONTH_END).map((w) => w.id);
export const IN_TRANSIT_WEEK = "W48";

/** Reference rates: units of local currency per 1 EUR (synthetic, ECB-like). */
export const FX_BASE: Record<Currency, number> = { RON: 4.975, PLN: 4.238, EUR: 1 };

export const POLICY = {
  /** Items above this EUR amount need two approvers besides the person who proposed them. */
  twoApprovalsAboveEur: 1_000,
  /** The AI's answer must reach this confidence on the small model, or the case goes to the large model. */
  escalateBelowConfidence: 0.8,
  /** Below this confidence on the large model, the case goes to a person. */
  humanBelowConfidence: 0.7,
  /** A receipt that exceeds the debt by less than this (minor units) is a full repayment (rule R-005, see rulebook). */
  smallOverpaymentTolerance: 500,
  /** Days before a payout in which a bank-account change makes a return suspicious. */
  recentIbanChangeDays: 14,
};

export const MODELS = {
  /** First pass on every exception that needs judgement. */
  small: "claude-haiku-5-5",
  /** Hard cases: low confidence, failed validation, large amounts. */
  large: "claude-opus-5-5",
  /** Grades explanations in the eval; a different model from the ones that wrote them. */
  judge: "claude-sonnet-5-5",
} as const;

export type ModelId = (typeof MODELS)[keyof typeof MODELS];

/** The same models as OpenRouter names them (GET https://openrouter.ai/api/v1/models, checked 2026-11-29). */
export const OPENROUTER_MODEL_IDS: Record<ModelId, string> = {
  "claude-haiku-5-5": "anthropic/claude-haiku-5.5",
  "claude-opus-5-5": "anthropic/claude-opus-5.5",
  "claude-sonnet-5-5": "anthropic/claude-sonnet-5.5",
};

/**
 * USD per million tokens, from Anthropic's published prices (checked November 2026;
 * Haiku prices apply to prompts up to 100K
 * tokens). Cache reads are 0.1x input on Haiku 5.5 and 0.05x on Opus 5.5 and
 * Sonnet 5.5; 5-minute cache writes are 1.25x input. Check
 * https://platform.claude.com/docs/en/about-claude/pricing before relying on them.
 * OpenRouter lists the same prices for these models on the Anthropic endpoint
 * (checked 2026-11-29); through OpenRouter the cost it reports per call is used instead.
 */
export const PRICES_USD_PER_MTOK: Record<ModelId, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};

export const PATHS = {
  generated: "data/generated",
  out: "data/out",
  live: "data/live",
  aiCache: "data/ai-cache",
  rulebook: "rulebook/close-rulebook.md",
  regressions: "evals/regressions",
  demo: "web/public/demo",
};
