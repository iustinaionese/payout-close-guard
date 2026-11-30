import { describe, expect, it } from "vitest";
import { appendEvent, reduce, verifyChain, type ReviewEvent } from "../src/shared/events.js";
import type { ExceptionRecord, RunBundle } from "../src/shared/run-types.js";

function ex(id: string, line: "rides" | "delivery" | "", approvals: number, roles: ("lead" | "controller")[], tier: "B" | "C" = "B"): ExceptionRecord {
  return {
    id, kind: "amount_mismatch", kind_label: "x", market: "RO", line, currency: "RON", key: id, title: id, payee_id: null, payee_ref: null, payee_name: null,
    amount: 100, amount_eur: 20, ledger_impact: 0, facts: [], evidence: [], untrusted: [], candidates: [], flags: [], model_input: null,
    assessment: { source: "rule", category: "c", action: "pay_difference", explanation: "", cited_facts: [], cited_evidence: [], candidate_id: null, confidence: 1, model: null, stages: [], needs_human_reason: null },
    tier, tier_reason: "", approvals_required: approvals, approver_roles: roles,
  };
}

const bundle = {
  run_id: "RUN-TEST",
  exceptions: [ex("A", "rides", 1, ["lead"]), ex("BIG", "rides", 2, ["lead", "controller"]), ex("D", "delivery", 1, ["lead"])],
} as unknown as RunBundle;

async function apply(events: ReviewEvent[], d: Parameters<typeof appendEvent>[2]) {
  return appendEvent(bundle, events, d);
}

describe("review rules", () => {
  it("never lets the proposer approve", async () => {
    let r = await apply([], { actor: "ana", type: "proposed", exception_id: "A", payload: { action: "pay_difference" } });
    expect(r.error).toBeNull();
    const self = await apply(r.events, { actor: "ana", type: "approved", exception_id: "A", payload: {} });
    expect(self.error).toMatch(/cannot approve/);
    r = await apply(r.events, { actor: "mihai", type: "approved", exception_id: "A", payload: {} });
    expect(r.error).toBeNull();
    expect(reduce(bundle, r.events).items.A!.status).toBe("approved");
  });

  it("lets a Finance lead or the controller turn a correction into a rule, not an analyst", async () => {
    const correction = { type: "corrected" as const, exception_id: "A", payload: { category: "c", action: "pay_difference", rule: "R-005: a rule" } };
    expect((await apply([], { actor: "ana", ...correction })).error).toMatch(/Only a Finance lead or the controller/);
    const r = await apply([], { actor: "elena", ...correction });
    expect(r.error).toBeNull();
    expect(reduce(bundle, r.events).items.A!.correction?.by).toBe("elena");
  });

  it("needs a lead and a controller above the EUR limit", async () => {
    let r = await apply([], { actor: "ana", type: "proposed", exception_id: "BIG", payload: { action: "pay_difference" } });
    r = await apply(r.events, { actor: "mihai", type: "approved", exception_id: "BIG", payload: {} });
    expect(reduce(bundle, r.events).items.BIG!.status).toBe("proposed");
    r = await apply(r.events, { actor: "elena", type: "approved", exception_id: "BIG", payload: {} });
    expect(reduce(bundle, r.events).items.BIG!.status).toBe("approved");
  });

  it("keeps Delivery closed until Rides is signed off", async () => {
    const early = await apply([], { actor: "ana", type: "proposed", exception_id: "D", payload: { action: "pay_difference" } });
    expect(early.error).toMatch(/Rides is signed off/);
    const analyst = await apply([], { actor: "ana", type: "line_signed_off", line: "rides", payload: { open_items: 0 } });
    expect(analyst.error).toMatch(/Finance lead or the controller/);
    const s = await apply([], { actor: "mihai", type: "line_signed_off", line: "rides", payload: { open_items: 2, reason: "Timing differences, carried to December" } });
    expect(s.error).toBeNull();
    const now = await apply(s.events, { actor: "ana", type: "proposed", exception_id: "D", payload: { action: "pay_difference" } });
    expect(now.error).toBeNull();
  });

  it("signs off a line with open items only with the current count and a written reason", async () => {
    const noReason = await apply([], { actor: "mihai", type: "line_signed_off", line: "rides", payload: { open_items: 2 } });
    expect(noReason.error).toMatch(/2 Rides exceptions are not approved yet.*written reason/);
    const tooShort = await apply([], { actor: "mihai", type: "line_signed_off", line: "rides", payload: { open_items: 2, reason: "  ok  " } });
    expect(tooShort.error).toMatch(/written reason/);
    const understated = await apply([], { actor: "mihai", type: "line_signed_off", line: "rides", payload: { open_items: 0, reason: "Timing differences, carried to December" } });
    expect(understated.error).toMatch(/out of date: 2 Rides exceptions are open now/);
    const ok = await apply([], { actor: "elena", type: "line_signed_off", line: "rides", payload: { open_items: 2, reason: "Timing differences, carried to December" } });
    expect(ok.error).toBeNull();
    const rides = reduce(bundle, ok.events).lines.rides;
    expect(rides).toMatchObject({ signed_off: true, by: "elena", open_items: 2, reason: "Timing differences, carried to December" });
  });

  it("signs off a fully approved line without a reason", async () => {
    let r = await apply([], { actor: "ana", type: "proposed", exception_id: "A", payload: { action: "pay_difference" } });
    r = await apply(r.events, { actor: "mihai", type: "approved", exception_id: "A", payload: {} });
    r = await apply(r.events, { actor: "ana", type: "proposed", exception_id: "BIG", payload: { action: "pay_difference" } });
    r = await apply(r.events, { actor: "mihai", type: "approved", exception_id: "BIG", payload: {} });
    r = await apply(r.events, { actor: "elena", type: "approved", exception_id: "BIG", payload: {} });
    const s = await apply(r.events, { actor: "mihai", type: "line_signed_off", line: "rides", payload: { open_items: 0 } });
    expect(s.error).toBeNull();
    expect(reduce(bundle, s.events).lines.rides).toMatchObject({ open_items: 0, reason: null });
  });

  it("detects any edit to the history", async () => {
    let r = await apply([], { actor: "ana", type: "proposed", exception_id: "A", payload: { action: "pay_difference" } });
    r = await apply(r.events, { actor: "mihai", type: "approved", exception_id: "A", payload: {} });
    expect((await verifyChain(bundle, r.events)).ok).toBe(true);
    const tampered = r.events.map((e) => (e.seq === 1 ? { ...e, payload: { action: "recover_via_netting" } } : e));
    const v = await verifyChain(bundle, tampered);
    expect(v.ok).toBe(false);
    expect(v.brokenAt).toBe(1);
  });
});
