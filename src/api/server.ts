// Local API for live mode: serves the runs, records review events (with the same
// rules the browser enforces), applies corrections, and serves the built UI.
// Binds to 127.0.0.1 only. npm run serve, then open http://127.0.0.1:8787

import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { PATHS } from "../config.js";
import { RecordingGateway } from "../ai/gateway.js";
import { Pseudonymizer } from "../ai/pseudonymize.js";
import { applyCorrection } from "../evals/corrections.js";
import { loadEnv } from "../lib/env.js";
import { readSources, toTyped } from "../pipeline/sources.js";
import { appendEvent, auditPack, checkEvent, reduce, type ReviewEvent } from "../shared/events.js";
import type { ExceptionRecord, RunBundle } from "../shared/run-types.js";

loadEnv();
const PORT = Number(process.env.PORT ?? 8787);
mkdirSync(PATHS.live, { recursive: true });

const readJson = <T>(path: string): T | null => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null);
const base = readJson<RunBundle>(`${PATHS.out}/normal/run.json`);
if (!base) {
  console.error("No run found. Run `npm run generate` and `npm run close` first.");
  process.exit(1);
}
const eventsPath = `${PATHS.live}/events-${base.run_id}.json`;
const overridesPath = `${PATHS.live}/overrides-${base.run_id}.json`;
let events: ReviewEvent[] = readJson<ReviewEvent[]>(eventsPath) ?? [];
let overrides: Record<string, ExceptionRecord> = readJson(overridesPath) ?? {};

/** The run as reviewers see it: re-assessed cases replace the originals, marked as such. */
const current = (): RunBundle => ({ ...base, exceptions: base.exceptions.map((e) => overrides[e.id] ?? e) });

const raw = await readSources(`${PATHS.generated}/normal`, { pspFaultRate: 0 });
const payees = new Map(toTyped(raw).payees.map((p) => [p.payee_id, p]));
const gateway = new RecordingGateway("auto", PATHS.aiCache);
const pseudo = new Pseudonymizer(process.env.PSEUDONYM_SECRET || "local-demo-pseudonym-secret");

const DraftSchema = z.object({
  actor: z.string(),
  type: z.enum(["proposed", "approved", "rejected", "corrected", "line_signed_off"]),
  exception_id: z.string().optional(),
  line: z.enum(["rides", "delivery"]).optional(),
  payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});
const CorrectionSchema = z.object({ exception_id: z.string(), category: z.string(), action: z.string(), rule: z.string(), actor: z.string() });

const app = new Hono();
app.get("/api/health", (c) => c.json({ ok: true, mode: "live", run_id: base.run_id }));
app.get("/api/run", (c) => c.json(current()));
app.get("/api/runs/halted", (c) => c.json(readJson(`${PATHS.out}/empty-psp-report/run.json`)));
app.get("/api/runs/schema-drift", (c) => c.json(readJson(`${PATHS.out}/renamed-column/run.json`)));
app.get("/api/scorecard", (c) => {
  const s = readJson("evals/report.json");
  return s ? c.json(s) : c.json({ error: "no scorecard yet" }, 404);
});
app.get("/api/events", (c) => c.json(events));
app.post("/api/events", async (c) => {
  const parsed = DraftSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Malformed event." }, 400);
  const r = await appendEvent(current(), events, parsed.data);
  if (r.error) return c.json({ error: r.error }, 400);
  events = r.events;
  writeFileSync(eventsPath, JSON.stringify(events, null, 1));
  return c.json({ events });
});
app.post("/api/corrections", async (c) => {
  const parsed = CorrectionSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Malformed correction." }, 400);
  const b = parsed.data;
  // Check the review rules first: a refused correction must leave no trace in the rulebook.
  const draft = { actor: b.actor, type: "corrected" as const, exception_id: b.exception_id, payload: { category: b.category, action: b.action, rule: b.rule } };
  const refusal = checkEvent(current(), reduce(current(), events), draft);
  if (refusal) return c.json({ error: refusal }, 400);
  try {
    const res = await applyCorrection({
      bundle: current(),
      exceptionId: b.exception_id,
      category: b.category,
      action: b.action,
      rule: b.rule,
      actor: b.actor,
      baseContext: { gateway, payees, pseudo, faultIds: new Set() },
    });
    const ev = await appendEvent(current(), events, { actor: b.actor, type: "corrected", exception_id: b.exception_id, payload: { category: b.category, action: b.action, rule: `${res.rule_id}: ${b.rule}` } });
    if (ev.error) return c.json({ error: ev.error }, 400);
    events = ev.events;
    writeFileSync(eventsPath, JSON.stringify(events, null, 1));
    if (res.rerun) {
      overrides = { ...overrides, [b.exception_id]: res.rerun };
      writeFileSync(overridesPath, JSON.stringify(overrides));
    }
    return c.json(res);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});
app.get("/api/audit-pack", async (c) => c.json(await auditPack(current(), events)));
app.use("/*", serveStatic({ root: "./web/dist" }));

serve({ fetch: app.fetch, port: PORT, hostname: "127.0.0.1" }, (info) => {
  console.log(`Payout Close Guard (live) on http://127.0.0.1:${info.port}  run ${base.run_id}, ${events.length} review events`);
});
