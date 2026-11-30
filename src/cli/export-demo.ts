// Copies the reviewed runs and the scorecard into the static demo (web/public/demo).
// npm run demo:export

import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { PATHS } from "../config.js";

mkdirSync(PATHS.demo, { recursive: true });
const copies: [string, string][] = [
  [`${PATHS.out}/normal/run.json`, `${PATHS.demo}/run.json`],
  [`${PATHS.out}/empty-psp-report/run.json`, `${PATHS.demo}/run-halted.json`],
  [`${PATHS.out}/renamed-column/run.json`, `${PATHS.demo}/run-schema-drift.json`],
  ["evals/report.json", `${PATHS.demo}/scorecard.json`],
];
for (const [from, to] of copies) {
  if (!existsSync(from)) {
    console.warn(`skipped ${from} (not found)`);
    continue;
  }
  copyFileSync(from, to);
  console.log(`${from} -> ${to}`);
}
