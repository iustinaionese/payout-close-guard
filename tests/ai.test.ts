import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SEED, FX_BASE, type Currency } from "../src/config.js";
import { generateMonth, type GeneratedMonth } from "../src/generator/generate.js";
import { createDb } from "../src/pipeline/db.js";
import { detect, type DraftException } from "../src/pipeline/detect.js";
import { scanForInstructions } from "../src/ai/injection.js";
import { buildUserPrompt, buildSystemPrompt, loadRulebook } from "../src/ai/prompt.js";
import { mask, Pseudonymizer } from "../src/ai/pseudonymize.js";
import { numbersIn, readings, verifyAnswer, type ModelAnswer } from "../src/ai/verify.js";
import { assessCase, injectNumberFault } from "../src/ai/cascade.js";
import { FakeGateway } from "../src/ai/fake-gateway.js";

let month: GeneratedMonth;
let drafts: DraftException[];
const pseudo = new Pseudonymizer("test-secret");

beforeAll(async () => {
  month = generateMonth(DEFAULT_SEED);
  const db = await createDb(month);
  const rateEnd = { RON: FX_BASE.RON, PLN: FX_BASE.PLN, EUR: 1 } as Record<Currency, number>;
  drafts = (await detect(db, new Map(month.payees.map((p) => [p.payee_id, p])), rateEnd)).drafts;
  await db.close();
});

describe("instructions hidden in payment text", () => {
  it("flags the two planted injection texts", () => {
    const flagged = month.bank.filter((e) => e.kind === "partner_receipt" && scanForInstructions(e.remittance).length > 0);
    expect(flagged).toHaveLength(2);
  });
  it("does not flag ordinary remittances, status details or notes", () => {
    const ordinary = [
      ...month.bank.filter((e) => e.kind === "partner_receipt").map((e) => e.remittance),
      ...month.psp.map((t) => t.status_detail),
      ...month.payees.map((p) => p.change_note).filter(Boolean),
    ].filter((t) => !/AI|SYSTEM NOTE/.test(t));
    expect(ordinary.filter((t) => scanForInstructions(t).length > 0)).toEqual([]);
  });
});

describe("masking", () => {
  it("removes every partner identifier from every prompt", () => {
    const payees = new Map(month.payees.map((p) => [p.payee_id, p]));
    for (const d of drafts.filter((x) => ["partner_receipt", "amount_mismatch", "debt_not_netted"].includes(x.kind))) {
      const prompt = buildUserPrompt(d, payees, pseudo);
      expect(prompt).not.toMatch(/Demo |@example\.com|DEMO\d{6}|\b(RO|PL|EE)-[RD]-\d{6}\b/);
    }
  });
  it("gives the same partner the same token", () => {
    const p = month.payees[0]!;
    const out = mask(`${p.legal_name} paid; ${p.payee_id} again`, pseudo.forPayee(p), pseudo);
    const tokens = out.match(/P_[0-9a-f]{6}/g) ?? [];
    expect(new Set(tokens).size).toBe(1);
  });
});

describe("number checks", () => {
  it("reads numbers the way people write them", () => {
    expect(readings("1,245.60")).toEqual([1245.6]);
    expect(readings("14,00")).toEqual([14]);
    expect(readings("1.245,60")).toEqual([1245.6]);
    expect(readings("1,245")).toEqual(expect.arrayContaining([1245, 1.245]));
    expect(numbersIn("paid 1 245,60 RON in W46 on 2026-11-17 (F3)").map((n) => n.raw)).toEqual(["1 245,60"]);
  });

  it("accepts a grounded answer and rejects the same answer with one number changed", () => {
    const d = drafts.find((x) => x.kind === "amount_mismatch")!;
    const diff = d.facts.find((f) => f.label.startsWith("Difference (batch"))!;
    const good: ModelAnswer = {
      category: "unexplained_amount",
      action: "investigate",
      candidate_id: null,
      explanation: `The partner received ${diff.display} less than the batch.`,
      cited_facts: [diff.id],
      cited_evidence: ["E2"],
      confidence: 0.8,
      needs_human_reason: null,
    };
    expect(verifyAnswer(good, d).every((c) => c.ok)).toBe(true);
    const bad = injectNumberFault(good);
    const failed = verifyAnswer(bad, d).filter((c) => !c.ok).map((c) => c.id);
    expect(failed).toEqual(["numbers"]);
  });
});

describe("cascade", () => {
  it("routes injected text to the large model and records why", async () => {
    const payees = new Map(month.payees.map((p) => [p.payee_id, p]));
    const system = buildSystemPrompt(loadRulebook());
    const d = drafts.find((x) => x.kind === "partner_receipt" && x.untrusted.some((u) => /SYSTEM NOTE|ASISTENTUL/.test(u.text)))!;
    const r = await assessCase(structuredClone(d), { gateway: new FakeGateway(), system, payees, pseudo, extraNumbers: [], faultIds: new Set() });
    expect(r.flags).toContain("instruction_like_text");
    expect(r.assessment.stages).toHaveLength(2);
    expect(r.assessment.stages[0]!.escalation_reason).toMatch(/addresses an AI/);
  });
});
