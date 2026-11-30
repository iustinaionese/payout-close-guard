// A governed, read-only way for Finance to ask about the close from Claude (or any
// MCP client) instead of exporting spreadsheets: a token decides the role and the
// markets a person may see, every call is logged, and names never leave the system.
//
// Add to an MCP client as a stdio server: command "npx", args ["tsx", "src/mcp/server.ts"],
// cwd = this repository, env PCG_MCP_TOKEN = a token listed (as SHA-256) in config/mcp-access.json.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { PATHS } from "../config.js";
import { mask, Pseudonymizer } from "../ai/pseudonymize.js";
import { ACTION_LABEL } from "../classify/taxonomy.js";
import { sha256 } from "../lib/hash.js";
import { fmt } from "../lib/money.js";
import { reduce, type ReviewEvent } from "../shared/events.js";
import type { ExceptionRecord, Market, RunBundle } from "../shared/run-types.js";

interface Access {
  token_sha256: string;
  name: string;
  role: string;
  markets: Market[];
}

const accessList = JSON.parse(readFileSync("config/mcp-access.json", "utf8")) as { tokens: Access[] };
const token = process.env.PCG_MCP_TOKEN ?? "";
const access = accessList.tokens.find((a) => a.token_sha256 === sha256(token)) ?? null;
const runPath = process.env.PCG_RUN_PATH ?? `${PATHS.out}/normal/run.json`;

function load(): { bundle: RunBundle; events: ReviewEvent[] } {
  const bundle = JSON.parse(readFileSync(runPath, "utf8")) as RunBundle;
  const evPath = `${PATHS.live}/events-${bundle.run_id}.json`;
  const events = existsSync(evPath) ? (JSON.parse(readFileSync(evPath, "utf8")) as ReviewEvent[]) : [];
  return { bundle, events };
}

function audit(tool: string, args: unknown, results: number) {
  mkdirSync(PATHS.live, { recursive: true });
  appendFileSync(`${PATHS.live}/mcp-usage.jsonl`, JSON.stringify({ ts: new Date().toISOString(), who: access?.name ?? "unauthorised", role: access?.role ?? null, tool, args, results }) + "\n");
}

const denied = () => ({ content: [{ type: "text" as const, text: "Not authorised: set PCG_MCP_TOKEN to a token listed in config/mcp-access.json." }], isError: true });

// The same pseudonyms the model saw (pass PSEUDONYM_SECRET in the client env if .env sets one).
const pseudo = new Pseudonymizer(process.env.PSEUDONYM_SECRET || "local-demo-pseudonym-secret");
/** Facts are written for reviewers and can name an account (e.g. the one an operations note points to). */
const clean = (s: string) => mask(s, [], pseudo);

/** What an MCP client may see of a case: no names, no IBANs, no evidence records. */
function view(e: ExceptionRecord, status: string) {
  return {
    id: e.id,
    kind: e.kind_label,
    market: e.market,
    line: e.line || "ledger and bank",
    partner: e.payee_ref ?? "not identified",
    amount: fmt(e.amount, e.currency),
    tier: e.tier,
    status,
    drafted_by: e.assessment.source === "ai" ? e.assessment.model : e.assessment.source,
    category: e.assessment.category,
    proposed_action: ACTION_LABEL[e.assessment.action] ?? e.assessment.action,
    explanation: clean(e.assessment.explanation),
    facts: e.facts.map((f) => clean(`${f.label}: ${f.display}`)),
  };
}

const server = new McpServer({ name: "payout-close-guard", version: "0.1.0" });

server.registerTool(
  "close_status",
  { title: "Close status", description: "Status of the November 2026 payout close for the markets you may see: matching, open items by tier, unexplained difference.", annotations: { readOnlyHint: true } },
  async () => {
    if (!access) return denied();
    const { bundle, events } = load();
    const state = reduce(bundle, events);
    const mine = bundle.exceptions.filter((e) => access.markets.includes(e.market));
    const open = mine.filter((e) => state.items[e.id]?.status !== "approved");
    const result = {
      run: bundle.run_id,
      status: bundle.status,
      payouts_matched_by_rules: `${bundle.totals.matched_lines} of ${bundle.totals.paid_lines}`,
      open_items: { needs_approval: open.filter((e) => e.tier === "B").length, controller: open.filter((e) => e.tier === "C").length },
      unexplained_difference: bundle.tieouts.filter((t) => access.markets.includes(t.market)).map((t) => `${t.market} ${t.account}: ${fmt(t.unexplained, t.currency)}`),
      business_lines: state.lines,
    };
    audit("close_status", {}, 1);
    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
  },
);

server.registerTool(
  "list_exceptions",
  {
    title: "List exceptions",
    description: "Exceptions in this close, newest decisions included. Filter by market, tier (B needs approval, C controller), status or kind.",
    inputSchema: {
      market: z.enum(["RO", "PL", "EE"]).optional(),
      tier: z.enum(["B", "C"]).optional(),
      status: z.enum(["open", "proposed", "approved", "rejected"]).optional(),
      kind: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    annotations: { readOnlyHint: true },
  },
  async (args) => {
    if (!access) return denied();
    const { bundle, events } = load();
    const state = reduce(bundle, events);
    const rows = bundle.exceptions
      .filter((e) => access.markets.includes(e.market))
      .filter((e) => !args.market || e.market === args.market)
      .filter((e) => !args.tier || e.tier === args.tier)
      .filter((e) => !args.kind || e.kind === args.kind || e.kind_label.toLowerCase().includes(args.kind.toLowerCase()))
      .map((e) => view(e, state.items[e.id]?.status ?? "open"))
      .filter((v) => !args.status || v.status === args.status)
      .slice(0, args.limit ?? 25);
    audit("list_exceptions", args, rows.length);
    return { content: [{ type: "text" as const, text: JSON.stringify(rows, null, 2) }] };
  },
);

server.registerTool(
  "get_exception",
  { title: "Get exception", description: "One exception with the facts the code computed, the drafted explanation and its review status.", inputSchema: { id: z.string() }, annotations: { readOnlyHint: true } },
  async ({ id }) => {
    if (!access) return denied();
    const { bundle, events } = load();
    const e = bundle.exceptions.find((x) => x.id === id && access.markets.includes(x.market));
    audit("get_exception", { id }, e ? 1 : 0);
    if (!e) return { content: [{ type: "text" as const, text: "Not found in the markets you may see." }], isError: true };
    const state = reduce(bundle, events);
    return { content: [{ type: "text" as const, text: JSON.stringify({ ...view(e, state.items[e.id]?.status ?? "open"), tier_reason: clean(e.tier_reason), approvals_required: e.approvals_required }, null, 2) }] };
  },
);

await server.connect(new StdioServerTransport());
