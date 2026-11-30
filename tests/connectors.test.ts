import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SEED } from "../src/config.js";
import { parseCamt053 } from "../src/connectors/camt053-parse.js";
import { fetchPspReport } from "../src/connectors/psp-client.js";
import { startMockPsp } from "../src/connectors/psp-mock.js";
import { camt053Xml } from "../src/generator/camt053.js";
import { generateMonth } from "../src/generator/generate.js";
import { pspApiRecord } from "../src/generator/write.js";

const month = generateMonth(DEFAULT_SEED);
const dataset = month.psp.slice(0, 3_000).map(pspApiRecord);
let tmp: string;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "pcg-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("processor API client", () => {
  it("gets every record exactly once while half the requests fail", async () => {
    const mock = await startMockPsp({ dataset, token: "t", faultRate: 0.5, seed: 3 });
    try {
      const r = await fetchPspReport({ baseUrl: mock.url, token: "t", from: "2026-11-01", to: "2026-11-30", pageSize: 250, baseDelayMs: 1, maxAttempts: 12 });
      const expected = dataset.filter((x) => (x.executed_at ? x.executed_at >= "2026-11-01" && x.executed_at <= "2026-11-30" : x.status === "pending"));
      expect(r.records).toHaveLength(expected.length);
      expect(new Set(r.records.map((x) => x.id)).size).toBe(expected.length);
      expect(r.retries).toBeGreaterThan(0);
      expect(mock.stats.faults).toBe(r.retries);
    } finally {
      await mock.close();
    }
  });

  it("refuses a wrong token instead of retrying", async () => {
    const mock = await startMockPsp({ dataset, token: "right", faultRate: 0 });
    try {
      await expect(fetchPspReport({ baseUrl: mock.url, token: "wrong", from: "2026-11-01", to: "2026-11-30" })).rejects.toThrow(/401/);
    } finally {
      await mock.close();
    }
  });
});

describe("bank statements", () => {
  it("round-trips a camt.053 statement, including hostile text", () => {
    const s = month.bankStatements.find((x) => x.currency === "RON")!;
    const entries = month.bank.filter((e) => e.currency === "RON");
    const parsed = parseCamt053(camt053Xml(s, entries, "2026-11"));
    expect(parsed.entries).toHaveLength(entries.length);
    expect(parsed.opening).toBe(s.opening);
    expect(parsed.closing).toBe(s.closing);
    expect(parsed.entries.map((e) => [e.entry_ref, e.amount, e.kind, e.remittance])).toEqual(entries.map((e) => [e.entry_ref, e.amount, e.kind, e.remittance]));
  });
});
