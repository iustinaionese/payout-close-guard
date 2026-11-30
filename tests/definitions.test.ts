// The "i" texts are treated like metric definitions in code: every button has one,
// every one is used, every one points at code that exists, and none drifts in style.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { POLICY } from "../src/config.js";
import { DEFINITIONS } from "../src/shared/definitions.js";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) ? [p] : [];
  });
}

const web = files("web/src").map((p) => readFileSync(p, "utf8")).join("\n");
const used = new Set([...web.matchAll(/\b(?:info|id)="([a-z]+\.[a-z]+)"/g)].map((m) => m[1]!));
const entries = Object.entries(DEFINITIONS);

describe("definitions behind the i buttons", () => {
  it("cover every button in the interface", () => {
    expect([...used].filter((id) => !(id in DEFINITIONS))).toEqual([]);
  });

  it("are all used somewhere in the interface", () => {
    expect(entries.map(([id]) => id).filter((id) => !used.has(id))).toEqual([]);
  });

  it("say what, how and why in full sentences, without dashes", () => {
    for (const [id, d] of entries) {
      for (const text of [d.what, d.how, d.why]) {
        expect(text.length, id).toBeGreaterThan(20);
        expect(text, id).toMatch(/[.?)]$/);
        expect(text, id).not.toMatch(/[—–]/);
      }
    }
  });

  it("point at code that exists", () => {
    for (const [id, d] of entries) {
      expect(d.source.length, id).toBeGreaterThan(0);
      for (const path of d.source) expect(existsSync(path), `${id}: ${path}`).toBe(true);
    }
  });

  it("quote the thresholds from the policy, not copies of them", () => {
    expect(DEFINITIONS["case.checks"].how).toContain(POLICY.escalateBelowConfidence.toFixed(2));
    expect(DEFINITIONS["case.assessment"].how).toContain(POLICY.humanBelowConfidence.toFixed(2));
    expect(DEFINITIONS["queue.tier"].how).toContain(`EUR ${POLICY.twoApprovalsAboveEur.toLocaleString("en-US")}`);
    expect(DEFINITIONS["queue.tier"].how).toContain(`${POLICY.recentIbanChangeDays} days`);
  });
});
