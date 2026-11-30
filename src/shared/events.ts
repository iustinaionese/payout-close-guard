// The review log. Every decision is an event; the state of the close is derived
// from the events; each event carries the hash of the one before it, so any edit
// to history shows up when the chain is verified. Runs in the browser and in Node.

import type { ExceptionRecord, Line, Role, RunBundle } from "./run-types.js";

export interface Actor {
  id: string;
  name: string;
  role: Role;
  title: string;
}

/** Fictional reviewers for the demo. */
export const ACTORS: Actor[] = [
  { id: "ana", name: "Ana", role: "analyst", title: "Finance analyst" },
  { id: "mihai", name: "Mihai", role: "lead", title: "Finance lead" },
  { id: "elena", name: "Elena", role: "controller", title: "Financial controller" },
];

export type EventType = "proposed" | "approved" | "rejected" | "corrected" | "line_signed_off";

export interface ReviewEventDraft {
  actor: string;
  type: EventType;
  exception_id?: string;
  line?: Line;
  payload: Record<string, string | number | boolean | null>;
}

export interface ReviewEvent extends ReviewEventDraft {
  seq: number;
  ts: string;
  prev_hash: string;
  hash: string;
}

export interface ItemState {
  status: "open" | "proposed" | "approved" | "rejected";
  proposal: { by: string; action: string; note: string; ts: string } | null;
  approvals: { by: string; role: Role; ts: string }[];
  rejection: { by: string; note: string; ts: string } | null;
  correction: { by: string; category: string; action: string; rule: string; ts: string } | null;
}

export interface ReviewState {
  items: Record<string, ItemState>;
  /** open_items is counted from the review state at the moment of the sign-off; reason is set when items were still open. */
  lines: Record<Line, { signed_off: boolean; by: string | null; ts: string | null; open_items: number; reason: string | null }>;
}

/** Signing off a line with exceptions still open needs a written reason at least this long. */
export const SIGN_OFF_REASON_MIN = 10;

export const actorById = (id: string) => ACTORS.find((a) => a.id === id);

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const genesis = (bundle: RunBundle) => sha256Hex(`genesis:${bundle.run_id}`);

async function hashOf(e: Omit<ReviewEvent, "hash">): Promise<string> {
  return sha256Hex(stableStringify(e));
}

/** Exceptions not tied to one business line (ledger and bank items, unidentified receipts) are always open. */
export function lineOf(e: ExceptionRecord): Line | null {
  return e.line === "" ? null : e.line;
}

export function emptyItem(): ItemState {
  return { status: "open", proposal: null, approvals: [], rejection: null, correction: null };
}

/** The exceptions of a business line that are not approved yet. */
export function openOnLine(bundle: RunBundle, state: Pick<ReviewState, "items">, line: Line): ExceptionRecord[] {
  return bundle.exceptions.filter((e) => lineOf(e) === line && (state.items[e.id]?.status ?? "open") !== "approved");
}

export function reduce(bundle: RunBundle, events: ReviewEvent[]): ReviewState {
  const items: Record<string, ItemState> = {};
  for (const e of bundle.exceptions) items[e.id] = emptyItem();
  const lines: ReviewState["lines"] = {
    rides: { signed_off: false, by: null, ts: null, open_items: 0, reason: null },
    delivery: { signed_off: false, by: null, ts: null, open_items: 0, reason: null },
  };
  for (const ev of events) {
    const it = ev.exception_id ? items[ev.exception_id] : undefined;
    const actor = actorById(ev.actor);
    if (ev.type === "proposed" && it) {
      it.status = "proposed";
      it.proposal = { by: ev.actor, action: String(ev.payload.action ?? ""), note: String(ev.payload.note ?? ""), ts: ev.ts };
      it.approvals = [];
      it.rejection = null;
    } else if (ev.type === "approved" && it && actor) {
      it.approvals.push({ by: ev.actor, role: actor.role, ts: ev.ts });
      const ex = bundle.exceptions.find((x) => x.id === ev.exception_id);
      if (ex && it.approvals.length >= ex.approvals_required) it.status = "approved";
    } else if (ev.type === "rejected" && it) {
      it.status = "rejected";
      it.rejection = { by: ev.actor, note: String(ev.payload.note ?? ""), ts: ev.ts };
      it.approvals = [];
    } else if (ev.type === "corrected" && it) {
      it.correction = { by: ev.actor, category: String(ev.payload.category), action: String(ev.payload.action), rule: String(ev.payload.rule ?? ""), ts: ev.ts };
      it.status = "open";
      it.proposal = null;
      it.approvals = [];
    } else if (ev.type === "line_signed_off" && ev.line) {
      const reason = String(ev.payload.reason ?? "").trim();
      lines[ev.line] = { signed_off: true, by: ev.actor, ts: ev.ts, open_items: openOnLine(bundle, { items }, ev.line).length, reason: reason || null };
    }
  }
  return { items, lines };
}

export function isLocked(e: ExceptionRecord, state: ReviewState): boolean {
  return lineOf(e) === "delivery" && !state.lines.rides.signed_off;
}

