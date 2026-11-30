// Formatting for people. Amounts in the run are integers in minor units (cents).

const two = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** "1,245.60 RON" from 124560. With sign: "+1,245.60 RON" for positive amounts. */
export function money(minor: number, currency: string, opts: { sign?: boolean } = {}): string {
  const v = minor / 100;
  const sign = v < 0 ? "-" : opts.sign && v > 0 ? "+" : "";
  return `${sign}${two.format(Math.abs(v))} ${currency}`;
}

/** "1,245.60" without a currency. */
export function amount(minor: number): string {
  const v = minor / 100;
  return `${v < 0 ? "-" : ""}${two.format(Math.abs(v))}`;
}

export const int = (n: number): string => whole.format(n);

export function percent(n: number, digits = 1): string {
  return `${n.toFixed(digits).replace(/\.0+$/, "")}%`;
}

export function usd(x: number, digits = 4): string {
  return `${x.toFixed(digits)} USD`;
}

export function latency(ms: number): string {
  return ms >= 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${whole.format(Math.round(ms))} ms`;
}

const dt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const tm = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function dateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dt.format(d);
}

export function eventTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : tm.format(d);
}

export const shortHash = (h: string, n = 12): string => h.slice(0, n);

/** "claude-opus-5-5" becomes "Opus 5.5". */
export function modelName(id: string | null | undefined): string {
  if (!id) return "";
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
  if (!m || !m[1]) return id;
  return `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}`;
}

export const lineName = (line: string): string => (line === "rides" ? "Rides" : line === "delivery" ? "Delivery" : "No business line");

export const MARKET_NAME: Record<string, string> = { RO: "Romania", PL: "Poland", EE: "Estonia" };
