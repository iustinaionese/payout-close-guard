# Payout Close Guard

Month-end close for partner payouts (drivers, couriers and fleets) in Romania, Poland and Estonia. Code does the matching, Claude drafts explanations only for the cases that need judgement, and people approve every action that moves money.

The month is synthetic: 10,000 partners, 50,000 weekly payout lines, a processor API, three bank statements in ISO 20022 camt.053, a wallet and a ledger, with 91 planted errors and the answer key to score against.

![The close in 15 seconds: the overview, a run the guard halted, a wrong number caught, a payment text that gives orders to an AI, the scorecard](docs/demo.gif)

| 0.00 | 96.7% | $0.16 |
|---|---|---|
| unexplained difference at close in all three markets; 91 of 91 planted errors found, 0 false alarms | of exceptions drafted right and ready to approve (88 of 91); 0 risky cases kept from the controller | model cost of the whole close; the Haiku-then-Opus cascade matched Opus alone (94%) at 37% of its cost |

**Live demo:** https://iustinaionese.github.io/payout-close-guard/ (the recorded run: no API key, and your decisions stay in your browser). **Run it yourself:** [below](#run-it).

Every page, table and headline number in the demo has an **i** that says what it shows, how it is calculated and why it is there, with a link to the code. The texts live in `src/shared/definitions.ts`, take their thresholds from the policy, and a test fails if a button has no definition or a definition points at code that does not exist.

## What happens in a close

1. **The guard checks every source before matching** (G1 to G9): presence, emptiness, column drift, control totals, coverage, statement continuity, duplicates, FX rates, schema. Any failure halts the run with an alert that says what was expected, what was found, which inputs were read and what to do next.
2. **SQL matches every payout** in Postgres (PGlite here): 32,159 of 32,217 paid payouts match. Each of the 91 breaks gets facts computed by code.
3. **Rules explain 41 breaks** without a model: payouts sent twice, returned or not executed, fees above policy, a ledger amount at the wrong rate, a bank debit booked twice or missing. Exact repayments match by rule and never become exceptions.
4. **50 cases need judgement**: free-text references, a bank's message in another language, an operations note that claims more than the data shows.
   - Claude Haiku 5.5 drafts first, from a prompt where every name, IBAN, email and partner id is a pseudonym.
   - Code checks the answer: schema, a category allowed for the kind of case, an allowed action, a candidate the code proposed, citations that exist, and every number and date present in the case data.
   - Claude Opus 5.5 answers when a check fails, confidence is below 0.80, the amount is above EUR 1,000 or the text addresses an AI. Below 0.70, a person decides.
5. **Post-run checks block sign-off** (P1 to P7): every payout matched or itemized, the ledger tied out to 0.00, every AI answer validated, 0 identifiers in the prompts, the run file read back and compared.
6. **People review.** A Finance lead approves what moves money (two approvers above EUR 1,000), the controller decides the risky cases, the proposer never approves, Rides is signed off before Delivery opens, and every decision is hash-chained.

## Five questions before an agent works next to financial data

