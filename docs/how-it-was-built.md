# How it was built

Built with Claude Code (Claude Opus 5.5) in November 2026. I set the goal and the constraints, approved the plan, made the calls on scope, hosting and the model provider, and reviewed each stage. Claude Code wrote the code, the tests and the first drafts of these documents, and ran every check.

## The order of the work

1. **The payout model first**, from public sources: who gets paid, how a weekly payout is computed, which channels pay it ([data-model.md](data-model.md)).
2. **A generator with an answer key.** Each planted error is recorded with its expected category, action, tier and ledger impact. Draws are fixed per week, so planting one error never shifts the others.
3. **The guard, the SQL matching and the tie-out**, proven on the answer key before any model was involved: all planted errors found, none extra, 0.00 unexplained.
4. **The AI layer:** masking, the injection detector, the checks, the cascade and the recordings, developed against an offline stand-in and then run live.
5. **The eval:** paired metrics, the mutation test, the comparison with the large model alone, the judge and the regressions.
6. **The review interface, the event log and the MCP server.**
7. **The live run, then a clean clone with no key,** to prove that a visitor sees the same result.

## What the checks caught along the way

- **A partner's name in four prompts.** On the first full run, post-run check P6 found a fleet's legal name in four prompts about debts not netted. Masking had covered the case's own partner, not the fleet that an operations note pointed to. Every partner referenced in the evidence and the texts is now masked; 0 of 50 prompts have hits since.
- **A refused correction that left a rule behind.** An API test showed a correction refused by the review rules after it had already written its rule and regression case. The rules are now checked first, so a refused correction leaves no trace.
- **Four "model errors" that were errors in the answer key.** The eval reported four partial repayments classified as unidentified receipts. All four came from an account not on file. With the amount far from the debt, only the name links them to the partner, so rule R-003 (two independent signals) says investigate. The model had applied the rulebook and the answer key had not, so the key was fixed, not the prompt.
  - Fixing it exposed a second bug: an explicit `undefined` took the parameter's default, so the key still expected a partner on those four. Partner accuracy went from 80% to 100% once that was fixed.
- **A judge that could not see the rules.** The first calibration of the judge (Claude Sonnet 5.5) agreed on 62.5% of 40 labelled explanations. It accepted none of the 20 wrong ones, but rejected 15 of the 20 correct ones for citing rules it had never been shown. Given the same brief the author had, it agreed on all 40.
- **An account id in what the MCP server returns.** The privacy test looked for the word "IBAN", which real answers contain, so it failed for the wrong reason. Rewritten with the same patterns as check P6, it found a real issue: a fact naming the account an operations note points to. That account now shows as the pseudonym the model saw.
- **Rejected keys.** The gateway first knew only the Anthropic API, so an OpenRouter key was refused there; it now speaks to both. The next failure came from an older `OPENROUTER_API_KEY` set in the Windows environment, which Node's own `.env` loader keeps over the file. Now the key in `.env` wins, the key's format picks the route, and the run prints which variable it used, never the key.
- **Every recording missed on a Windows clone.** Git for Windows checks text out with CRLF by default, which changed every prompt built from the rulebook. A clean-clone test showed it before anyone else could. The rulebook is now read with normalized line endings, and the repository keeps LF everywhere.
- **Haiku priced as Opus.** Costs were looked up by the exact model id, so a dated id would have fallen back to the large model's price. They now match by prefix and fall back to the requested model.

## What it cost

About $0.92 in model calls for the whole build. That covers the probes, the live close ($0.156), the comparison with Opus alone ($0.417), both judge calibrations and the correction rehearsal.

## What I would do next

- **Harder wrong examples for the judge:** right numbers with a wrong cause, a wrong partner or a wrong action.
- **Batch processing for the judgement cases:** a close is not latency-bound, and batch prices are half.
- **Data-contract tests on the real sources**, owned with the teams that produce them.
- **Rulebooks per market**, with the shared rules on top.
