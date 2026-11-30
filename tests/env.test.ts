import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const NAMES = ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY"] as const;
const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));

afterEach(() => {
  for (const n of NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
  vi.resetModules();
});

describe("model key", () => {
  it("prefers the key in .env over a stale inherited one, and picks the provider from the key format", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-v1-stale";
    delete process.env.ANTHROPIC_API_KEY;
    const dir = mkdtempSync(join(tmpdir(), "pcg-env-"));
    writeFileSync(join(dir, ".env"), "ANTHROPIC_API_KEY=sk-or-v1-fresh\r\nPSEUDONYM_SECRET=x\r\n");

    const env = await import("../src/lib/env.js");
    env.loadEnv(join(dir, ".env"));
    const c = env.aiCredential();

    expect(c).toMatchObject({ provider: "openrouter", apiKey: "sk-or-v1-fresh", variable: "ANTHROPIC_API_KEY", origin: ".env" });
    expect(process.env.ANTHROPIC_API_KEY).toBe("sk-or-v1-fresh");
    const line = env.describeCredential(c);
    expect(line).toContain("rename the line to OPENROUTER_API_KEY");
    expect(line).not.toContain("sk-or");
  });

  it("falls back to an inherited key, and sends an Anthropic key to the Anthropic API", async () => {
    delete process.env.OPENROUTER_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-api03-test";

    const env = await import("../src/lib/env.js");
    env.loadEnv(join(tmpdir(), "pcg-no-such-dir", ".env"));

    expect(env.aiCredential()).toMatchObject({ provider: "anthropic", variable: "ANTHROPIC_API_KEY", origin: "environment" });
  });

  it("reports no key when there is none", async () => {
    for (const n of NAMES) delete process.env[n];
    const env = await import("../src/lib/env.js");
    expect(env.aiCredential()).toBeNull();
    expect(env.describeCredential(null)).toContain("only recorded answers");
  });
});
