# Discovery brief: partner payouts at month-end close

A one-page brief, written the way it would be agreed with a Finance team before building
anything. The facts about the team are assumptions to validate in the first week.

## The request

"We need an AI that reconciles partner payouts."

## What I would say

No to an AI that does the reconciliation. Matching 32,000 payouts against a processor, three bank
accounts, a wallet and the ledger is arithmetic. Code does it exactly, every time, in seconds,
and an auditor can read the SQL. A model doing arithmetic is slower, costs more and can be
confidently wrong.

Yes to AI where the work is judgement:
- incoming transfers with free-text references;
- differences explained only by a bank's message in another language;
- operations notes that claim something the data may not show.

That is about 50 cases a month out of 32,000 payouts. People keep the decisions that move
money.

## Who gets hurt if the output is wrong

- **A driver or courier who is not paid,** or is paid late. In this month: 20 partners waiting for money at close.
- **The company, when a payout goes out twice:** paid on both rails, executed twice, or a debt not netted.
- **The books, when the ledger and the payouts system disagree** and nobody can say why.

## The number we agree on

1. **Unexplained difference at close:** partner payables in the ledger minus the payouts system, after every itemised exception. Target: 0.00 in every market.
2. **Partners waiting for money at close:** returned, late or partly paid payouts, each with an owner.
3. **Reviewer time per close** (measured with the team, not claimed here): how many exceptions are ready to approve as drafted.

Every AI metric is reported next to a quality metric and a cost metric. The model cost per close is part of the scorecard.

## Simple automation or a dedicated service?

- **One market, a few hundred payouts:** a scheduled script with a spreadsheet of exceptions is enough. I would build that first and stop.
- **Three markets, two business lines, personal data, an auditor and a model in the loop:** a dedicated service is justified. It needs a guard that refuses false greens, role-based approvals, an audit trail, masking and an eval that gates changes.

This repository is the second case, kept as small as that allows. See `docs/decision-record.md`.

## Where AI stops

| Code | Model | People |
|---|---|---|
| Loads, checks and matches every source; computes every amount; finds every break; ties the ledger out | Reads free text, weighs the evidence the code assembled, proposes a category and an action, says when it is unsure | Approve or reject every action that moves money or a balance; sign off each business line; turn every mistake into a rule |

## To validate in week one

- How partners are paid in each market: fleets versus individuals, payout day, the wallet's share.
- Which differences Finance chases today, and how long each takes.
- Who owns the processor contract, the wallet, and the decision on fees taken by intermediary banks.
- Whether the payouts system can export control totals at the same cut-off as the batch.
