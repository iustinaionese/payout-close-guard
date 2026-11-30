import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SEED, FX_BASE, MARKETS, type Currency } from "../src/config.js";
import { generateMonth, type GeneratedMonth } from "../src/generator/generate.js";
import { createDb } from "../src/pipeline/db.js";
import { detect, type Detection } from "../src/pipeline/detect.js";

let month: GeneratedMonth;
let det: Detection;

beforeAll(async () => {
  month = generateMonth(DEFAULT_SEED);
  const db = await createDb(month);
  const rateEnd = Object.fromEntries((["RON", "PLN", "EUR"] as Currency[]).map((c) => [c, month.fx.find((f) => f.currency === c && f.date === "2026-11-30")?.rate_per_eur ?? FX_BASE[c]])) as Record<Currency, number>;
  det = await detect(db, new Map(month.payees.map((p) => [p.payee_id, p])), rateEnd);
  await db.close();
});

describe("deterministic matching", () => {
  it("finds every planted error under the right kind", () => {
    const byKey = new Map(det.drafts.map((d) => [d.key, d]));
    const missed = month.truth.filter((t) => byKey.get(t.key)?.kind !== t.kind);
    expect(missed).toEqual([]);
  });

  it("raises nothing that was not planted", () => {
    const truthKeys = new Set(month.truth.map((t) => t.key));
    const extra = det.drafts.filter((d) => !truthKeys.has(d.key));
    expect(extra.map((d) => `${d.kind} ${d.key}`)).toEqual([]);
  });

  it("computes the same ledger impact the generator planted", () => {
    const byKey = new Map(det.drafts.map((d) => [d.key, d]));
    for (const t of month.truth) expect([t.key, byKey.get(t.key)?.ledger_impact]).toEqual([t.key, t.ledger_impact]);
  });

  it("leaves no unexplained difference in partner payables", () => {
    for (const m of MARKETS) {
      const t = det.tieouts.find((x) => x.market === m && x.account === "2100")!;
      expect(t.unexplained).toBe(0);
      expect(t.difference).not.toBe(0);
      const s = det.tieouts.find((x) => x.market === m && x.account === "2990")!;
      expect(s.unexplained).toBe(0);
    }
  });

  it("balances every other batch line and every funding batch", () => {
    expect(det.unbalancedBatchLines).toBe(0);
    expect(det.fundingMismatches).toBe(0);
    expect(det.autoMatchedReceipts).toBe(30);
  });
});
