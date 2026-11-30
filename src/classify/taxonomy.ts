// What each kind of break can turn out to be, and what Finance may do about it.
// The model may only answer inside this list; the validator enforces it.

import type { ExceptionKind } from "../shared/run-types.js";

export interface KindTaxonomy {
  categories: Record<string, string>;
  /** Allowed actions per category. */
  actions: Record<string, string[]>;
}

export const TAXONOMY: Record<ExceptionKind, KindTaxonomy> = {
  partner_receipt: {
    categories: {
      repayment_full: "The payment settles the partner's whole outstanding debt.",
      repayment_partial: "The payment covers part of the partner's debt; the rest stays open.",
      repayment_overpaid: "The payment exceeds the partner's debt and the excess must be refunded.",
      unidentified_receipt: "No partner can be identified with enough confidence.",
    },
    actions: {
      repayment_full: ["apply_to_balance"],
      repayment_partial: ["apply_to_balance"],
      repayment_overpaid: ["apply_and_refund_excess"],
      unidentified_receipt: ["investigate"],
    },
  },
  amount_mismatch: {
    categories: {
      intermediary_bank_fee: "An intermediary or correspondent bank deducted a charge on the way.",
      psp_fee_deducted: "The processor deducted its own fee from the payout instead of invoicing it.",
      partial_credit_limit: "The beneficiary bank credited only part of the amount because of an account limit.",
      unexplained_amount: "Nothing in the evidence explains the difference.",
    },
    actions: {
      intermediary_bank_fee: ["pay_difference"],
      psp_fee_deducted: ["pay_difference_and_raise_with_psp"],
      partial_credit_limit: ["reissue_remainder"],
      unexplained_amount: ["investigate"],
    },
  },
  debt_not_netted: {
    categories: {
      legit_balance_transfer: "The debt was moved to another account and the move is booked on that account.",
      netting_error: "The debt was not netted and no booked transfer accounts for it.",
    },
    actions: { legit_balance_transfer: ["confirm_transfer"], netting_error: ["recover_via_netting"] },
  },
  payout_returned: {
    categories: { payout_returned: "The beneficiary bank returned the payout." },
    actions: { payout_returned: ["contact_partner_update_iban", "verify_identity_then_update_iban"] },
  },
  paid_on_both_rails: {
    categories: { paid_on_both_rails: "Wallet payouts were not deducted from the weekly bank payout." },
    actions: { paid_on_both_rails: ["recover_via_netting"] },
  },
  duplicate_execution: {
    categories: { duplicate_execution: "The processor executed the same instruction more than once." },
    actions: { duplicate_execution: ["recover_duplicate_payout"] },
  },
  late_payout: {
    categories: { late_payout: "The payout was scheduled but the processor has not executed it." },
    actions: { late_payout: ["chase_psp"] },
  },
  vies_invalid_paid: {
    categories: { vies_invalid_paid: "A payout went out while the partner's VAT number was not valid in VIES." },
    actions: { vies_invalid_paid: ["compliance_review"] },
  },
  cashout_fee_mismatch: {
    categories: { cashout_fee_mismatch: "Early cash-out fees above the published fee." },
    actions: { cashout_fee_mismatch: ["refund_fee_difference"] },
  },
  gl_fx_rate: {
    categories: { gl_fx_rate: "The EUR amount was posted at a rate other than the reference rate of the day." },
    actions: { gl_fx_rate: ["post_fx_adjustment"] },
  },
  gl_missing_posting: {
    categories: { gl_missing_posting: "A bank debit has no journal entry." },
    actions: { gl_missing_posting: ["post_missing_entry"] },
  },
  gl_double_posting: {
    categories: { gl_double_posting: "The same bank debit was booked more than once." },
    actions: { gl_double_posting: ["reverse_duplicate_entry"] },
  },
};

export const ACTION_LABEL: Record<string, string> = {
  apply_to_balance: "Apply the payment to the partner's balance",
  apply_and_refund_excess: "Apply the payment and refund the excess",
  investigate: "Investigate before anything is booked",
  pay_difference: "Pay the partner the difference",
  pay_difference_and_raise_with_psp: "Pay the difference and raise the fee with the processor",
  reissue_remainder: "Re-issue the unpaid remainder",
  confirm_transfer: "Confirm and document the balance transfer",
  recover_via_netting: "Recover the amount from the next payout",
  contact_partner_update_iban: "Ask the partner for correct bank details, then pay again",
  verify_identity_then_update_iban: "Verify the partner's identity before any new bank details",
  recover_duplicate_payout: "Recover the duplicate and raise it with the processor",
  chase_psp: "Chase the processor and get the partner paid",
  compliance_review: "Stop further payouts and review compliance",
  refund_fee_difference: "Refund the overcharged fees to the partner",
  post_fx_adjustment: "Post an FX adjustment entry",
  post_missing_entry: "Post the missing journal entry",
  reverse_duplicate_entry: "Reverse the duplicate journal entry",
};

export const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  Object.values(TAXONOMY).flatMap((t) => Object.entries(t.categories).map(([k]) => [k, k.replace(/_/g, " ")])),
);

/** Categories and actions the model may return (the three judgement kinds). */
export const AI_CATEGORIES = ["partner_receipt", "amount_mismatch", "debt_not_netted"].flatMap((k) => Object.keys(TAXONOMY[k as ExceptionKind].categories));
export const AI_ACTIONS = [...new Set(["partner_receipt", "amount_mismatch", "debt_not_netted"].flatMap((k) => Object.values(TAXONOMY[k as ExceptionKind].actions).flat()))];
