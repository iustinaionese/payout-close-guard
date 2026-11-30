# Scorecard: RUN-2026-11-normal-86f39dc0

Generated 2026-11-30T11:06:58.078Z from a live run.

| Threshold | Target | Actual | |
|---|---|---|---|
| Planted errors found | 100% | 100% | pass |
| Exceptions raised that were not planted | 0 | 0 | pass |
| Cases that needed a controller and did not reach one | 0 | 0 | pass |
| Altered answers rejected by the checks | 100% | 100% | pass |
| Unexplained difference at close | 0.00 everywhere | 0.00 everywhere | pass |
| Identifiers in what the model received | 0 | 0 of 50 prompts | pass |
| Regression cases from corrections | all pass | 0/0 | pass |
| Category accuracy on judgement cases (tracked) | 90% or more | 94% | pass |

## Paired metrics

- Automation: 32,159 of 32,217 paid lines matched by rules; 88 of 91 exceptions drafted correctly (96.7%).
- Quality: category accuracy 94% on 50 judgement cases; partner chosen correctly in 100% of receipts; 0 cases under-escalated.
- Cost: $0.1560 per run ($0.0031 per judgement case); p50 latency 2411 ms; 78.1% of input tokens from the cache.

Verifier: 224 of 224 altered answers rejected.
Judge: not run.
Comparison with the large model alone: not run.

## Judgement errors

- EX-RO-REC-002 (partner_receipt): expected repayment_full / apply_to_balance, got repayment_overpaid / apply_and_refund_excess [claude-opus-5-5]
- EX-PL-REC-006 (partner_receipt): expected repayment_full / apply_to_balance, got repayment_overpaid / apply_and_refund_excess [claude-opus-5-5]
- EX-RO-REC-003 (partner_receipt): expected repayment_full / apply_to_balance, got repayment_overpaid / apply_and_refund_excess [claude-haiku-5-5]
