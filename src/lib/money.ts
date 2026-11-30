import type { Currency } from "../config.js";

/** Amounts are integers in minor units (bani, grosze, cents) everywhere except the UI. */
export type Minor = number;

export function toMajor(minor: Minor): number {
  return Math.round(minor) / 100;
}

/** "1,234.56" with a currency code, the format used in explanations and the UI. */
export function fmt(minor: Minor, currency?: Currency | string): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(Math.round(minor));
  const units = Math.floor(abs / 100).toLocaleString("en-US");
  const cents = String(abs % 100).padStart(2, "0");
  return `${sign}${units}.${cents}${currency ? ` ${currency}` : ""}`;
}

/** Converts local minor units to EUR cents at a rate quoted as local units per 1 EUR. */
export function toEurCents(minor: Minor, ratePerEur: number): Minor {
  return Math.round(minor / ratePerEur);
}

export function sum(values: Minor[]): Minor {
  return values.reduce((s, v) => s + v, 0);
}
