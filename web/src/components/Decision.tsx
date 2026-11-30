// The decision side of a case: propose, approve or reject under the selected
// reviewer, correct the AI, and the case history. Every action goes through
// checkEvent() from src/shared/events.ts. An action the selected reviewer may not
// take is shown disabled, with the rule and the people who can take it.

import { useEffect, useId, useState } from "react";
import { previewOf, suggestRule } from "../lib/corrections";
import { ACTORS, actorById, checkEvent, emptyItem, isLocked, TAXONOMY, type ExceptionRecord, type ReviewEvent, type ReviewEventDraft, type Role } from "../lib/domain";
import { eventTime, modelName, shortHash } from "../lib/format";
import { actionLabel, actionsForKind, categoryDescription, categoryLabel, ROLE_LABEL, rolesNeeded } from "../lib/labels";
import { useStore } from "../lib/store";
import { IconCheck, IconInfo, IconLock, IconStop } from "./icons";
import { Badge, Notice, Section, TierBadge, btn } from "./ui";

function PanelRoleSwitch() {
  const { actor, setActor } = useStore();
  return (
    <div role="group" aria-label="Acting as" className="grid grid-cols-3 gap-0.5 rounded-lg bg-surface-2 p-0.5 ring-1 ring-inset ring-line">
      {ACTORS.map((a) => {
        const on = a.id === actor.id;
        return (
          <button
            key={a.id}
            type="button"
            aria-pressed={on}
            onClick={() => setActor(a.id)}
            className={`rounded-md px-2 py-1 text-left leading-tight ${on ? "bg-surface text-ink shadow-card ring-1 ring-line" : "text-muted hover:text-ink"}`}
          >
            <span className="block text-[12.5px] font-semibold">{a.name}</span>
            <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-[11px]">{ROLE_LABEL[a.role]}</span>
          </button>
        );
      })}
    </div>
  );
}

