// Loads the typed month into an in-process Postgres (PGlite). The matching is
// plain SQL, so an analyst can read exactly what the code decided and why.

import { PGlite } from "@electric-sql/pglite";
import { toCsv, type Row } from "../lib/csv.js";
import type { TypedSources } from "./sources.js";

const SCHEMA = `
CREATE TABLE payees (
  payee_id text PRIMARY KEY, market text, line text, payee_type text, legal_name text, iban text,
  iban_changed_at text, vat_id text, vies_status text, email text, drivers int, wallet_opt_in boolean, change_note text
);
CREATE TABLE batch (
  payout_id text PRIMARY KEY, payee_id text, market text, line text, week text, week_start text, week_end text, currency text,
  gross_card bigint, gross_cash bigint, cancellation_fees bigint, entry_fees bigint, bonuses bigint, tips bigint, commission bigint,
  cash_owed bigint, refunds bigint, other_deductions bigint, transfer_in bigint, transfer_ref text, balance_bf bigint,
  early_cashout_count int, early_cashout_total bigint, early_cashout_fees bigint, wallet_paid bigint, payout_amount bigint,
  balance_cf bigint, status text, payout_date text
);
CREATE INDEX batch_payee ON batch (payee_id, week);
CREATE TABLE psp (
  psp_txn_id text PRIMARY KEY, payout_id text, payee_id text, market text, currency text, type text, amount bigint, status text,
  return_code text, status_detail text, executed_at text, settled_at text, returned_at text, funding_batch_id text
);
CREATE INDEX psp_payout ON psp (payout_id);
CREATE TABLE bank (
  entry_ref text PRIMARY KEY, currency text, booking_date text, value_date text, direction text, amount bigint, kind text,
  end_to_end_id text, counterparty_name text, counterparty_iban text, remittance text, return_code text, bank_tx_code text
);
CREATE TABLE wallet (transfer_id text PRIMARY KEY, payee_id text, date text, week text, amount bigint, currency text, reference text);
CREATE TABLE gl (
  je_id text, line_no int, posting_date text, market text, account text, account_name text, currency text, debit bigint, credit bigint,
  fx_rate double precision, debit_eur bigint, credit_eur bigint, reference text, description text, PRIMARY KEY (je_id, line_no)
);
CREATE TABLE fx (date text, currency text, rate_per_eur double precision, PRIMARY KEY (date, currency));
`;

async function copy(db: PGlite, table: string, rows: object[]): Promise<void> {
  if (rows.length === 0) return;
  const cols = Object.keys(rows[0] as object);
  const csv = toCsv(cols, rows as Row[]);
  await db.query(`COPY ${table} (${cols.join(",")}) FROM '/dev/blob' WITH (FORMAT csv, HEADER true, NULL '\\N')`, [], {
    blob: new Blob([csv]),
  });
}

export async function createDb(t: TypedSources): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SCHEMA);
  await copy(db, "payees", t.payees);
  await copy(db, "batch", t.batch);
  await copy(db, "psp", t.psp);
  await copy(db, "bank", t.bank);
  await copy(db, "wallet", t.wallet);
  await copy(db, "gl", t.gl);
  await copy(db, "fx", t.fx);
  return db;
}

export async function rows<T>(db: PGlite, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}
