import { describe, expect, it } from "vitest";
import { DEFAULT_SEED, IN_TRANSIT_WEEK, MARKETS } from "../src/config.js";
import { generateMonth } from "../src/generator/generate.js";

const month = generateMonth(DEFAULT_SEED);

describe("synthetic month", () => {
  it("is deterministic for a seed", () => {
    const again = generateMonth(DEFAULT_SEED);
    expect(again.batch.length).toBe(month.batch.length);
    expect(again.truth).toEqual(month.truth);
    expect(again.gl.slice(0, 50)).toEqual(month.gl.slice(0, 50));
  });

  it("has the planted errors it promises", () => {
    const byKind = new Map<string, number>();
    for (const t of month.truth) byKind.set(t.kind, (byKind.get(t.kind) ?? 0) + 1);
    expect(Object.fromEntries(byKind)).toEqual({
      debt_not_netted: 8,
      paid_on_both_rails: 5,
      cashout_fee_mismatch: 6,
      vies_invalid_paid: 2,
      amount_mismatch: 18,
      duplicate_execution: 4,
      late_payout: 5,
      payout_returned: 10,
      partner_receipt: 24,
      gl_fx_rate: 4,
      gl_missing_posting: 3,
      gl_double_posting: 2,
    });
    expect(new Set(month.truth.map((t) => t.key)).size).toBe(month.truth.length);
  });

  it("keeps every journal entry balanced", () => {
    const byJe = new Map<string, number>();
    for (const l of month.gl) byJe.set(l.je_id, (byJe.get(l.je_id) ?? 0) + l.debit - l.credit);
    for (const v of byJe.values()) expect(v).toBe(0);
  });

  it("explains the whole payables difference with the planted errors", () => {
    for (const m of MARKETS) {
      const gl = month.gl.filter((l) => l.market === m && l.account === "2100").reduce((s, l) => s + l.credit - l.debit, 0);
      const sub = month.batch
        .filter((b) => b.market === m && b.week === IN_TRANSIT_WEEK)
        .reduce((s, b) => s + b.balance_cf + (b.status === "scheduled" ? b.payout_amount : 0), 0);
      const planted = month.truth.filter((t) => t.market === m).reduce((s, t) => s + t.ledger_impact, 0);
      expect(gl - sub).toBe(planted);
    }
  });

  it("uses only synthetic identifiers", () => {
    for (const p of month.payees) {
      expect(p.legal_name).toMatch(/Demo/);
      expect(p.email).toMatch(/@example\.com$/);
      expect(p.iban).toMatch(/^(RO\d\dDEMO|PL\d\d9999|EE\d\d99)/);
    }
  });
});
