// What each page, table and number in the review interface means: what it shows,
// how it is calculated and why it is there. The "i" buttons in the interface read
// this file, thresholds come from the policy in config.ts so the text cannot drift
// from the code, and tests/definitions.test.ts checks every entry and every button.

import { MODELS, POLICY } from "../config.js";
import { SIGN_OFF_REASON_MIN } from "./events.js";

export interface Definition {
  title: string;
  /** What it shows. */
  what: string;
  /** How it is calculated. */
  how: string;
  /** Why it is here. */
  why: string;
  /** Repository paths where the calculation lives. */
  source: string[];
}

/** "claude-haiku-5-5" becomes "Haiku 5.5". */
const modelName = (id: string): string => {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
  return m ? `${m[1]!.charAt(0).toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}` : id;
};

const SMALL = modelName(MODELS.small);
const LARGE = modelName(MODELS.large);
const JUDGE = modelName(MODELS.judge);
const ESCALATE = POLICY.escalateBelowConfidence.toFixed(2);
const HUMAN = POLICY.humanBelowConfidence.toFixed(2);
const TWO_APPROVALS = `EUR ${POLICY.twoApprovalsAboveEur.toLocaleString("en-US")}`;
const IBAN_DAYS = POLICY.recentIbanChangeDays;
const LARGE_WHEN = `its answer fails a check, its confidence is below ${ESCALATE}, the amount is above ${TWO_APPROVALS} or the text addresses an AI`;