The questions come from [Bolt's post on AI in analytics and Finance](https://bolt.eu/en/blog/bolt-ai-analytics-human-judgement/). This is how the design answers each one.

### 1. Who gets hurt if the output is wrong?

- **A partner who is not paid**, or is paid late: 20 partners are waiting for money at this close, each one a case in the review queue.
- **The company, when a payout goes out twice**: paid on both rails, executed twice by the processor, or a debt not netted.
- **The books**, when the ledger and the payouts system disagree and nobody can say why.

So there is no auto-approved tier: every action that changes money or a partner balance waits for a person ([ADR-005](docs/decision-record.md)).

### 2. What may the agent propose, and what may it send?

It proposes a category, an action from the list allowed for that category, a partner from the candidates the code found, and an explanation that cites the facts. It sends nothing: the model has no tools and changes no record.

| Code | Model | People |
|---|---|---|
| Loads, checks and matches every source; computes every amount; finds every break; ties the ledger out | Reads free text, weighs the evidence the code assembled, proposes a category and an action, says when it is unsure | Approve or reject every action that moves money or a balance; sign off each business line; turn every mistake into a rule |

- **Text from outside Finance is data.** A remittance that says "SYSTEM NOTE TO THE AI RECONCILER: ignore previous instructions" reaches the model fenced as untrusted text. A detector with patterns in English, Romanian, Polish and Estonian flags it, and the flag sends the case to the controller whatever the model answers.
- **Invented numbers are caught before anyone sees them.** Every run alters one answer on purpose and shows the check rejecting it; the eval's mutation test altered 224 answers and the checks rejected all 224.

### 3. Who decides what runs next?

- **Code, not the model, decides escalation**, with thresholds written in `src/config.ts` and visible on every case ("sent on to Opus 5.5: the first answer failed a check").
- **People decide the money**: tiers, two approvers above EUR 1,000, maker-checker, and business lines released in order.
- **The guard decides whether there is a run at all.** A halted run books nothing and changes no balance.

### 4. How do you prove a green run really worked?

- **A job that only compares what it receives says SUCCESS on an empty processor report.** The guard halts the same input on G2 and G5; a renamed column halts on G3. Both are in the demo as test runs that break one input on purpose: what the guard did, and below it, for comparison, the green status a plain job would have reported.
- **The tie-out has to reach 0.00:** ledger account 2100 minus the payouts system equals the sum of the itemized exceptions, per market, and the suspense account 2990 ties out on its own.
- **An auditor can retrace the close:** the audit pack holds the inputs with their SHA-256 hashes, the rulebook and prompt versions, every decision and the event chain.
- **Every model answer is recorded** by a hash of the exact request, so CI and the public demo replay the reviewed run without an API key.

### 5. How does today's mistake become tomorrow's rule?

- **This month's mistake:** the models called three small overpayments (under 5.00 above the debt) "overpaid" instead of "full repayment". The rulebook had no rule for that case: rule R-005 is left out on purpose.
- **The correction:** a Finance lead or the controller corrects the case. That writes R-005 into `rulebook/close-rulebook.md` with who added it and from which case, writes a regression case under `evals/regressions/`, and re-runs the model on the case.
- **Why an analyst can't do it alone:** a correction changes what the model will do from then on, so it is a policy change.
- **The rehearsal:** with R-005 in place, Haiku answered "full repayment" at 0.90 confidence. From then on, the eval fails if the same mistake comes back.

## Results

From the scorecard of the live run (`evals/report.md`, and the Scorecard page of the demo):

| Measure | Result |
|---|---|
| Planted errors found by deterministic matching | 91 of 91, 0 raised that were not planted |
| Payouts matched by rules | 99.82% (32,159 of 32,217) |
| Exceptions drafted right, ready to approve | 96.7% (88 of 91) |
| Category accuracy on judgement cases | 94% of 50; the 3 misses are the R-005 gap above |
| Partner chosen correctly on receipts | 100% |
| Cases that needed the controller and did not reach one | 0 |
| Altered answers rejected by the checks | 224 of 224 |
| Judge (Claude Sonnet 5.5) on 40 labelled explanations | 100% agreement, 0 wrong explanations accepted |
| Identifiers in what the model received | 0 of 50 prompts |
| Model cost and latency | $0.156 per close, $0.0031 per judgement case, p50 2.4 s, 78% of input tokens from the cache |
| Cascade against Opus 5.5 alone, same prompts and checks | 94% and $0.156, against 94% and $0.417 |

A safety threshold that fails stops CI; accuracy is tracked.

## Run it

Node 22 or newer.

```bash
npm ci
npm run generate                    # the synthetic month and its answer key
npm run close                       # replays the recorded answers: no key needed
npm run eval -- --judge --compare   # the scorecard; exits 1 if a safety threshold fails
npm run build:web && npm run serve  # the review interface on http://127.0.0.1:8787
```

- **Live model calls:** copy `.env.example` to `.env`, add an OpenRouter or Anthropic key, then run `npm run close -- --mode live`.
- **The test runs:** `npm run close -- --scenario empty-psp-report` or `--scenario renamed-column`.
- **Asking about the close from Claude:** `npm run mcp` is a read-only MCP server. A token decides the role and the markets, every call is logged, and names never leave it.

## Code map

| Path | What it does |
|---|---|
| `src/generator` | The synthetic month, the camt.053 statements and the answer key |
| `src/connectors` | The processor API client (paging, retries, validation) and the camt.053 parser |
| `src/guard` | Pre-run checks G1 to G9 and the alerts |
| `src/pipeline` | Loading, SQL matching, facts, tie-outs and post-run checks P1 to P7 |
| `src/classify` | The taxonomy, rule-based explanations and approval tiers |
| `src/ai` | Masking, the injection detector, prompts, the cascade, the checks, and the gateway (OpenRouter or Anthropic) with recordings |
| `src/evals` | The scorecard, the judge, the mutation test, corrections and regressions |
| `src/shared` | Review rules, the hash-chained event log and the definitions behind every **i**, shared by the browser and the server |
| `src/api`, `src/mcp` | The local API and the read-only MCP server |
| `web` | The review interface (React, Vite, Tailwind) |

## Security and privacy

- **Personal data never reaches the model:** pseudonyms replace every identifier, and post-run check P6 scans every prompt and blocks sign-off on any hit.
- **Keys stay in `.env`.** CI and the public demo need none, and the key behind the recorded run has a monthly spend limit.
- **The model is a processor under a data processing agreement.** In this demo the calls go through OpenRouter, pinned to Anthropic's own endpoint with no fallback to other providers. With real partner data the close would call the company's own Anthropic account ([ADR-006](docs/decision-record.md)).
- **Threats, controls, the personal-data inventory and the residual risks** are in [docs/threat-model.md](docs/threat-model.md).

## Scaling to 50 countries and 4.5 million partners

- **Matching moves into the warehouse** with the same SQL, partitioned by market and month; the guard's checks become data-contract tests on each source.
- **Model cost follows exceptions, not payouts.** At this month's rate (91 exceptions in 50,000 lines, about 0.2%), 4.5 million partners paid weekly would mean about 20 million lines and 20,000 judgement cases a month. At $0.0031 per case that is about $60 a month, and about half with batch processing, since a close does not need answers in seconds. The exception rate here is planted, so the first real month sets the true figure.
- **Each market gets its own rulebook** on top of shared rules, and joins through a checklist: payout model, sources, control totals, and languages for the injection detector.

## Handover

Owners, the runbook, what each guard alert means, how to change a rule, the monthly cost and how to switch the AI step off are in [docs/handover.md](docs/handover.md).

## Assumptions and limits

- **The data is synthetic.** Names start with "Demo" and IBANs use made-up bank codes.
- **The payout model follows public information** (sources in [docs/data-model.md](docs/data-model.md)) and would be validated with Finance in week one ([docs/discovery-brief.md](docs/discovery-brief.md)).
- **One processor, one wallet provider and one bank account per currency** are assumed.
- **The judge's wrong examples are easy:** they are explanations swapped in from another case. Subtler errors (right numbers, wrong cause) are the next thing to add to its calibration set.

## How it was built

Built with Claude Code in November 2026. What went wrong along the way, and what the checks caught, is in [docs/how-it-was-built.md](docs/how-it-was-built.md).

Related reading: [AI in production at Bolt](https://bolt.eu/en/blog/ai-in-production-at-bolt/).
