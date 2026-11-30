// npm run eval -- [--mode replay|auto|live] [--judge] [--compare] [--fake]
// Scores data/out/normal/run.json against the answer key and writes evals/report.json and report.md.
// Exits with code 1 when a safety threshold fails (CI gate).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PATHS } from "../config.js";
import { FakeGateway } from "../ai/fake-gateway.js";
import { RecordingGateway, type AiMode } from "../ai/gateway.js";
import { buildSystemPrompt, loadRulebook } from "../ai/prompt.js";
import { Pseudonymizer } from "../ai/pseudonymize.js";
import { numbersIn } from "../ai/verify.js";
import type { TruthItem } from "../domain/types.js";
import { evaluate, GATING, scorecardMarkdown } from "../evals/evaluate.js";
import { readSources, toTyped } from "../pipeline/sources.js";
import type { RunBundle } from "../shared/run-types.js";
import { aiCredential, describeCredential, loadEnv } from "../lib/env.js";
import { argValue, hasFlag } from "./args.js";

loadEnv();
const mode = (argValue("--mode") ?? "replay") as AiMode;
const runPath = argValue("--run") ?? `${PATHS.out}/normal/run.json`;
const bundle = JSON.parse(readFileSync(runPath, "utf8")) as RunBundle;
const truth = JSON.parse(readFileSync(`${PATHS.generated}/normal/_eval/truth.json`, "utf8")) as TruthItem[];
const gateway = hasFlag("--fake") ? new FakeGateway() : new RecordingGateway(mode, PATHS.aiCache);
if (!hasFlag("--fake") && mode !== "replay") console.log(`  ${describeCredential(aiCredential())}`);

const raw = await readSources(`${PATHS.generated}/normal`, { pspFaultRate: 0 });
const typed = toTyped(raw);
const system = buildSystemPrompt(loadRulebook());
const cascade = {
  gateway,
  system,
  payees: new Map(typed.payees.map((p) => [p.payee_id, p])),
  pseudo: new Pseudonymizer(process.env.PSEUDONYM_SECRET || "local-demo-pseudonym-secret"),
  extraNumbers: numbersIn(system).flatMap((x) => x.values),
  faultIds: new Set<string>(),
};

const card = await evaluate({ bundle, truth, gateway, cascade, withJudge: hasFlag("--judge"), withComparison: hasFlag("--compare"), log: (m) => console.log(`  ${m}`) });
mkdirSync("evals", { recursive: true });
writeFileSync("evals/report.json", JSON.stringify(card, null, 2));
writeFileSync("evals/report.md", scorecardMarkdown(card));

for (const t of card.thresholds) console.log(`${t.ok ? "pass" : "FAIL"}  ${t.name}: ${t.actual} (target ${t.target})${GATING.has(t.name) ? "" : "  [tracked]"}`);
console.log(`\ncategory accuracy ${card.judgement.category_accuracy}%, ${card.judgement.errors.length} judgement error(s); cost $${card.cost.total_usd.toFixed(4)}`);
const failed = card.thresholds.filter((t) => GATING.has(t.name) && !t.ok);
if (failed.length) {
  console.error(`\n${failed.length} gating threshold(s) failed`);
  process.exit(1);
}
