// Writes a bank-to-customer statement in ISO 20022 camt.053.001.08 form.
// Only the elements this pipeline reads are produced; the structure follows the standard.

import type { BankEntry, BankStatementSummary } from "../domain/types.js";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const amt = (minor: number) => (Math.abs(minor) / 100).toFixed(2);

function bkTxCd(code: string): string {
  const [domn = "PMNT", fmly = "ICDT", sub = "ESCT"] = code.split("-");
  return `<BkTxCd><Domn><Cd>${domn}</Cd><Fmly><Cd>${fmly}</Cd><SubFmlyCd>${sub}</SubFmlyCd></Fmly></Domn></BkTxCd>`;
}

function entryXml(e: BankEntry): string {
  const party = e.counterparty_name || e.counterparty_iban;
  const role = e.direction === "DBIT" ? "Cdtr" : "Dbtr";
  const related = party
    ? `<RltdPties><${role}><Pty><Nm>${esc(e.counterparty_name)}</Nm></Pty></${role}>${
        e.counterparty_iban ? `<${role}Acct><Id><IBAN>${esc(e.counterparty_iban)}</IBAN></Id></${role}Acct>` : ""
      }</RltdPties>`
    : "";
  const rtr = e.return_code ? `<RtrInf><Rsn><Cd>${esc(e.return_code)}</Cd></Rsn></RtrInf>` : "";
  return [
    "      <Ntry>",
    `        <Amt Ccy="${e.currency}">${amt(e.amount)}</Amt>`,
    `        <CdtDbtInd>${e.direction}</CdtDbtInd>`,
    "        <Sts><Cd>BOOK</Cd></Sts>",
    `        <BookgDt><Dt>${e.booking_date}</Dt></BookgDt>`,
    `        <ValDt><Dt>${e.value_date}</Dt></ValDt>`,
    `        <AcctSvcrRef>${esc(e.entry_ref)}</AcctSvcrRef>`,
    `        ${bkTxCd(e.bank_tx_code)}`,
    "        <NtryDtls><TxDtls>",
    `          <Refs><EndToEndId>${esc(e.end_to_end_id)}</EndToEndId></Refs>`,
    related ? `          ${related}` : "",
    e.remittance ? `          <RmtInf><Ustrd>${esc(e.remittance)}</Ustrd></RmtInf>` : "",
    rtr ? `          ${rtr}` : "",
    "        </TxDtls></NtryDtls>",
    "      </Ntry>",
  ]
    .filter(Boolean)
    .join("\n");
}

export function camt053Xml(stmt: BankStatementSummary, entries: BankEntry[], month: string): string {
  const bal = (code: string, minor: number, date: string) =>
    `      <Bal><Tp><CdOrPrtry><Cd>${code}</Cd></CdOrPrtry></Tp><Amt Ccy="${stmt.currency}">${amt(minor)}</Amt><CdtDbtInd>${
      minor >= 0 ? "CRDT" : "DBIT"
    }</CdtDbtInd><Dt><Dt>${date}</Dt></Dt></Bal>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">',
    "  <BkToCstmrStmt>",
    `    <GrpHdr><MsgId>STMT-${stmt.currency}-${month.replace("-", "")}</MsgId><CreDtTm>2026-12-01T06:00:00Z</CreDtTm></GrpHdr>`,
    "    <Stmt>",
    `      <Id>STMT-${stmt.currency}-${month}</Id>`,
    "      <ElctrncSeqNb>11</ElctrncSeqNb>",
    "      <CreDtTm>2026-12-01T06:00:00Z</CreDtTm>",
    `      <FrToDt><FrDtTm>${month}-01T00:00:00Z</FrDtTm><ToDtTm>${month}-30T23:59:59Z</ToDtTm></FrToDt>`,
    `      <Acct><Id><IBAN>${stmt.iban}</IBAN></Id><Ccy>${stmt.currency}</Ccy></Acct>`,
    bal("OPBD", stmt.opening, `${month}-01`),
    bal("CLBD", stmt.closing, `${month}-30`),
    `      <TxsSummry><TtlNtries><NbOfNtries>${entries.length}</NbOfNtries></TtlNtries></TxsSummry>`,
    ...entries.map(entryXml),
    "    </Stmt>",
    "  </BkToCstmrStmt>",
    "</Document>",
    "",
  ].join("\n");
}
