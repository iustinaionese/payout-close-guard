import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, loadRulebook } from "../src/ai/prompt.js";

describe("rulebook", () => {
  it("builds the same prompt from a CRLF checkout, so recorded answers still match on Windows", () => {
    const dir = mkdtempSync(join(tmpdir(), "pcg-rulebook-"));
    const text = "# Close rulebook\n\nR-001 (from the start) Never compute a number.\nWhy: an example.\n";
    writeFileSync(join(dir, "lf.md"), text);
    writeFileSync(join(dir, "crlf.md"), text.replace(/\n/g, "\r\n"));
    expect(buildSystemPrompt(loadRulebook(join(dir, "crlf.md")))).toBe(buildSystemPrompt(loadRulebook(join(dir, "lf.md"))));
  });
});
