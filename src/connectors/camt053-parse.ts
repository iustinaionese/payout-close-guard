// Parses a camt.053 bank statement into entries. The entry kind is inferred
// from the statement's own structure (references, return info, bank
// transaction codes), the way a treasury system would do it.

import { XMLParser } from "fast-xml-parser";
import type { BankEntry, BankEntryKind } from "../domain/types.js";
import type { Currency } from "../config.js";

export interface ParsedStatement {
  currency: Currency;
  iban: string;
  version: string;
  opening: number;
  closing: number;
  declaredEntries: number;
  entries: BankEntry[];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  isArray: (name) => name === "Ntry" || name === "Bal",
});

type Node = Record<string, unknown>;
const get = (o: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Node)[k] : undefined), o);
const text = (v: unknown): string => {
  if (v === undefined || v === null) return "";
  if (typeof v === "object") return String((v as Node)["#text"] ?? "");
  return String(v);
};
const minor = (v: unknown) => Math.round(Number.parseFloat(text(v)) * 100);

function inferKind(direction: "DBIT" | "CRDT", e2e: string, txCode: string, hasReturn: boolean): BankEntryKind {
  if (direction === "DBIT") {
    if (txCode.endsWith("CHRG")) return "bank_fee";
    if (e2e.startsWith("FB-")) return "psp_funding";
    if (e2e.startsWith("IB-")) return "instant_funding";
    if (e2e.startsWith("WF-")) return "wallet_funding";
    return "bank_fee";
  }
  return hasReturn ? "payout_return" : "partner_receipt";
}

export function parseCamt053(xml: string): ParsedStatement {
  const doc = parser.parse(xml) as Node;
  const root = doc.Document as Node | undefined;
  const ns = text(get(root, "@_xmlns"));
  const stmt = get(root, "BkToCstmrStmt", "Stmt") as Node | undefined;
  if (!stmt) throw new Error("camt.053: no Stmt element");
  const currency = text(get(stmt, "Acct", "Ccy")) as Currency;
  const bal = (get(stmt, "Bal") as Node[] | undefined) ?? [];
  const balance = (code: string) => {
    const b = bal.find((x) => text(get(x, "Tp", "CdOrPrtry", "Cd")) === code);
    if (!b) return Number.NaN;
    const v = minor(get(b, "Amt"));
    return text(get(b, "CdtDbtInd")) === "DBIT" ? -v : v;
  };
  const ntries = (get(stmt, "Ntry") as Node[] | undefined) ?? [];
  const entries: BankEntry[] = ntries.map((n) => {
    const direction = text(get(n, "CdtDbtInd")) as "DBIT" | "CRDT";
    const tx = get(n, "NtryDtls", "TxDtls") as Node | undefined;
    const domain = get(n, "BkTxCd", "Domn");
    const txCode = [text(get(domain, "Cd")), text(get(domain, "Fmly", "Cd")), text(get(domain, "Fmly", "SubFmlyCd"))].join("-");
    const role = direction === "DBIT" ? "Cdtr" : "Dbtr";
    const e2e = text(get(tx, "Refs", "EndToEndId"));
    const returnCode = text(get(tx, "RtrInf", "Rsn", "Cd"));
    return {
      entry_ref: text(get(n, "AcctSvcrRef")),
      currency: (text(get(n, "Amt", "@_Ccy")) || currency) as Currency,
      booking_date: text(get(n, "BookgDt", "Dt")),
      value_date: text(get(n, "ValDt", "Dt")),
      direction,
      amount: minor(get(n, "Amt")),
      kind: inferKind(direction, e2e, txCode, returnCode !== ""),
      end_to_end_id: e2e,
      counterparty_name: text(get(tx, "RltdPties", role, "Pty", "Nm")),
      counterparty_iban: text(get(tx, "RltdPties", `${role}Acct`, "Id", "IBAN")),
      remittance: text(get(tx, "RmtInf", "Ustrd")),
      return_code: returnCode,
      bank_tx_code: txCode,
    };
  });
  return {
    currency,
    iban: text(get(stmt, "Acct", "Id", "IBAN")),
    version: ns.split(":").pop() ?? "",
    opening: balance("OPBD"),
    closing: balance("CLBD"),
    declaredEntries: Number(text(get(stmt, "TxsSummry", "TtlNtries", "NbOfNtries")) || 0),
    entries,
  };
}
