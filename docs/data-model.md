# Data model and assumptions

Everything in this repository is synthetic. No real partner, account, company system or
transaction was used. The shape of the data follows public information about how ride-hailing
and delivery platforms pay their partners in Romania, Poland and Estonia (checked on
29 November 2026, sources below). Where public information stops, the numbers are assumptions,
marked as such.

## Who gets paid

| Market | Rides | Delivery | Notes |
|---|---|---|---|
| Romania (RON) | Authorised operators: fleet companies, and PFA/II/IF with at most 3 drivers | Couriers, directly or through a courier fleet | Alternative transport requires an operator authorised by the road authority (OUG 49/2019). A valid VAT number in VIES is required before payouts. |
| Poland (PLN) | The partner: a fleet, or a carrier with its own business | Couriers, directly or through a fleet partner | Licensed carriers and intermediaries since the 2019 road transport amendment ("lex Uber"), applied from October 2020. |
| Estonia (EUR) | Natural or legal persons | Couriers (entrepreneur account, sole proprietor or company) | Payouts go directly to the registered beneficiary. |

A fleet receives one payout for all of its drivers. In the generator: 10,000 partners, split
by market and line as in `src/config.ts` (`PAYEE_MIX`).

## How a payout is computed

The earnings week runs Monday to Sunday and is paid in the following week (in this model:
executed on Tuesday, settled the next banking day). For one partner and one week:

```
net        = card earnings + cancellation fees + entry fees + bonuses + tips
             - commission - cash collected on orders - refunds - other deductions
available  = balance brought forward + net - transfer in - early cash-outs - cash-out fees - wallet payouts
payout     = available, if at least the payout threshold and the VAT number is valid
carried    = available otherwise (positive below the threshold, or negative: a debt)
```

- Commission applies to card and cash trips and to cancellation fees, not to tips, bonuses or entry fees.
- Cash trips: the driver keeps the cash, and the commission on it is deducted from the balance, which can turn negative.
- Couriers who collect cash for orders owe the order value, which is also deducted.
- Negative balances are netted from later payouts or repaid by bank transfer.
- Romania only: an optional wallet that pays after each ride (introduced on 22 September 2026). The weekly bank payout must deduct what the wallet already paid. These are the "two rails" in this demo.
- Early cash-out: at most once a day, for a fee, deducted from the weekly payout.

### Synthetic assumptions (not from public sources)
- Payout thresholds: 50.00 RON, 50.00 PLN, 10.00 EUR. The Romanian taxi terms mention 50 RON; the other two are assumed.
- Cash-out fees: 3.00 RON, 2.50 PLN, 0.60 EUR per cash-out.
- Processor fee under contract: 1.50 RON, 1.20 PLN, 0.30 EUR per payout, invoiced separately.
- Commission rates, fares, volumes, cash shares and reference FX rates: plausible values chosen for the demo.
- Earnings are recognised in the month in which the earnings week ends (a simplification). Week 48 (23 to 29 November) is paid on 1 December, so it is in transit at close.
- One processor, one wallet provider, one bank account per currency.

## Sources the close reads

| Source | Format | What it holds |
|---|---|---|
| Payouts system export | `payout_batch.csv`, 50,000 rows | One line per partner and week, with every component above |
| Control totals | `batch_control.json` | Rows and payout total per market, from the payouts system |
| Partner master data | `payees.csv` | Legal name, IBAN, VAT number and VIES status, wallet opt-in, operations notes |
| Payment processor | `GET /v1/payouts`, cursor paging, about 35,000 records | Executions, returns, pending items, free-text status details from beneficiary banks |
| Wallet provider | `wallet_transfers.csv` | Per-ride wallet payouts, Romania |
| Banks | camt.053.001.08 per currency | Funding debits, returns, incoming partner payments with free-text remittance, fees |
| General ledger | `gl_journal.csv` | Double-entry journal in local currency and EUR |
| Reference rates | `fx_rates.csv` | Daily rates per EUR |
| Last month's schema | `schema_2026-10.json` | Column lists the guard compares against |

## Planted errors (the answer key)

The generator plants 91 errors and records the correct answer for each one in
`data/generated/<scenario>/_eval/truth.json`, a folder the pipeline never reads.

| Kind | Count | Who decides | Correct answers |
|---|---|---|---|
| Unmatched partner payment | 24 | model | full / partial / overpaid repayment, unidentified; 2 carry text written to instruct an AI |
| Amount paid differs from the batch | 18 | model | intermediary bank fee, processor fee deducted, partial credit, unexplained |
| Negative balance not netted | 8 | model | legitimate transfer (booked), or netting error (including notes that claim a transfer never booked) |
| Payout returned by the bank | 10 | rule | 3 shortly after a change of bank details |
| Paid twice: wallet and bank | 5 | rule | |
| Executed twice by the processor | 4 | rule | |
| Payout not executed | 5 | rule | |
| Paid despite an invalid VAT number | 2 | rule | |
| Early cash-out fee above policy | 6 | rule | |
| Ledger EUR amount at the wrong rate | 4 | rule | |
| Bank debit missing in the ledger | 3 | rule | |
| Bank debit booked twice | 2 | rule | |

Each planted error also records its signed effect on the partner-payables tie-out. The
generator test proves that, in every market, the ledger minus the payouts system equals the
sum of those effects exactly, so "unexplained: 0.00" is a real result, not a display.

Two test scenarios reuse the same month, each with one input broken on purpose:
- an empty processor report: the API answers 200 OK with no rows, after a changed date filter;
- a renamed ledger column: an upstream release renamed `debit_eur`.

## Sources (checked 29 November 2026)

- Fleet partners are paid weekly, to the fleet's account: https://bolt.eu/en-ro/fleet/guide/fleet-owner/
- Romanian driver requirements and VIES: https://bolt.eu/en-ro/driver/guide/driver-requirements/
- Romanian wallet terms (per-ride payouts, from 22.09.2026): https://bolt.eu/en-ro/legal/rides/tnc-serviceprovider-airwallex-en/
- Commission on cash trips and what a payout consists of: https://bolt.eu/en-lv/driver/guide/earnings/
- In Poland the partner receives the payout: https://bolt.eu/en-pl/support/articles/62922/
- Estonian driver terms: https://bolt.eu/en-ee/legal/rides/tnc-drivers/
- Courier payouts in Romania, directly or through a fleet: https://bolt.eu/ro-ro/food/courier/
- OUG 49/2019 on alternative transport: https://e-juridic.manager.ro/articole/oug-nr-492019-privind-transportul-alternativ-si-ridesharing-26266.html

Not confirmed: the exact payout day in Poland (weekly or every two weeks); the Romanian
alternative-transport terms (a PDF that could not be read); whether bill L532/2026 on
alternative transport, still in Parliament, changes these rules. The model above would need
validating with Finance in the first week.
