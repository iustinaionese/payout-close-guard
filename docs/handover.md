# Handover and runbook

What a team needs to own this after the person who built it moves on.

## Running a close

1. Put the month's exports in place (in this demo: `npm run generate`).
2. Run `npm run close`.
   - The guard checks every source first.
   - If it halts, an alert explains what was expected, what was found, which inputs were read (with hashes), what was already verified, the likely causes and the next steps.
   - Nothing is booked and no partner balance changes on a halted run.
3. Run `npm run build:web && npm run serve`, then open http://127.0.0.1:8787.
4. Review the queues:
   - the Finance lead approves items that move money or a balance (tier B);
   - the controller decides risky or unclear ones (tier C).
   - Rides is signed off first; Delivery opens after that.
5. Download the audit pack from the Audit page and file it with the close.

## What each guard alert means

| Check | Meaning | First thing to do |
|---|---|---|
| G1 | A source did not arrive | Check the export jobs |
| G2 | A source is empty (for example, the processor API returned 0 rows) | Re-pull the source and compare its row count with the batch |
| G3 | Columns changed since last month | Map the change in the loader; never guess columns |
| G4 | The batch does not match the payouts system's control totals | Re-export both at the same cut-off |
| G5 | The processor report does not cover the payouts sent | Re-pull for the full month; check which processor accounts were used |
| G6 | A bank statement is incomplete or does not continue | Request the full camt.053 from the bank |
| G7 | Duplicate keys in a source | De-duplicate at the source |
| G8 | Missing reference FX rates | Backfill the rates |
| G9 | Processor records fail validation | Update the connector schema with the payments team |
| P1 to P7 | An output does not match its inputs | Do not sign off; open an incident with the run id |

## Owners

| What | Owner |
|---|---|
| The pipeline code and the guard | Finance engineering (the engineer who built it, until handover) |
| The rulebook (`rulebook/close-rulebook.md`) | The Finance lead. Every rule records its date, the case it came from and who added it. |
| The regression cases (`evals/regressions/`) | Added by corrections. They are never edited by hand, only re-recorded. |
| Tier B approvals | Finance leads |
| Tier C decisions | The financial controller |
| Model choice and spend | Finance engineering, within the budget agreed with the budget owner |

## Changing a rule or a prompt

1. Edit the rulebook, or make a correction from the case page (this writes the rule and a regression case).
2. Run `npm run eval -- --mode auto` to answer the regression cases with the new rule and record the answers.
3. Commit the rulebook, the regression case and the new recordings together. CI replays them; a missing or failing case fails the build.

## Cost and switching it off

- The scorecard shows the model cost of each run, per case and per model.
- Use a dedicated key with a monthly spend limit (on OpenRouter, or in the Anthropic Console), so the cost is attributable and capped.
- The key goes in `.env` as `OPENROUTER_API_KEY` or `ANTHROPIC_API_KEY`; the close prints which route and which variable it uses, never the key.
- **Kill switch:** remove the key, or run with `--mode replay`.
  - The close still runs.
  - Rule cases are unaffected.
  - Judgement cases with no recorded answer stop the run, so nothing reaches reviewers unchecked.
- To retire the AI step entirely, route the three judgement kinds to people.
  - In `src/pipeline/run.ts`, replace the `assessCase` call with a person-review assessment.
  - The rest of the close does not depend on the model.

## Known limits

- The data is synthetic.
- The payout model follows public information and would be validated with Finance in week one (see `docs/data-model.md`).
- One processor, one wallet provider and one bank account per currency are assumed.
- In this demo, the model output for both business lines is computed up front and released for review in order. In production, the next line would be processed only after sign-off.
