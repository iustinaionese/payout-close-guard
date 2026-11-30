// Personal and business identifiers never reach the model. Each one is replaced
// by a stable token (the same partner always gets the same token in a run), so
// the model can still reason about "the same partner" without knowing who it is.

import { hmac } from "../lib/hash.js";
import type { Payee } from "../domain/types.js";
import { shortName } from "../generator/texts.js";

export type TokenKind = "P" | "IBAN" | "VAT" | "EMAIL" | "SENDER";

export class Pseudonymizer {
  constructor(private readonly secret: string) {}

  token(kind: TokenKind, value: string): string {
    return `${kind}_${hmac(this.secret, `${kind}:${value.trim().toLowerCase()}`).slice(0, 6)}`;
  }

  /** Replacement pairs for one partner: names, short names, ids, IBAN, VAT number, email. */
  forPayee(p: Payee): [string, string][] {
    const t = this.token("P", p.payee_id);
    const pairs: [string, string][] = [
      [p.legal_name, t],
      [shortName(p.legal_name), t],
      [p.payee_id, t],
      [p.iban, this.token("IBAN", p.iban)],
      [p.email, this.token("EMAIL", p.email)],
    ];
    if (p.vat_id) pairs.push([p.vat_id, this.token("VAT", p.vat_id)]);
    return pairs.filter(([from]) => from.length >= 3);
  }
}

const IBAN_RE = /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.]+\b/g;
const PHONE_RE = /\+\d[\d\s-]{7,}\d|\b\d{10,}\b/g;
const PAYEE_ID_RE = /\b(?:RO|PL|EE)-[RD]-\d{6}\b/g;

/**
 * Applies the known replacements (longest first, case-insensitive), then masks
 * anything that still looks like an IBAN, email, phone number or partner id.
 */
export function mask(text: string, pairs: [string, string][], p: Pseudonymizer): string {
  let out = text;
  for (const [from, to] of [...pairs].sort((a, b) => b[0].length - a[0].length)) {
    out = out.replace(new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), to);
  }
  return out
    .replace(IBAN_RE, (m) => p.token("IBAN", m))
    .replace(EMAIL_RE, (m) => p.token("EMAIL", m))
    .replace(PHONE_RE, "[PHONE]")
    .replace(PAYEE_ID_RE, (m) => p.token("P", m));
}
