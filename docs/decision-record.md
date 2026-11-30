# Decision record

## ADR-001: a dedicated service, kept small

- **Context:** three markets, two business lines, about 50,000 payout lines a month, personal and financial data, an auditor and a model in the loop.
- **Decision:** a small service with a guard, SQL matching, a narrow AI step, role-based approvals and an eval. No job scheduler, no microservices, no queue: one process per close, one bundle out.
- **Consequences:** it is easy to run and to read. Scaling (see the README) changes the storage and the scheduling, not the logic.

## ADR-002: matching in SQL, in Postgres

- **Context:** Finance analysts and auditors must be able to read how a break was found.
- **Decision:** every match and every break is a SQL query over the loaded sources (PGlite in the demo, the warehouse in production). TypeScript computes the facts around each break.
- **Consequences:** the same queries run on a warehouse. A wrong match is a code bug with a test, not a model mistake.

## ADR-003: a cascade, measured against the obvious alternative

- **Context:** most judgement cases are easy; a few are not.
- **Decision:**
  - The small model (Claude Haiku 5.5, low effort) answers first.
  - The large model (Claude Opus 5.5, medium effort) answers only when the first answer fails a check, is below 0.80 confidence, the amount is above EUR 1,000, or the text addresses an AI.
  - A person decides below 0.70 confidence.
  - The eval also runs the large model alone, at low effort, on the same prompts, and the scorecard shows both, so the cascade has to earn its place on quality and cost.
- **Consequences:** two models means two prompt caches. The comparison decides whether the cascade stays.

## ADR-004: recorded answers for CI and the public demo

- **Context:** CI and a public page must not need an API key or spend money; reviewers must see the exact answers that were reviewed.
- **Decision:** every model call is recorded by a hash of the exact request. Replay mode never calls the API and fails if an answer is missing.
- **Consequences:**
  - Changing the rulebook or a prompt invalidates the recordings, so the regression suite must be re-run live and re-recorded before the change can merge. That is the intended guard on prompt changes.

## ADR-005: no money moves without a person

- **Context:** every action in this close changes money or a partner balance.
- **Decision:** there is no auto-approved tier for exceptions. Rules and the model draft; people approve.
  - Expected items (payouts in transit, balances below the threshold) are listed as information, with counts and totals.
  - Repayments that match a partner exactly on account and amount are applied by rule.
- **Consequences:** the automation metric is "ready to approve as drafted", not "closed without a human".

## ADR-006: Claude through OpenRouter, pinned to Anthropic

- **Context:** the demo runs on an OpenRouter key. A company would call its own Anthropic account, so both routes must give the same answers and the same records.
- **Decision:**
  - The gateway picks the route from the key: OpenRouter's chat completions API with plain `fetch`, or the Anthropic SDK.
  - Through OpenRouter, every call is pinned to Anthropic's own endpoint, with no fallback to another provider or model.
    - Only endpoints that enforce the output schema are used.
    - Premium-priced tiers are capped out.
  - Effort goes as `reasoning.effort`, which OpenRouter passes to Claude 5.5 as Anthropic's own effort setting.
  - The rulebook prompt carries one cache breakpoint.
  - Recordings are keyed by the request, not the route, so a run recorded through OpenRouter replays anywhere.
- **Consequences:**
  - One more processor sits in the data path (see the threat model).
  - The cost per call is the one OpenRouter reports.
  - Anthropic's server-side refusal fallback is not available through OpenRouter, so a declined case goes to the large model or to a person.
  - A rejected key, no credit or no matching endpoint stops the run; an outage sends the case to a person.