function ApprovalSlots({ e }: { e: ExceptionRecord }) {
  const { review } = useStore();
  const it = review.items[e.id] ?? emptyItem();
  const used = new Set<number>();
  const slotFor = (role: Role) => {
    const i = it.approvals.findIndex((a, k) => a.role === role && !used.has(k));
    if (i >= 0) used.add(i);
    return i >= 0 ? it.approvals[i] : undefined;
  };
  const slots = e.approver_roles.slice(0, Math.max(e.approvals_required, 1)).map((role) => ({ role, approval: slotFor(role) }));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="eyebrow">Approvals</span>
        <span className="num text-[13px] font-semibold">
          {it.approvals.length} of {e.approvals_required}
        </span>
      </div>
      <ul className="mt-1.5 flex flex-col gap-1">
        {slots.map(({ role, approval }, i) => {
          const who = approval ? actorById(approval.by) : undefined;
          return (
            <li key={`${role}-${i}`} className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] ring-1 ring-inset ${approval ? "bg-green-bg text-green-fg ring-green-line" : "bg-surface-2 text-ink-2 ring-line"}`}>
              {approval ? <IconCheck size={14} strokeWidth={2.2} /> : <span className="size-3.5 rounded-full border-[1.5px] border-dashed border-line-strong" aria-hidden="true" />}
              <span className="font-medium">{ROLE_LABEL[role]}</span>
              <span className="ml-auto text-[12px]">{approval ? `${who?.name ?? approval.by}, ${eventTime(approval.ts)}` : "needed"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function DecisionPanel({ e }: { e: ExceptionRecord }) {
  const { run, review, actor, submit, source } = useStore();
  const it = review.items[e.id] ?? emptyItem();
  const locked = isLocked(e, review);
  const actions = actionsForKind(e.kind);
  const preferred = it.correction?.action ?? e.assessment.action;
  const [action, setAction] = useState(preferred);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const noteId = useId();
  const actionId = useId();

  // A correction changes what the analyst should propose.
  useEffect(() => setAction(preferred), [preferred]);
  // A blocked message belongs to the reviewer who caused it.
  useEffect(() => {
    setError(null);
    setDone(null);
  }, [actor.id]);

  const send = async (type: "proposed" | "approved" | "rejected") => {
    setBusy(true);
    setError(null);
    setDone(null);
    const payload: ReviewEventDraft["payload"] = type === "proposed" ? { action, note: note.trim() } : type === "approved" ? { action: it.proposal?.action ?? "" } : { note: note.trim() };
    const err = await submit({ actor: actor.id, type, exception_id: e.id, payload });
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    setNote("");
    setDone(type === "proposed" ? `Proposed by ${actor.name}.` : type === "approved" ? `Approved by ${actor.name}.` : `Rejected by ${actor.name}; the item goes back for a new proposal.`);
  };

  const proposer = it.proposal ? actorById(it.proposal.by) : undefined;
  const canPropose = it.status === "open" || it.status === "rejected";
  // Ask the review rules before showing the buttons, so a reviewer who may not decide sees why instead of a refusal.
  const approveBlock = it.status === "proposed" ? checkEvent(run, review, { actor: actor.id, type: "approved", exception_id: e.id, payload: { action: it.proposal?.action ?? "" } }) : null;
  const rejectBlock = it.status === "proposed" ? checkEvent(run, review, { actor: actor.id, type: "rejected", exception_id: e.id, payload: { note: "" } }) : null;
  const deciders = ACTORS.filter((a) => e.approver_roles.includes(a.role) && a.id !== it.proposal?.by && !it.approvals.some((x) => x.by === a.id));
  const switchTo = deciders.length ? ` Switch to ${deciders.map((a) => a.name).join(" or ")} to decide.` : " Nobody else in this demo can decide it.";

  return (
    <Section title="Decision" info="case.decision" subtitle={`Acting as ${actor.name}, ${actor.title}. Switch reviewers here or at the top.`} right={<TierBadge tier={e.tier} done={it.status === "approved"} />}>
      <div className="flex flex-col gap-4">
        <PanelRoleSwitch />

        {locked ? (
          <Notice tone="grey" icon={<IconLock size={15} />} title="Locked">
            Delivery opens after Rides is signed off.{" "}
            <a href="#/overview" className="underline">
              Sign-off is on the overview
            </a>
            .
          </Notice>
        ) : null}

        <div className="flex flex-col gap-1 text-[13px]">
          <span className="eyebrow">Status</span>
          {it.status === "approved" ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-green-fg">
              <IconCheck size={15} strokeWidth={2.2} /> Approved: {actionLabel(it.proposal?.action ?? e.assessment.action)}
            </span>
          ) : it.status === "proposed" && it.proposal ? (
            <span>
              <strong className="font-semibold">Proposed by {proposer?.name ?? it.proposal.by}</strong>
              <span className="text-muted"> · {eventTime(it.proposal.ts)}</span>
              <span className="mt-0.5 block text-ink-2">{actionLabel(it.proposal.action)}</span>
              {it.proposal.note ? <span className="mt-0.5 block text-[12.5px] text-muted">Note: {it.proposal.note}</span> : null}
            </span>
          ) : it.status === "rejected" && it.rejection ? (
            <span>
              <strong className="font-semibold text-red-fg">Rejected by {actorById(it.rejection.by)?.name ?? it.rejection.by}</strong>
              <span className="text-muted"> · {eventTime(it.rejection.ts)}</span>
              {it.rejection.note ? <span className="mt-0.5 block text-[12.5px] text-ink-2">Note: {it.rejection.note}</span> : null}
              <span className="mt-0.5 block text-[12.5px] text-muted">Waiting for a new proposal.</span>
            </span>
          ) : (
            <span className="text-ink-2">{it.correction ? "Corrected; waiting for a proposal." : "Waiting for a proposal."}</span>
          )}
        </div>

        <ApprovalSlots e={e} />
        <p className="-mt-2 text-[12px] text-muted">
          {e.approvals_required > 1 ? "Two approvers with different roles, and neither of them the proposer." : `Needs ${rolesNeeded(e.approver_roles)}. The proposer never approves.`}
        </p>

        {canPropose ? (
          <div className="flex flex-col gap-2 border-t border-line pt-3">
            <label htmlFor={actionId} className="text-[12.5px] font-semibold">
              Propose an action
            </label>
            <select id={actionId} className="field text-[13px]" value={action} onChange={(ev) => setAction(ev.target.value)}>
              {actions.map((a) => (
                <option key={a} value={a}>
                  {actionLabel(a)}
                  {a === e.assessment.action ? " (drafted)" : ""}
                  {a === it.correction?.action && a !== e.assessment.action ? " (corrected)" : ""}
                </option>
              ))}
            </select>
            <label htmlFor={noteId} className="mt-1 text-[12.5px] font-medium text-ink-2">
              Note <span className="font-normal text-muted">(optional)</span>
            </label>
            <textarea id={noteId} rows={2} className="field resize-y text-[13px]" value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="What you checked, for the approver" />
            <div>
              <button type="button" className={btn.primary} disabled={busy} onClick={() => send("proposed")}>
                Propose
              </button>
            </div>
          </div>
        ) : null}

        {it.status === "proposed" ? (
          <div className="flex flex-col gap-2 border-t border-line pt-3">
            {approveBlock && rejectBlock && !locked ? (
              <Notice tone="grey" icon={<IconLock size={15} />} title={`${actor.name} cannot decide on this proposal`}>
                {approveBlock}
                {switchTo}
              </Notice>
            ) : null}
            {rejectBlock ? null : (
              <>
                <label htmlFor={noteId} className="text-[12.5px] font-medium text-ink-2">
                  Note <span className="font-normal text-muted">(kept with a rejection)</span>
                </label>
                <textarea id={noteId} rows={2} className="field resize-y text-[13px]" value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Why, if you reject" />
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn.approve} disabled={busy || Boolean(approveBlock)} title={approveBlock ?? undefined} onClick={() => send("approved")}>
                <IconCheck size={14} strokeWidth={2.2} /> Approve
              </button>
              <button type="button" className={btn.danger} disabled={busy || Boolean(rejectBlock)} title={rejectBlock ?? undefined} onClick={() => send("rejected")}>
                Reject
              </button>
            </div>
            {approveBlock && !rejectBlock ? <p className="text-[12px] text-muted">{approveBlock}</p> : null}
          </div>
        ) : null}

        {error ? (
          <div role="alert">
            <Notice tone="red" icon={<IconStop size={16} />} title={`Blocked for ${actor.name}`}>
              {error}
            </Notice>
          </div>
        ) : null}
        {done ? (
          <div role="status">
            <Notice tone="green" icon={<IconCheck size={15} />}>
              {done} The event is in the audit log.
            </Notice>
          </div>
        ) : null}
        <p className="text-[11.5px] text-muted">
          {source === "live" ? "Checked here first, then again by the server before it stores the event." : "Decisions are kept in this browser, checked by the same rules the server enforces in live mode."}
        </p>
      </div>
    </Section>
  );
}

function Json({ value }: { value: unknown }) {
  return <pre className="max-h-80 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[11.5px] leading-relaxed ring-1 ring-inset ring-line">{JSON.stringify(value, null, 2)}</pre>;
}

function CorrectionResult({ e, ev }: { e: ExceptionRecord; ev: ReviewEvent }) {
  const { run, source, liveCorrections } = useStore();
  const live = source === "live" ? liveCorrections[e.id] : undefined;
  const preview = previewOf(run, ev);
  const who = actorById(ev.actor)?.name ?? ev.actor;
  const result = live ?? preview;
  if (!result) return null;
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="green" icon={<IconCheck size={15} />} title={`Correction recorded by ${who} (event #${ev.seq})`}>
        {categoryLabel(String(ev.payload.category))} · {actionLabel(String(ev.payload.action))}. The case is open again for a proposal with the corrected action.
      </Notice>
      <div>
        <div className="eyebrow mb-1">{live ? "Rulebook line written" : "Rulebook line that would be written"}</div>
        <div className="whitespace-pre-wrap rounded-lg bg-surface-2 p-3 font-mono text-[12px] leading-relaxed ring-1 ring-inset ring-line [overflow-wrap:anywhere]">{result.rule_line}</div>
        <div className="mt-1 font-mono text-[11.5px] text-muted">rulebook/close-rulebook.md · {result.rule_id}</div>
      </div>
      <div>
        <div className="eyebrow mb-1">{live ? "Regression case written" : "Regression case that would be written"}</div>
        <div className="mb-1 font-mono text-[11.5px] text-muted [overflow-wrap:anywhere]">{result.regression_path}</div>
        <Json value={result.regression} />
      </div>
      {live ? (
        live.rerun_error ? (
          <Notice tone="amber" icon={<IconInfo size={15} />} title="The model could not be asked again">
            {live.rerun_error}
          </Notice>
        ) : live.rerun ? (
          <div>
            <div className="eyebrow mb-1">Model re-run with the new rule</div>
            <div className="rounded-lg p-3 text-[13px] ring-1 ring-inset ring-line">
              <div className="font-medium">
                {categoryLabel(live.rerun.assessment.category)} · {actionLabel(live.rerun.assessment.action)}
              </div>
              <div className="mt-0.5 text-ink-2">{live.rerun.assessment.explanation}</div>
              <div className="mt-1 text-[12px] text-muted">
                {modelName(live.rerun.assessment.model)} · confidence {live.rerun.assessment.confidence?.toFixed(2) ?? "n/a"} · {live.rerun.assessment.stages.at(-1)?.checks.filter((c) => c.ok).length ?? 0} of {live.rerun.assessment.stages.at(-1)?.checks.length ?? 0} checks passed ·{" "}
                {live.rerun.assessment.category === ev.payload.category ? "matches the correction" : "does not match the correction yet"}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-[12.5px] text-muted">The server did not re-run the model on this case.</p>
        )
      ) : (
        <p className="text-[12.5px] text-muted">In live mode the model is re-run on this case with the new rule, and the regression case joins the eval: the scorecard fails if the same mistake comes back.</p>
      )}
    </div>
  );
}

export function CorrectionPanel({ e }: { e: ExceptionRecord }) {
  const { correct, events, review, actor, run } = useStore();
  const tax = TAXONOMY[e.kind];
  const it = review.items[e.id] ?? emptyItem();
  // Ask the review rules up front whether a correction is possible now (the Delivery lock).
  const blocked = checkEvent(run, review, { actor: actor.id, type: "corrected", exception_id: e.id, payload: { category: "?", action: "?" } });
  const last = [...events].reverse().find((x) => x.type === "corrected" && x.exception_id === e.id);
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("");
  const [action, setAction] = useState("");
  const [rule, setRule] = useState("");
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = useId();
  const ruleId = useId();
  const allowed = category ? (tax.actions[category] ?? []) : [];

  const pickCategory = (c: string) => {
    setCategory(c);
    const acts = tax.actions[c] ?? [];
    setAction(acts.length === 1 ? (acts[0] ?? "") : acts.includes(action) ? action : "");
    if (!edited) setRule(suggestRule(e, c));
    setError(null);
  };

  const start = () => {
    setOpen(true);
    setCategory("");
    setAction("");
    setRule("");
    setEdited(false);
    setError(null);
  };

  const submit = async () => {
    if (!category || !action) {
      setError("Choose the correct category and action.");
      return;
    }
    if (!rule.trim()) {
      setError("Write the rule the model should follow next time.");
      return;
    }
    setBusy(true);
    const res = await correct({ exceptionId: e.id, category, action, rule: rule.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setOpen(false);
  };

  return (
    <Section title="Correct the AI" info="case.correct" subtitle="When the drafted answer is wrong: record the right outcome and the rule behind it. It becomes a rulebook line and a regression case.">
      <div className="flex flex-col gap-4">
        {last && !open ? <CorrectionResult e={e} ev={last} /> : null}
        {!open ? (
          <div className="flex flex-col gap-2">
            {blocked ? (
              <Notice tone="grey" icon={<IconLock size={15} />}>
                {blocked}
              </Notice>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={last ? btn.secondary : btn.primary} onClick={start} disabled={Boolean(blocked)}>
                {last ? "Correct again" : "Correct the AI's answer"}
              </button>
              {it.status === "approved" ? <span className="text-[12px] text-muted">Approved items can still be corrected for next time.</span> : null}
            </div>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(ev) => {
              ev.preventDefault();
              void submit();
            }}
          >
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-[12.5px] font-semibold">1. The right category</legend>
              {Object.keys(tax.categories).map((c) => {
                const drafted = c === e.assessment.category;
                const on = c === category;
                return (
                  <label key={c} className={`flex cursor-pointer gap-2.5 rounded-lg px-3 py-2 ring-1 ring-inset ${on ? "bg-accent-soft ring-accent" : "ring-line hover:bg-surface-2"}`}>
                    <input type="radio" name={name} value={c} checked={on} onChange={() => pickCategory(c)} className="mt-1 accent-[var(--accent)]" />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
                        {categoryLabel(c)}
                        <span className="font-mono text-[11.5px] font-normal text-muted">{c}</span>
                        {drafted ? <Badge tone="amber">AI's answer</Badge> : null}
                      </span>
                      <span className="block text-[12.5px] text-ink-2">{categoryDescription(e.kind, c)}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>

            <fieldset className="flex flex-col gap-1.5" disabled={!category}>
              <legend className={`mb-1.5 text-[12.5px] font-semibold ${category ? "" : "text-muted"}`}>2. The right action</legend>
              {!category ? (
                <p className="text-[12.5px] text-muted">Choose a category first.</p>
              ) : allowed.length === 1 ? (
                <div className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[13px] ring-1 ring-inset ring-line">
                  <IconCheck size={14} className="text-green-fg" />
                  <span className="font-medium">{actionLabel(allowed[0] ?? "")}</span>
                  <span className="ml-auto text-[11.5px] text-muted">the only action allowed</span>
                </div>
              ) : (
                allowed.map((a) => (
                  <label key={a} className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] ring-1 ring-inset ${a === action ? "bg-accent-soft ring-accent" : "ring-line hover:bg-surface-2"}`}>
                    <input type="radio" name={`${name}-action`} value={a} checked={a === action} onChange={() => setAction(a)} className="accent-[var(--accent)]" />
                    {actionLabel(a)}
                  </label>
                ))
              )}
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={ruleId} className={`text-[12.5px] font-semibold ${category ? "" : "text-muted"}`}>
                3. The rule for next time
              </label>
              <textarea
                id={ruleId}
                rows={4}
                className="field resize-y text-[13px] leading-relaxed"
                value={rule}
                disabled={!category}
                placeholder={category ? "" : "Prefilled once you choose a category"}
                onChange={(ev) => {
                  setRule(ev.target.value);
                  setEdited(true);
                }}
              />
              <p className="text-[11.5px] text-muted">Prefilled from the case; edit it freely. The model reads the rulebook on every run.</p>
            </div>

            {error ? (
              <div role="alert">
                <Notice tone="red" icon={<IconStop size={16} />} title="Not recorded">
                  {error}
                </Notice>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <button type="submit" className={btn.primary} disabled={busy || !category || !action || !rule.trim()}>
                Record the correction
              </button>
              <button type="button" className={btn.secondary} onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
            <p className="flex items-start gap-1.5 text-[11.5px] text-muted">
              <IconInfo size={13} className="mt-px shrink-0" />
              Recorded as {actor.name}. A correction resets the item: the proposal and approvals start again.
            </p>
          </form>
        )}
      </div>
    </Section>
  );
}

const TYPE_LABEL: Record<string, string> = {
  proposed: "Proposed",
  approved: "Approved",
  rejected: "Rejected",
  corrected: "Corrected the AI",
  line_signed_off: "Signed off",
};

export function eventSummary(ev: ReviewEvent): string {
  const p = ev.payload;
  switch (ev.type) {
    case "proposed":
      return `${actionLabel(String(p.action ?? ""))}${p.note ? `. Note: ${String(p.note)}` : ""}`;
    case "approved":
      return p.action ? actionLabel(String(p.action)) : "";
    case "rejected":
      return p.note ? `Note: ${String(p.note)}` : "";
    case "corrected":
      return `${String(p.category ?? "")} / ${String(p.action ?? "")}. Rule: ${String(p.rule ?? "")}`;
    case "line_signed_off":
      return `${ev.line === "rides" ? "Rides" : "Delivery"}, ${String(p.open_items ?? 0)} items open${p.reason ? `. Reason: ${String(p.reason)}` : ""}`;
    default:
      return "";
  }
}

export const eventTypeLabel = (t: string) => TYPE_LABEL[t] ?? t;

export function HistoryPanel({ e }: { e: ExceptionRecord }) {
  const { events } = useStore();
  const mine = events.filter((x) => x.exception_id === e.id);
  return (
    <Section title="History" info="case.history" subtitle="Every decision on this case, from the hash-chained review log.">
      {mine.length === 0 ? (
        <p className="text-[13px] text-muted">No decisions yet.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {mine.map((ev) => {
            const who = actorById(ev.actor);
            return (
              <li key={ev.seq} className="flex gap-3 text-[13px]">
                <span className="num mt-0.5 w-8 shrink-0 font-mono text-[11.5px] text-muted">#{ev.seq}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-semibold">{eventTypeLabel(ev.type)}</span>
                    <span className="text-ink-2">by {who ? `${who.name} (${ROLE_LABEL[who.role]})` : ev.actor}</span>
                    <span className="text-[12px] text-muted">{eventTime(ev.ts)}</span>
                  </div>
                  {eventSummary(ev) ? <div className="mt-0.5 text-[12.5px] text-ink-2 [overflow-wrap:anywhere]">{eventSummary(ev)}</div> : null}
                  <div className="mt-0.5 font-mono text-[11px] text-muted" title={ev.hash}>
                    {shortHash(ev.prev_hash, 8)} → {shortHash(ev.hash, 8)}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}