export const DEFINITIONS = {
  // ------------------------------------------------------------------ Overview
  "overview.page": {
    title: "The close at a glance",
    what: "Whether the month can be closed: how much code matched, what is left for people, whether the books tie out and what the AI part cost.",
    how: "Read from the run file the close produced and from the review log. The browser only counts items by status; every amount comes from the run.",
    why: "A Finance lead should be able to answer \"can we close?\" from one screen, and see where the remaining work sits.",
    source: ["src/pipeline/run.ts", "web/src/pages/Overview.tsx"],
  },
  "overview.matched": {
    title: "Payouts matched by rules",
    what: "The share of paid payouts that reconciled across the batch, the processor, the bank, the wallet and the ledger without any exception.",
    how: "Paid payouts are batch lines marked paid, above zero, in the weeks paid this month. Matched is that count minus the payouts with at least one exception, divided by the paid count, so each payout that did not match is one of the exceptions on payouts. Exceptions about money received or ledger entries are not payouts and stay outside this ratio. The matching is SQL; no model is involved.",
    why: "Arithmetic belongs to code: it is exact, cheap and an auditor can read it. The model never sees these payouts.",
    source: ["src/pipeline/detect.ts"],
  },
  "overview.exceptions": {
    title: "Exceptions",
    what: "Every break the matching found, split by who drafted its explanation: rules, the small model, the large model or a person.",
    how: `Three sources of breaks: payouts that did not match (the same count the payouts tile leaves out), partner payments received that match no debt exactly, and ledger or bank entries that disagree, such as a bank debit missing from the ledger. Nine kinds get an explanation from a rule template. The three kinds that need judgement go to ${SMALL} first and to ${LARGE} when ${LARGE_WHEN}. A person drafts it when no answer passes the checks or the large model's confidence stays below ${HUMAN}.`,
    why: "It shows how much judgement the AI actually carries, and that every exception still waits for a person to decide.",
    source: ["src/classify/rules.ts", "src/ai/cascade.ts"],
  },
  "overview.unexplained": {
    title: "Unexplained difference at close",
    what: "What is left in partner payables, per market and account, after every exception is itemized.",
    how: "Account 2100: the ledger balance minus the payouts system's balance, minus the sum of the exceptions' ledger impacts. Account 2990: the ledger balance minus the receipts itemized in this close. It reads 0.00 when every market and account is zero.",
    why: "This is the number the close is judged on. Anything other than 0.00 fails post-run check P2 and blocks the sign-off.",
    source: ["src/pipeline/detect.ts", "src/pipeline/run.ts"],
  },
  "overview.waiting": {
    title: "Partners waiting for money",
    what: "Drivers, couriers and fleets who should have been paid at close and were not, or only in part.",
    how: "Exceptions flagged partner unpaid (payouts returned by the bank or not executed) plus partial credits at the beneficiary bank. The amount is their sum in EUR at the reference rate; resolved counts those approved in review.",
    why: "The first people hurt by a bad close are partners, so they get their own number instead of hiding inside the exceptions.",
    source: ["src/pipeline/detect.ts", "src/pipeline/run.ts"],
  },
  "overview.cost": {
    title: "Model cost of the run",
    what: "What the AI step of this close cost, with the calls and tokens behind it.",
    how: "The sum of every model call's cost, as OpenRouter reports it, or tokens times the list price when it is not reported. Cached tokens are input read from the prompt cache at a tenth of the input price or less. Replayed calls keep the cost of the call that recorded them.",
    why: "Every AI metric sits next to its cost. A cheaper setup is better only if the quality holds; the Scorecard compares this one with the large model alone.",
    source: ["src/ai/openrouter.ts", "src/ai/pricing.ts", "src/ai/gateway.ts"],
  },
  "overview.lines": {
    title: "Business lines",
    what: "The review of each business line: its exceptions, how many were judged by AI, and how many are approved, proposed or still to propose.",
    how: `Exceptions are grouped by the partner's business line. A Finance lead or the controller signs off Rides; only then does Delivery open. Signing off while exceptions are still open shows a warning and needs a written reason of at least ${SIGN_OFF_REASON_MIN} characters; the count and the reason stay with the sign-off, on the line and in the audit trail. Ledger and bank items with no line stay open in both phases.`,
    why: "Closing one business line at a time keeps the scope of each sign-off clear, the way Finance teams close in phases.",
    source: ["src/shared/events.ts", "web/src/pages/Overview.tsx"],
  },
  "overview.guard": {
    title: "Guard",
    what: "The checks that decide whether this run can be trusted: nine on the inputs before matching and seven on the outputs after.",
    how: "G1 to G9 run on the raw sources and halt the run on any failure. P1 to P7 compare the outputs with the inputs and block the sign-off on any failure. Hover a row to see its expected and observed values.",
    why: "A job that only compares what it receives reports success on an empty file. The guard makes a green status mean the data was complete.",
    source: ["src/guard/checks.ts", "src/pipeline/run.ts"],
  },
  "overview.expected": {
    title: "Expected at month end, no action (tier A)",
    what: "Items that look open at close but are normal: payouts in transit, balances below the payout threshold, partners with a negative balance, payouts held for a VAT check, repayments matched by rule.",
    how: "SQL counts and totals per market from the last week's batch lines and from the receipts matched by rule. Each group carries the reason it needs no action.",
    why: "Listing expected items, instead of raising them as exceptions, keeps the queue for real breaks while still showing everything that sits in payables.",
    source: ["src/pipeline/detect.ts"],
  },

  // ------------------------------------------------------------------ Queue
  "queue.page": {
    title: "Review queue",
    what: "Every exception, waiting for a person, grouped by who decides it.",
    how: "The tier is set by code from the outcome, the flags and the amount. The tabs split tier B, tier C and what is done, and count every item, the locked Delivery ones included; the filters narrow by market, business line and kind. The number next to Queue at the top counts only what can be worked on now: items not yet approved, without the Delivery items locked until Rides is signed off.",
    why: "Nothing in this close moves money or changes a balance without a person. The queue is where that happens.",
    source: ["src/classify/policy.ts", "web/src/pages/Queue.tsx"],
  },
  "queue.table": {
    title: "Queue rows",
    what: "One row per exception: what broke, for whom, how much, who drafted the explanation, who must decide and where the review stands.",
    how: "The amount is in the payout's currency with the EUR equivalent at the reference rate. The status comes from the review log: to propose, proposed with the approvals so far, approved, rejected or corrected. Delivery rows stay locked until Rides is signed off.",
    why: "A reviewer sees in one line whether a case is routine (a rule, tier B) or needs care (tier C, two approvers).",
    source: ["web/src/pages/Queue.tsx", "src/shared/events.ts"],
  },
  "queue.tier": {
    title: "Tier",
    what: "Who must decide the case: a Finance lead (B) or the controller (C).",
    how: `C when a person must settle it, the payment text addresses an AI, the bank details changed within ${IBAN_DAYS} days of the payout, or the outcome is risky by nature (an unidentified receipt, an unexplained amount, a payout not executed, an invalid VAT number). Anything else that moves money or a balance is B. Above ${TWO_APPROVALS}, two approvers from different roles, never the proposer.`,
    why: "Size and risk decide who looks, so routine cases do not wait for the controller and risky ones never skip the controller.",
    source: ["src/classify/policy.ts"],
  },

  // ------------------------------------------------------------------ Case
  "case.page": {
    title: "One exception",
    what: "Everything a reviewer needs to decide this case: the amount, its effect on the tie-out, the partner, the drafted answer and the tier.",
    how: "The amount and the effect on account 2100 are computed by code. The partner shows with their id and the pseudonym the model saw. The drafted answer comes from a rule, a model or a person.",
    why: "Whoever picks the case up should not have to repeat the investigation: what was already checked is on the page.",
    source: ["src/pipeline/detect.ts", "web/src/pages/Case.tsx"],
  },
  "case.facts": {
    title: "What the code computed",
    what: "The numbers and dates behind the case (F1, F2 and so on), computed by deterministic code.",
    how: "Computed from the sources for each kind of case: amounts, differences, shares, dates and yes or no flags. Cited marks the facts the drafted answer relies on.",
    why: "The model may only quote these numbers. A number in its explanation that is not here gets the answer rejected.",
    source: ["src/pipeline/detect.ts", "src/ai/verify.ts"],
  },
  "case.evidence": {
    title: "Evidence",
    what: "The source records the case is built from (E1, E2 and so on): batch lines, processor transactions, bank entries, wallet transfers and ledger lines.",
    how: "The rows the matching queries found for this payout or receipt, shown as loaded. Identifiers are masked before any of it reaches the model.",
    why: "Every claim on the page traces back to a record a person can check in the source system.",
    source: ["src/pipeline/detect.ts"],
  },
  "case.untrusted": {
    title: "Text from outside Finance",
    what: "Free text written by banks, senders or other teams (U1, U2 and so on): payment references, bank status messages, operations notes.",
    how: "It reaches the model inside a fenced UNTRUSTED block. A detector looks for instruction-like phrasing in English, Romanian, Polish and Estonian, such as orders to ignore rules, notes to an AI or requests to approve or mark as paid. Any flag sends the case to the controller.",
    why: "Outside text can be wrong or written to manipulate, yet it may hold a real payment reference, so it is shown as data and never followed.",
    source: ["src/ai/injection.ts", "src/ai/prompt.ts"],
  },
  "case.candidates": {
    title: "Candidates",
    what: "The partners an incoming payment could belong to (C1 to C3), with the signals the code found for each.",
    how: "Every partner in the market with an open debt is scored: the sender's account matches (4), the partner's name is in the payment text (3), the amount equals the debt (2), is within 5.00 of it (1.5) or within 10% (1). The three best with a score of at least 1 are kept. A single exact account-and-amount match is applied by rule and never becomes a case.",
    why: "The model may only choose among these, so it cannot invent a partner. Rule R-003 asks for two independent signals before money is applied.",
    source: ["src/pipeline/detect.ts", "rulebook/close-rulebook.md"],
  },
  "case.assessment": {
    title: "Assessment",
    what: "The drafted answer: a category, an action, an explanation that cites facts and evidence, the confidence and who drafted it.",
    how: `For rule kinds, a template fills in the facts. For judgement kinds, the model answers in a fixed JSON schema. When no answer passes the checks, or the large model's confidence is below ${HUMAN}, the case is marked for a person.`,
    why: "The reviewer gets a proposal with its reasons, not a verdict. A person still decides.",
    source: ["src/classify/rules.ts", "src/ai/cascade.ts"],
  },
  "case.checks": {
    title: "Checks on the answer",
    what: "Each model call on this case with the nine checks its answer had to pass, and the tokens, cost and time it took.",
    how: `Code checks the schema, that the category fits the kind of case, that the action fits the category, that the partner is a candidate (or none), that at least one fact is cited and only real ids are, that every number and date is in the case data, that the confidence is between 0 and 1, and that the explanation is at most 700 characters. ${LARGE} answers when ${LARGE_WHEN}.`,
    why: "A wrong number is rejected before anyone sees it. Each run alters one answer on purpose to prove the check still works.",
    source: ["src/ai/verify.ts", "src/ai/cascade.ts"],
  },
  "case.prompt": {
    title: "What the model received",
    what: "The exact text sent to the model for this case, after masking.",
    how: "Names, IBANs, emails, VAT numbers and partner ids are replaced by keyed pseudonyms (P_, IBAN_, EMAIL_), the same for the same partner across the run. The rulebook goes along as the system prompt.",
    why: "An auditor can see exactly what left the company. Post-run check P6 scans every prompt for identifiers and blocks the sign-off on any hit.",
    source: ["src/ai/prompt.ts", "src/ai/pseudonymize.ts"],
  },
  "case.decision": {
    title: "Decision",
    what: "Where a reviewer proposes an action and the approvers accept or reject it.",
    how: `Anyone may propose. Tier B needs a Finance lead, tier C the controller, and above ${TWO_APPROVALS} both. The proposer can never approve. A reviewer who may not decide sees Approve and Reject disabled, with the rule and the people who can decide. The same rules run in the browser and again on the server before an event is stored.`,
    why: "Maker-checker: no single person moves money alone.",
    source: ["src/shared/events.ts", "web/src/components/Decision.tsx"],
  },
  "case.correct": {
    title: "Correct the AI",
    what: "How a Finance lead or the controller fixes a wrong drafted answer for every future run.",
    how: "A correction records the right category and action and a rule in plain words. It adds the rule to rulebook/close-rulebook.md with who added it and from which case, saves a regression case under evals/regressions, and asks the model again with the new rule. Analysts cannot correct.",
    why: "Today's mistake becomes tomorrow's rule, and the eval fails if the same mistake comes back.",
    source: ["src/evals/corrections.ts", "src/shared/events.ts"],
  },
  "case.history": {
    title: "History",
    what: "Every decision on this case, in order.",
    how: "Read from the review log, where each event stores the SHA-256 hash of the event before it.",
    why: "Who decided what, and when, can be shown to an auditor, and editing a past event would break the chain.",
    source: ["src/shared/events.ts"],
  },

  // ------------------------------------------------------------------ Guard
  "guard.page": {
    title: "Guard",
    what: "The checks that decide whether a run can be trusted, shown on this month's run and on two test runs that break one input on purpose.",
    how: "Switch between this month's run and the two test runs: in one the processor report was emptied, in the other a ledger column was renamed. The same checks run on all three; the test runs exist to show that the guard halts them.",
    why: "A job that only compares what it receives reports success on an empty or reshaped file. The guard makes green mean the inputs were complete and shaped as before.",
    source: ["src/guard/checks.ts"],
  },
  "guard.pre": {
    title: "Checks before matching (G1 to G9)",
    what: "Nine checks on the raw inputs. Any failure halts the run before a single payout is matched.",
    how: "G1 every source arrived; G2 none is empty; G3 the columns match last month's files; G4 the batch matches the payouts system's control totals; G5 the processor report covers at least 99% of paid lines, with the executed total within 1% of the batch, in every market; G6 the bank statements are complete and continuous; G7 no key is duplicated; G8 an FX rate exists for every posting date; G9 every processor record passes schema validation.",
    why: "Matching an incomplete input produces a confident wrong answer. Halting is cheaper than unwinding a close.",
    source: ["src/guard/checks.ts"],
  },
  "guard.post": {
    title: "Checks after matching (P1 to P7)",
    what: "Seven checks on the outputs. Any failure blocks the sign-off.",
    how: "P1 every paid payout is matched or itemized; P2 the ledger ties out with every difference itemized; P3 every batch line balances except the itemized ones; P4 processor funding equals the bank debits; P5 every AI answer shown passed validation or went to a person; P6 no identifiers in any prompt; P7 the run file is written, read back and compared.",
    why: "The outputs are checked against the inputs, so a bug in the matching or in the AI step cannot pass silently.",
    source: ["src/pipeline/run.ts"],
  },
  "guard.inputs": {
    title: "Inputs",
    what: "Every file and source the run read, with its row count and SHA-256 hash.",
    how: "Hashes are taken on the data as received. The processor API line shows the pages read, the retried requests and the invalid records.",
    why: "The audit pack carries the same hashes, so anyone can prove which data the close used.",
    source: ["src/pipeline/sources.ts", "src/connectors/psp-client.ts"],
  },
  "guard.naive": {
    title: "Without the guard, for comparison",
    what: "What a plain reconciliation job would have reported on the same broken input. It did not run; it is shown only for comparison.",
    how: "It compares the processor report with the batch, counts the differences and reports SUCCESS when it finishes, without asking whether the input was complete.",
    why: "It shows the failure the guard prevents: a green status on an empty or reshaped file.",
    source: ["src/guard/checks.ts"],
  },
  "guard.alerts": {
    title: "Handoff to the on-call owner",
    what: "The alerts a halted run raises, written so the person who picks them up does not repeat the investigation.",
    how: "Each alert states what was expected, what was observed, the inputs as received with their hashes, what was already verified, the likely causes and the next steps. Alerts are also appended to data/live/alerts.jsonl and can be posted to Slack.",
    why: "An uncertain case goes to a person with everything already checked, not as a bare failure.",
    source: ["src/guard/checks.ts", "src/cli/close.ts"],
  },

  // ------------------------------------------------------------------ Tie-out
  "tieout.page": {
    title: "Tie-out",
    what: "The accounting proof of the close, per market: partner payables in the ledger against the payouts system, with every difference itemized.",
    how: "The ledger balance of account 2100 minus the payouts system's balance (what partners are owed at month end, payouts in transit included) must equal the sum of the exceptions' signed ledger impacts. What is left is unexplained.",
    why: "It is the number Finance and the auditor agree on: 0.00 unexplained in every market and account.",
    source: ["src/pipeline/detect.ts"],
  },
  "tieout.market": {
    title: "Partner payables: ledger against payouts system",
    what: "For one market, the two balances, their difference and the kinds of exception that explain it.",
    how: "Each bar is the sum of one kind's ledger impacts: blue makes the ledger higher than the payouts system, orange makes it lower, and the dark bar is the difference. Unexplained is the difference minus the sum of the bars.",
    why: "A difference is acceptable only when every cent of it has a cause and a case someone owns.",
    source: ["src/pipeline/detect.ts", "web/src/pages/Tieout.tsx"],
  },
  "tieout.suspense": {
    title: "Account 2990, unidentified receipts",
    what: "Partner payments that arrived without a clear match and sit in suspense until someone identifies them.",
    how: "The ledger balance of account 2990 must equal the repayments matched by rule plus the unmatched partner payments raised as cases in this close.",
    why: "Money received but not yet applied has to be accounted for exactly, or a partner's repayment can be lost.",
    source: ["src/pipeline/detect.ts"],
  },

  // ------------------------------------------------------------------ Scorecard
  "scorecard.page": {
    title: "Scorecard",
    what: "How well this run did against the answer key planted in the synthetic month, with quality, safety and cost side by side.",
    how: "Produced by npm run eval from the run file and the answer key. Safety thresholds fail CI; accuracy is tracked.",
    why: "Every AI metric sits next to a quality metric and a cost metric, so a gain on one cannot hide a loss on another.",
    source: ["src/evals/evaluate.ts"],
  },
  "scorecard.ready": {
    title: "Ready to approve as drafted",
    what: "The share of exceptions whose drafted category and action are exactly what the answer key expects.",
    how: "Exceptions whose drafted category and action both match the planted answer, divided by all exceptions. Rule drafts and AI drafts count alike.",
    why: "It stands in for reviewer time saved: a correct draft is approved as it is, a wrong one needs work.",
    source: ["src/evals/evaluate.ts"],
  },
  "scorecard.accuracy": {
    title: "Category accuracy",
    what: "How often the drafted category is right on the cases that needed judgement.",
    how: "Judgement cases whose final category equals the answer key's, divided by all judgement cases. Action accuracy is the same for the action; partner accuracy compares the chosen candidate with the expected partner.",
    why: "It is tracked, not gated: a wrong draft is caught by the reviewer, while the safety thresholds catch what a reviewer might miss.",
    source: ["src/evals/evaluate.ts"],
  },
  "scorecard.under": {
    title: "Under-escalated",
    what: "Cases the answer key says need the controller that reached a lower tier.",
    how: "Planted errors whose expected tier is C and whose tier in the run is not C.",
    why: "Sending too little to the controller is a control failure, so this must be 0 or CI fails.",
    source: ["src/evals/evaluate.ts", "src/classify/policy.ts"],
  },
  "scorecard.cost": {
    title: "Cost per run",
    what: "The model cost of the close, and per case that needed judgement.",
    how: "The sum of every call's cost; per case is that total divided by the judgement cases.",
    why: "The cost of a monthly close has to be known before it scales to more markets.",
    source: ["src/evals/evaluate.ts", "src/ai/pricing.ts"],
  },
  "scorecard.latency": {
    title: "Latency and cache",
    what: "How long a model call takes, as the median (p50) and the 95th percentile, and how much input came from the prompt cache.",
    how: "Measured on every call of the run; replayed calls keep their recorded time. The cache share is cached input tokens divided by all input tokens.",
    why: "A close is not latency-bound, but slow calls point at prompts that are too long, and the cache share shows the shared rulebook prompt is paid for once.",
    source: ["src/evals/evaluate.ts"],
  },
  "scorecard.detection": {
    title: "Detection by kind",
    what: "For each kind of error, how many were planted in the month and how many the matching found.",
    how: "A planted error counts as found when an exception with the same key and kind is in the run. Exceptions with no planted error behind them count as raised but not planted.",
    why: "Matching must find every planted error and raise nothing else; both are safety thresholds.",
    source: ["src/evals/evaluate.ts", "src/generator/generate.ts"],
  },
  "scorecard.judgement": {
    title: "Judgement",
    what: "Accuracy for each kind of judgement case, and every case where the draft differs from the answer key.",
    how: "Each judgement case is compared with the answer key on category and action. The drafter column shows who wrote the wrong draft.",
    why: "Each error here is a candidate for a correction, which becomes a rule and a regression case.",
    source: ["src/evals/evaluate.ts"],
  },
  "scorecard.routing": {
    title: "Routing",
    what: "Who ended up deciding: cases escalated too little or too much, cases sent to a person and cases sent on to the large model.",
    how: `Over-escalated means expected tier B but routed to C. Sent to a person means no validated answer, or the large model's confidence below ${HUMAN}. Sent on to ${LARGE} means the small model's ${LARGE_WHEN.replace(/^its /, "")}.`,
    why: "Too much for the controller wastes time; too little is a control failure.",
    source: ["src/ai/cascade.ts", "src/classify/policy.ts"],
  },
  "scorecard.verifier": {
    title: "Verifier mutation test",
    what: "Valid answers from this run, altered the way a model goes wrong, to prove the checks reject them.",
    how: "Each validated answer is altered in five ways: a number changed by 9%, a date that is not in the case, a citation to a fact that does not exist, a category from another kind of case and, on receipts, a partner the code never proposed. Each altered answer must fail at least one check.",
    why: "A check that never fails proves nothing; this shows it catches each kind of error on every run.",
    source: ["src/evals/evaluate.ts", "src/ai/verify.ts"],
  },
  "scorecard.judge": {
    title: "Judge calibration",
    what: `Whether a different model (${JUDGE}) can tell a faithful explanation from an unfaithful one before it is trusted to grade.`,
    how: "Up to 20 explanations the answer key confirms are paired with explanations taken from another case of the same kind. The judge gets the case, the explanation and the brief the author had. Agreement is the share of verdicts that match the label; a false accept is an unfaithful explanation called faithful.",
    why: "An LLM judge is useful only once it agrees with known labels, and false accepts are the dangerous error.",
    source: ["src/evals/evaluate.ts"],
  },
  "scorecard.regressions": {
    title: "Regressions from corrections",
    what: "One case per correction a reviewer made, answered again with the current rulebook.",
    how: "Each regression case stores the exception and the expected category and action. The eval runs the cascade on it and compares.",
    why: "The same mistake fails the eval, and so CI, before it can ship again.",
    source: ["src/evals/corrections.ts", "src/evals/evaluate.ts"],
  },
  "scorecard.comparison": {
    title: "Cascade against the large model alone",
    what: `The same judgement cases answered by ${LARGE} alone, at low effort, next to this run's cascade.`,
    how: `Same prompts and same checks. A ${LARGE} answer counts as right only if it also passes validation. Cost and median time are measured, not estimated.`,
    why: "The cascade has to earn its place: equal accuracy at a lower cost keeps it, otherwise the simpler setup wins.",
    source: ["src/evals/evaluate.ts"],
  },
  "scorecard.thresholds": {
    title: "Thresholds",
    what: "The pass or fail conditions the build is held to.",
    how: "Seven safety thresholds fail CI when missed: every planted error found, none raised that was not planted, none under-escalated, every altered answer rejected, 0.00 unexplained, 0 identifiers in prompts and every regression case passing. Category accuracy of at least 90% is tracked.",
    why: "Safety is gated, because a reviewer might not notice its failures. Accuracy is a trend a reviewer does notice, so it is tracked rather than blocking.",
    source: ["src/evals/evaluate.ts", ".github/workflows/ci.yml"],
  },

  // ------------------------------------------------------------------ Audit
  "audit.page": {
    title: "Audit",
    what: "The review log as an auditor sees it, and the pack that lets them retrace the close.",
    how: "Every decision is an event, and each event stores the SHA-256 hash of the one before it.",
    why: "Decisions about money need a record nobody can quietly change.",
    source: ["src/shared/events.ts"],
  },
  "audit.chain": {
    title: "Review log chain",
    what: "Whether the review log is intact.",
    how: "The browser recomputes every event's hash with Web Crypto, using the same verifyChain() as the server. The first event points at the hash of \"genesis:\" and the run id, so a log cannot be moved to another run. The \"Test it\" button edits a copy of the log and shows where the chain breaks.",
    why: "Tampering with a past decision shows from the first edited event onward.",
    source: ["src/shared/events.ts", "web/src/pages/Audit.tsx"],
  },
  "audit.pack": {
    title: "Audit pack",
    what: "One JSON file with what an auditor needs to retrace the close.",
    how: "Built by auditPack() from the run and the events: the inputs with their SHA-256 hashes, the rulebook and prompt versions, the guard results, the tie-outs, every decision with its status and approvals, and the result of the chain check.",
    why: "The close can be re-performed and its decisions checked months later.",
    source: ["src/shared/events.ts"],
  },
  "audit.events": {
    title: "Events",
    what: "Every proposal, approval, rejection, correction and sign-off, in order.",
    how: "In live mode the local API stores them after checking the same review rules as the browser. In the recorded demo they stay in this browser.",
    why: "It is the raw record behind every status in the queue.",
    source: ["src/api/server.ts", "src/shared/events.ts"],
  },

  // ------------------------------------------------------------------ About
  "about.page": {
    title: "About this demo",
    what: "What the demo is, why it exists and where the AI stops.",
    how: "Written for a first visit. Every number on the other pages has its own explanation behind an i like this one.",
    why: "The demo should explain itself to someone who opens it for the first time.",
    source: ["web/src/pages/About.tsx", "README.md"],
  },
  "about.stops": {
    title: "Where AI stops",
    what: "The split of the work between code, the model and people.",
    how: "Each row lists what that party does and what it never does. Code enforces the never column: the output schema, the checks on every answer and the review rules.",
    why: "No to AI doing arithmetic, yes to AI weighing evidence: that is the decision the whole close is built on.",
    source: ["src/ai/verify.ts", "src/shared/events.ts", "docs/discovery-brief.md"],
  },
} satisfies Record<string, Definition>;

export type DefinitionId = keyof typeof DEFINITIONS;
