// Starts the real MCP server over stdio and calls it the way Claude would.
import { existsSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { hasIdentifiers } from "../src/shared/pii.js";

const hasRun = existsSync("data/out/normal/run.json");

async function connect(token: string | undefined) {
  const env = { ...process.env } as Record<string, string>;
  if (token) env.PCG_MCP_TOKEN = token;
  else delete env.PCG_MCP_TOKEN;
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/mcp/server.ts"], env });
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(transport);
  return client;
}
const text = (r: Awaited<ReturnType<Client["callTool"]>>) => ((r.content as { text: string }[])[0]?.text ?? "");

describe.skipIf(!hasRun)("read-only MCP server", () => {
  it("answers an authorised Finance lead", async () => {
    const c = await connect("demo-finance-all-markets");
    const tools = await c.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual(["close_status", "get_exception", "list_exceptions"]);
    const status = JSON.parse(text(await c.callTool({ name: "close_status", arguments: {} })));
    expect(status.run).toMatch(/^RUN-2026-11-normal/);
    // Every market, and one case read in full: a note's target account shows as a pseudonym, not an id.
    expect(hasIdentifiers(text(await c.callTool({ name: "list_exceptions", arguments: { limit: 100 } })))).toBe(false);
    const debt = text(await c.callTool({ name: "get_exception", arguments: { id: "EX-PL-DEBT-001" } }));
    expect(debt).toContain("Account named in the note: P_");
    expect(hasIdentifiers(debt)).toBe(false);
    await c.close();
  });

  it("shows a Poland analyst only Poland, and never a partner's name", async () => {
    const c = await connect("demo-analyst-poland");
    const rows = JSON.parse(text(await c.callTool({ name: "list_exceptions", arguments: { limit: 100 } }))) as { market: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.market))).toEqual(new Set(["PL"]));
    // Real answers say "IBAN" and quote pseudonyms like IBAN_39a40f; neither is an identifier.
    expect(hasIdentifiers(JSON.stringify(rows))).toBe(false);
    await c.close();
  });

  it("refuses a caller without a valid token", async () => {
    const c = await connect(undefined);
    const r = await c.callTool({ name: "close_status", arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Not authorised/);
    await c.close();
  });
});
