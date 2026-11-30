// npm run generate -- [--seed 20261130] [--scenario normal|empty-psp-report|renamed-column|all]

import { DEFAULT_SEED, PATHS } from "../config.js";
import { generateMonth } from "../generator/generate.js";
import { SCENARIOS, writeMonth, type Scenario } from "../generator/write.js";
import { argValue } from "./args.js";

const seed = Number(argValue("--seed") ?? DEFAULT_SEED);
const which = argValue("--scenario") ?? "all";
const scenarios: Scenario[] = which === "all" ? SCENARIOS : [which as Scenario];

const month = generateMonth(seed);
for (const s of scenarios) {
  const dir = writeMonth(month, PATHS.generated, s);
  console.log(`wrote ${dir}`);
}
console.log(
  `${month.payees.length} partners, ${month.batch.length} weekly payout lines, ${month.psp.length} processor transactions, ` +
    `${month.bank.length} bank entries, ${month.wallet.length} wallet transfers, ${month.gl.length} journal lines, ${month.truth.length} planted errors`,
);