/** The rules of the review, enforced the same way in the browser and on the server. Returns an error or null. */
export function checkEvent(bundle: RunBundle, state: ReviewState, d: ReviewEventDraft): string | null {
  const actor = actorById(d.actor);
  if (!actor) return "Unknown reviewer.";
  if (d.type === "line_signed_off") {
    if (!d.line) return "Which business line?";
    if (actor.role === "analyst") return "Only a Finance lead or the controller signs off a business line.";
    if (state.lines[d.line].signed_off) return "This business line is already signed off.";
    if (d.line === "delivery" && !state.lines.rides.signed_off) return "Rides is reviewed and signed off first; Delivery opens after that.";
    // Open items are allowed, as in a real close, but never silently: the count must be current and a reason written.
    const open = openOnLine(bundle, state, d.line).length;
    const name = d.line === "rides" ? "Rides" : "Delivery";
    if (d.payload.open_items !== undefined && Number(d.payload.open_items) !== open) return `The count of open items is out of date: ${open} ${name} exception${open === 1 ? " is" : "s are"} open now.`;
    if (open > 0 && String(d.payload.reason ?? "").trim().length < SIGN_OFF_REASON_MIN) return `${open} ${name} exception${open === 1 ? " is" : "s are"} not approved yet. Signing off with open items needs a written reason of at least ${SIGN_OFF_REASON_MIN} characters.`;
    return null;
  }
  const ex = bundle.exceptions.find((x) => x.id === d.exception_id);
  if (!ex) return "Unknown exception.";
  const it = state.items[ex.id] ?? emptyItem();
  if (isLocked(ex, state)) return "Delivery opens after Rides is signed off.";
  switch (d.type) {
    case "proposed":
      if (it.status === "proposed" || it.status === "approved") return "This item already has a proposal.";
      return null;
    case "approved":
    case "rejected": {
      if (it.status !== "proposed" || !it.proposal) return "There is no proposal to decide on.";
      if (it.proposal.by === actor.id) return "The person who proposed an action cannot approve or reject it.";
      if (!ex.approver_roles.includes(actor.role)) return `This item needs ${ex.approver_roles.map((r) => (r === "lead" ? "a Finance lead" : r === "controller" ? "the controller" : "an analyst")).join(" and ")}.`;
      if (it.approvals.some((a) => a.by === actor.id)) return "You have already approved this item.";
      if (d.type === "approved" && it.approvals.some((a) => a.role === actor.role) && ex.approvals_required > 1) return "The second approval must come from the other role.";
      return null;
    }
    case "corrected":
      // A correction writes a rule the model follows from then on: a policy change, so not an analyst's alone.
      if (actor.role === "analyst") return "Only a Finance lead or the controller turns a correction into a rule.";
      if (!d.payload.category || !d.payload.action) return "Choose the correct category and action.";
      return null;
  }
  return "Unknown event.";
}

export async function appendEvent(bundle: RunBundle, events: ReviewEvent[], d: ReviewEventDraft, now = new Date()): Promise<{ events: ReviewEvent[]; error: string | null }> {
  const err = checkEvent(bundle, reduce(bundle, events), d);
  if (err) return { events, error: err };
  const prev = events.at(-1);
  const body: Omit<ReviewEvent, "hash"> = { ...d, seq: (prev?.seq ?? 0) + 1, ts: now.toISOString(), prev_hash: prev?.hash ?? (await genesis(bundle)) };
  return { events: [...events, { ...body, hash: await hashOf(body) }], error: null };
}

export async function verifyChain(bundle: RunBundle, events: ReviewEvent[]): Promise<{ ok: boolean; brokenAt: number | null; head: string }> {
  let prev = await genesis(bundle);
  for (const e of events) {
    const { hash, ...body } = e;
    if (e.prev_hash !== prev || (await hashOf(body)) !== hash) return { ok: false, brokenAt: e.seq, head: prev };
    prev = hash;
  }
  return { ok: true, brokenAt: null, head: prev };
}

/** Everything an auditor needs to re-trace the close: inputs, versions, decisions, the event chain. */
export async function auditPack(bundle: RunBundle, events: ReviewEvent[]) {
  const state = reduce(bundle, events);
  const chain = await verifyChain(bundle, events);
  return {
    generated_at: new Date().toISOString(),
    run_id: bundle.run_id,
    month: bundle.month,
    status: bundle.status,
    inputs: bundle.inputs.map((f) => ({ name: f.name, sha256: f.sha256, rows: f.rows })),
    versions: bundle.config,
    guard: bundle.guard,
    tieouts: bundle.tieouts,
    decisions: bundle.exceptions.map((e) => ({
      id: e.id,
      kind: e.kind,
      key: e.key,
      amount: e.amount,
      currency: e.currency,
      tier: e.tier,
      drafted_by: e.assessment.source === "ai" ? e.assessment.model : e.assessment.source,
      category: state.items[e.id]?.correction?.category ?? e.assessment.category,
      action: state.items[e.id]?.proposal?.action ?? e.assessment.action,
      status: state.items[e.id]?.status ?? "open",
      approvals: state.items[e.id]?.approvals ?? [],
    })),
    lines: state.lines,
    events,
    chain,
  };
}
