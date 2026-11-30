// npm run close -- [--scenario normal] [--mode auto|live|replay] [--fake] [--no-guard] [--inject-faults 1]
//
// --inject-faults N  alters the first answer on N cases on purpose (default 1), so every run proves
//                    its own checks catch an invented number; 0 turns it off
//
// --mode auto    replay recorded answers, call the API only for prompts never seen (default)
// --mode live    always call the API and record the answers
// --mode replay  never call the API; fail if an answer is missing (what CI does)
// --fake         a heuristic stand-in for the model, for offline development only

import { appendFileSync, mkdirSync } from "node:fs";
import { DEFAULT_SEED, PATHS } from "../config.js";
import { FakeGateway } from "../ai/fake-gateway.js";
import { RecordingGateway, type AiMode } from "../ai/gateway.js";
import type { Scenario } from "../generator/write.js";
import { runClose } from "../pipeline/run.js";
import { aiCredential, describeCredential, loadEnv } from "../lib/env.js";
import { argValue, hasFlag } from "./args.js";

loadEnv();

const scenario = (argValue("--scenario") ?? "normal") as Scenario;
const mode = (argValue("--mode") ?? "auto") as AiMode;
const fake = hasFlag("--fake");
const secret = process.env.PSEUDONYM_SECRET || "local-demo-pseudonym-secret";
if (!process.env.PSEUDONYM_SECRET) console.warn("PSEUDONYM_SECRET is not set; using the demo secret (fine for synthetic data only)");

const gateway = fake ? new FakeGateway() : new RecordingGateway(mode, PATHS.aiCache);
if (!fake && mode !== "replay") console.log(`  ${describeCredential(aiCredential())}`);
const started = Date.now();
const bundle = await runClose({
  scenario,
  generatedDir: PATHS.generated,
  outDir: PATHS.out,
  gateway,
  mode: fake ? "fake" : mode === "replay" ? "recorded" : "live",
  secret,
  seed: Number(argValue("--seed") ?? DEFAULT_SEED),
  noGuard: hasFlag("--no-guard"),
  faultCount: Number(argValue("--inject-faults") ?? 1),
  log: (m) => console.log(`  ${m}`),
});
if (fake) console.warn("NOTE: --fake was used. The answers come from a heuristic stand-in, not a model.");

for (const a of bundle.guard.alerts) {
  mkdirSync(PATHS.live, { recursive: true });
  appendFileSync(`${PATHS.live}/alerts.jsonl`, JSON.stringify(a) + "\n");
  console.log(`\nALERT ${a.title}\n  expected: ${a.expected}\n  observed: ${a.observed}`);
  if (process.env.SLACK_WEBHOOK_URL) {
    await fetch(process.env.SLACK_WEBHOOK_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: `*${a.title}*\nExpected: ${a.expected}\nObserved: ${a.observed}\nNext: ${a.next_steps[0] ?? ""}` }),
    }).catch((err) => console.warn(`Slack alert failed: ${err}`));
  }
}
if (bundle.naive) console.log(`\nWithout the guard the job would have said: ${bundle.naive.summary}`);

const t = bundle.totals;
console.log(`\n${bundle.run_id}: ${bundle.status.toUpperCase()} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
if (bundle.status !== "halted") {
  console.log(`  ${t.matched_lines.toLocaleString("en-US")} of ${t.paid_lines.toLocaleString("en-US")} paid lines matched (${t.matched_pct}%), ${t.exceptions} exceptions`);
  console.log(`  by source: ${JSON.stringify(t.by_source)}; tiers B/C: ${t.by_tier.B}/${t.by_tier.C}; escalated to the large model: ${t.escalated_to_large}`);
  console.log(`  model cost: $${bundle.cost.total_usd.toFixed(4)} (${bundle.ai_calls.length} calls, ${bundle.ai_calls.filter((c) => c.replayed).length} replayed)`);
  for (const c of bundle.guard.post) console.log(`  ${c.ok ? "ok  " : "FAIL"} ${c.id} ${c.label}: ${c.observed}`);
}
