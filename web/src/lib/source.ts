// Where the data comes from. Recorded: static JSON next to the page (the public
// demo). Live: the local API, detected with GET /api/health on startup.

import type { ExceptionRecord, ReviewEvent, ReviewEventDraft, RunBundle, Scorecard } from "./domain";

export type SourceKind = "recorded" | "live";

const STATIC = {
  run: "./demo/run.json",
  halted: "./demo/run-halted.json",
  drift: "./demo/run-schema-drift.json",
  scorecard: "./demo/scorecard.json",
};

const API = {
  run: "/api/run",
  halted: "/api/runs/halted",
  drift: "/api/runs/schema-drift",
  scorecard: "/api/scorecard",
};

const isLocalHost = () => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(window.location.hostname);

/** Live mode only makes sense on a local machine; the public page never probes for an API. */
export async function detectSource(): Promise<SourceKind> {
  if (!isLocalHost()) return "recorded";
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 1500);
  try {
    const res = await fetch("/api/health", { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (!res.ok || !isJson(res)) return "recorded";
    const body = (await res.json()) as { ok?: unknown };
    return body.ok === true ? "live" : "recorded";
  } catch {
    return "recorded";
  } finally {
    window.clearTimeout(timer);
  }
}

const isJson = (res: Response) => (res.headers.get("content-type") ?? "").includes("json");

/** Fetches JSON; null when the file is missing (a static server may answer with the page itself). */
async function getOptional<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok || !isJson(res)) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function getRequired<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

function isRunBundle(x: unknown): x is RunBundle {
  return Boolean(x && typeof x === "object" && "run_id" in x && "exceptions" in x && Array.isArray((x as RunBundle).exceptions));
}

export async function loadRuns(source: SourceKind): Promise<{ run: RunBundle; halted: RunBundle | null; drift: RunBundle | null }> {
  const urls = source === "live" ? API : STATIC;
  const [run, halted, drift] = await Promise.all([getRequired<unknown>(urls.run), getOptional<unknown>(urls.halted), getOptional<unknown>(urls.drift)]);
  if (!isRunBundle(run)) throw new Error(`${urls.run} is not a run file`);
  return { run, halted: isRunBundle(halted) ? halted : null, drift: isRunBundle(drift) ? drift : null };
}

export async function loadScorecard(source: SourceKind): Promise<Scorecard | null> {
  const s = await getOptional<Scorecard>(source === "live" ? API.scorecard : STATIC.scorecard);
  return s && typeof s === "object" && "thresholds" in s ? s : null;
}

export async function fetchEvents(): Promise<ReviewEvent[]> {
  const body = await getRequired<unknown>("/api/events");
  if (Array.isArray(body)) return body as ReviewEvent[];
  if (body && typeof body === "object" && Array.isArray((body as { events?: unknown }).events)) return (body as { events: ReviewEvent[] }).events;
  throw new Error("GET /api/events did not return a list of events");
}

async function post<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (res.ok && data) return { ok: true, data };
    return { ok: false, error: data?.error ?? `${url} answered ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export const postEvent = (d: ReviewEventDraft) => post<{ events: ReviewEvent[] }>("/api/events", d);

export interface CorrectionRequest {
  exception_id: string;
  category: string;
  action: string;
  rule: string;
  actor: string;
}

export interface CorrectionResponse {
  rule_id: string;
  rule_line: string;
  regression_path: string;
  regression: unknown;
  rerun: ExceptionRecord | null;
  /** Why the model could not be asked again, when it could not. */
  rerun_error?: string | null;
}

export const postCorrection = (c: CorrectionRequest) => post<CorrectionResponse>("/api/corrections", c);
