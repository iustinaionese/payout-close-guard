import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SEED } from "../src/config.js";
import { FakeGateway } from "../src/ai/fake-gateway.js";
import { generateMonth } from "../src/generator/generate.js";
import { writeMonth } from "../src/generator/write.js";
import { runClose } from "../src/pipeline/run.js";

let gen: string;
let out: string;
beforeAll(() => {
  gen = mkdtempSync(join(tmpdir(), "pcg-gen-"));
  out = mkdtempSync(join(tmpdir(), "pcg-out-"));
  const month = generateMonth(DEFAULT_SEED);
  for (const s of ["normal", "empty-psp-report", "renamed-column"] as const) writeMonth(month, gen, s);
});
afterAll(() => {
  rmSync(gen, { recursive: true, force: true });
  rmSync(out, { recursive: true, force: true });
});

const opts = (scenario: "normal" | "empty-psp-report" | "renamed-column", extra = {}) => ({
  scenario, generatedDir: gen, outDir: out, gateway: new FakeGateway(), mode: "fake" as const, secret: "s", seed: DEFAULT_SEED, pspFaultRate: 0.2, ...extra,
});

describe("close end to end", () => {
  it("completes a normal month with every post-run check passing", async () => {
    const b = await runClose(opts("normal"));
    expect(b.status).toBe("completed");
    expect(b.guard.post.filter((c) => !c.ok)).toEqual([]);
    expect(b.exceptions).toHaveLength(91);
    expect(b.tieouts.every((t) => t.unexplained === 0)).toBe(true);
  });

  it("halts on an empty processor report, where a job without the guard says SUCCESS", async () => {
    const b = await runClose(opts("empty-psp-report"));
    expect(b.status).toBe("halted");
    expect(b.guard.alerts.map((a) => a.check_id)).toEqual(["G2", "G5"]);
    expect(b.naive?.summary).toMatch(/0 differences\. Job status: SUCCESS/);
    expect(b.exceptions).toHaveLength(0);
  });

  it("halts when an upstream system renames a column", async () => {
    const b = await runClose(opts("renamed-column"));
    expect(b.status).toBe("halted");
    expect(b.guard.alerts[0]?.observed).toMatch(/debit_eur/);
  });

  it("lets a test fault through to the checks and routes the case onwards", async () => {
    const b = await runClose(opts("normal", { faultCount: 1 }));
    const hit = b.exceptions.find((e) => e.assessment.stages[0]?.fault_injected);
    expect(hit).toBeDefined();
    expect(hit!.assessment.stages[0]!.checks.find((c) => c.id === "numbers")!.ok).toBe(false);
    expect(hit!.assessment.stages).toHaveLength(2);
  });
});
