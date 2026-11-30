import { useId, useMemo, useState } from "react";
import { Dialog } from "../components/Dialog";
import { IconAlert, IconCheck, IconLock, IconShield, IconStop } from "../components/icons";
import { Badge, Disclosure, Notice, Ok, PageTitle, Section, Stat, btn, MARK_BG } from "../components/ui";
import { closeLabel } from "../components/Header";
import { actorById, isLocked, openOnLine, SIGN_OFF_REASON_MIN, type CheckResult, type Line } from "../lib/domain";
import { dateTime, eventTime, int, lineName, money, MARKET_NAME, modelName, percent, usd } from "../lib/format";
import { drafterLabel, drafterOf, ROLE_LABEL, type Drafter } from "../lib/labels";
import { useStore } from "../lib/store";

const DRAFTERS: Drafter[] = ["rule", "small", "large", "person"];

function ExceptionSplit() {
  const { run } = useStore();
  const counts = useMemo(() => {
    const c: Record<Drafter, number> = { rule: 0, small: 0, large: 0, person: 0 };
    for (const e of run.exceptions) c[drafterOf(e, run)]++;
    return c;
  }, [run]);
  const total = run.exceptions.length || 1;
  // Payout ids start with "PO-", the same test detect.ts uses to count unmatched payouts.
  const onPayouts = run.exceptions.filter((e) => e.key.startsWith("PO-")).length;
  const other = run.exceptions.length - onPayouts;
  const parts = DRAFTERS.filter((d) => counts[d] > 0);
  return (
    <Stat label="Exceptions" info="overview.exceptions" value={int(run.exceptions.length)} sub={`${int(onPayouts)} on payouts, ${int(other)} on money received or ledger entries`}>
      <div className="mt-1 text-[12px] text-muted">Explanation drafted by:</div>
      <div className="mt-1.5 flex h-2 w-full gap-0.5" role="img" aria-label={parts.map((d) => `${drafterLabel(d, run)} ${counts[d]}`).join(", ")}>
        {parts.map((d) => (
          <span key={d} title={`${drafterLabel(d, run)}: ${counts[d]}`} className={`h-full rounded-full ${MARK_BG[d]}`} style={{ width: `${(counts[d] / total) * 100}%` }} />
        ))}
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12.5px]">
        {DRAFTERS.map((d) => (
          <li key={d} className="flex items-center gap-1.5">
            <span className={`size-2 shrink-0 rounded-full ${MARK_BG[d]}`} aria-hidden="true" />
            <span className="text-ink-2">{d === "rule" ? "Rules" : drafterLabel(d, run)}</span>
            <span className="num ml-auto font-semibold">{counts[d]}</span>
          </li>
        ))}
      </ul>
    </Stat>
  );
}

function Kpis() {
  const { run, review } = useStore();
  const t = run.totals;
  const unexplained = run.tieouts.filter((x) => x.unexplained !== 0);
  const currencies = [...new Set(run.tieouts.map((x) => x.currency))];
  const accounts = [...new Set(run.tieouts.map((x) => x.account))];
  const waiting = run.exceptions.filter((e) => e.flags.includes("partner_unpaid") || e.assessment.category === "partial_credit_limit");
  const owedEur = waiting.reduce((s, e) => s + e.amount_eur, 0);
  const resolved = waiting.filter((e) => review.items[e.id]?.status === "approved").length;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Stat label="Payouts matched by rules" info="overview.matched" value={`${percent(t.matched_pct, 2)}`} sub={`${int(t.matched_lines)} of ${int(t.paid_lines)} paid payouts`}>
        <p className="mt-auto pt-2 text-[12px] text-muted">Deterministic SQL, no AI. The other {int(t.paid_lines - t.matched_lines)} are the exceptions on payouts.</p>
      </Stat>
      <ExceptionSplit />
      <Stat
        label="Unexplained difference at close"
        info="overview.unexplained"
        value={
          <span className={`inline-flex items-center gap-2 ${unexplained.length ? "text-red-fg" : "text-green-fg"}`}>
            {unexplained.length ? <IconAlert size={20} /> : <IconCheck size={20} strokeWidth={2.4} />}
            {unexplained.length ? money(unexplained[0]?.unexplained ?? 0, unexplained[0]?.currency ?? "") : "0.00"}
          </span>
        }
        sub={unexplained.length ? `${unexplained.length} account(s) not explained` : `in ${currencies.join(", ")}, accounts ${accounts.join(" and ")}`}
      >
        <a href="#/tieout" className="mt-auto pt-2 text-[12.5px] font-medium text-accent hover:underline">
          See the tie-out
        </a>
      </Stat>
      <Stat label="Partners waiting for money" info="overview.waiting" value={int(t.partners_paid_late)} sub={`Owed ${money(owedEur, "EUR")} in EUR equivalent`}>
        <p className="mt-auto pt-2 text-[12px] text-muted">
          Returned, not executed or partly credited payouts. {resolved} resolved in review.
        </p>
      </Stat>
      <Stat label="Model cost of the run" info="overview.cost" value={usd(run.cost.total_usd)} sub={`${run.ai_calls.length} calls on ${t.ai_cases} cases, ${t.escalated_to_large} sent on to ${modelName(run.config.models.large)}`}>
        <p className="num mt-auto pt-2 text-[12px] text-muted">
          {int(run.cost.input_tokens)} in · {int(run.cost.output_tokens)} out · {int(run.cost.cache_read_tokens)} cached tokens
        </p>
      </Stat>
    </div>
  );
}

/** Asks before a line is signed off with exceptions still open, and keeps the reason with the sign-off. */
function SignOffDialog({ line, open, openItems, openEur, busy, error, onCancel, onConfirm }: { line: Line; open: boolean; openItems: number; openEur: number; busy: boolean; error: string | null; onCancel: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const ok = reason.trim().length >= SIGN_OFF_REASON_MIN;
  const name = lineName(line);
  const close = () => {
    setReason("");
    onCancel();
  };
  return (
    <Dialog
      open={open}
      title={`Sign off ${name} with open items?`}
      onClose={close}
      footer={
        <>
          <button type="button" className={btn.secondary} onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={btn.danger} onClick={() => onConfirm(reason.trim())} disabled={busy || !ok}>
            Sign off anyway
          </button>
        </>
      }
    >
      <Notice tone="amber" icon={<IconAlert size={15} />} title={`${openItems} ${name} exception${openItems === 1 ? " is" : "s are"} not approved yet`}>
        Together they amount to {money(openEur, "EUR")} at the reference rate. Normally they are resolved before the line is signed off.
      </Notice>
      <p className="text-[13px] text-ink-2">
        If you sign off now, {line === "rides" ? "Delivery opens for review and " : ""}the open items stay in the record. The sign-off is marked as made with open items, and your reason is kept in the audit trail.
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={reasonId} className="text-[12.5px] font-medium text-ink-2">
          Why sign off now?
        </label>
        <textarea id={reasonId} rows={3} className="field resize-y text-[13px]" value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="For example: timing differences, carried to next month's close with an owner for each" />
        <span className="text-[12px] text-muted">At least {SIGN_OFF_REASON_MIN} characters. Required, because the line closes with open items.</span>
      </div>
      {error ? (
        <Notice tone="red" icon={<IconStop size={15} />} title="Blocked">
          {error}
        </Notice>
      ) : null}
    </Dialog>
  );
}

function LineCard({ line }: { line: Line }) {
  const { run, review, actor, submit } = useStore();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const items = run.exceptions.filter((e) => e.line === line);
  const approved = items.filter((e) => review.items[e.id]?.status === "approved").length;
  const proposed = items.filter((e) => review.items[e.id]?.status === "proposed").length;
  const open = items.length - approved;
  const openEur = openOnLine(run, review, line).reduce((s, e) => s + e.amount_eur, 0);
  const ls = review.lines[line];
  const info = run.lines.find((l) => l.line === line);
  const locked = line === "delivery" && !review.lines.rides.signed_off;
  const canSign = actor.role !== "analyst";
  const signer = ls.by ? actorById(ls.by) : undefined;

  // With every item approved the sign-off goes straight through; with open items it asks first.
  const signOff = async (reason?: string) => {
    setBusy(true);
    const err = await submit({ actor: actor.id, type: "line_signed_off", line, payload: reason ? { open_items: open, reason } : { open_items: open } });
    setBusy(false);
    setError(err);
    if (!err) setAsking(false);
  };
  const start = () => {
    setError(null);
    if (open > 0) setAsking(true);
    else void signOff();
  };

  const pct = (n: number) => `${items.length ? (n / items.length) * 100 : 0}%`;
  return (
    <article className={`flex min-w-0 flex-col rounded-lg border p-4 ${locked ? "border-dashed border-line-strong bg-surface-2" : "border-line bg-surface"}`} aria-label={`${lineName(line)} business line`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-[15px] font-semibold">
            {locked ? <IconLock size={15} className="text-muted" /> : null}
            {lineName(line)}
          </h3>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {info?.state === "processed" ? "Matched and explained" : "Waiting for matching"} · {items.length} exceptions · {info?.ai_cases ?? 0} judged by AI
          </p>
        </div>
        {ls.signed_off ? (
          ls.open_items > 0 ? (
            <Badge tone="amber" size="md">
              <IconAlert size={13} /> Signed off, {ls.open_items} open
            </Badge>
          ) : (
            <Badge tone="green" size="md">
              <IconCheck size={13} /> Signed off
            </Badge>
          )
        ) : locked ? (
          <Badge tone="grey" size="md">
            <IconLock size={13} /> Locked
          </Badge>
        ) : (
          <Badge tone="amber" size="md">
            In review
          </Badge>
        )}
      </div>

      <div className={`mt-4 ${locked ? "opacity-60" : ""}`}>
        <div className="flex h-2 w-full gap-0.5 rounded-full bg-mark-track" role="img" aria-label={`${approved} approved, ${proposed} proposed, ${open - proposed} to propose`}>
          {approved ? <span className="h-full rounded-full bg-green-fg" style={{ width: pct(approved) }} /> : null}
          {proposed ? <span className="h-full rounded-full bg-mark-small" style={{ width: pct(proposed) }} /> : null}
        </div>
        <div className="num mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-ink-2">
          <span>
            <strong className="font-semibold text-ink">{approved}</strong> approved
          </span>
          <span>
            <strong className="font-semibold text-ink">{proposed}</strong> proposed
          </span>
          <span>
            <strong className="font-semibold text-ink">{open - proposed}</strong> to propose
          </span>
        </div>
      </div>

      <div className="mt-4 border-t border-line pt-3 text-[13px]">
        {ls.signed_off ? (
          <div className="flex flex-col gap-2">
            <p className="text-ink-2">
              Signed off by <strong className="font-semibold text-ink">{signer?.name ?? ls.by}</strong>
              {signer ? ` (${ROLE_LABEL[signer.role]})` : ""}, {ls.ts ? eventTime(ls.ts) : ""}. {ls.open_items ? `${ls.open_items} item${ls.open_items === 1 ? " was" : "s were"} still open.` : "Every item was approved."}
            </p>
            {ls.reason ? (
              <Notice tone="amber" icon={<IconAlert size={15} />} title="Signed off with open items">
                Reason given: “{ls.reason}”
              </Notice>
            ) : null}
          </div>
        ) : locked ? (
          <p className="flex items-center gap-1.5 text-muted">
            <IconLock size={14} /> Opens after Rides is signed off.
          </p>
        ) : canSign ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <button type="button" className={btn.primary} onClick={start} disabled={busy}>
              Sign off {lineName(line)}
            </button>
            <span className="text-[12.5px] text-muted">{open ? `${open} item${open === 1 ? " is" : "s are"} not approved yet; signing off now asks for a reason.` : "Every item is approved."}</span>
          </div>
        ) : (
          <p className="text-muted">A Finance lead or the controller signs off {lineName(line)}. Switch the reviewer at the top.</p>
        )}
        <SignOffDialog line={line} open={asking} openItems={open} openEur={openEur} busy={busy} error={asking ? error : null} onCancel={() => setAsking(false)} onConfirm={(reason) => void signOff(reason)} />
        {error && !asking ? (
          <div className="mt-2">
            <Notice tone="red" icon={<IconStop size={15} />} title="Blocked">
              {error}
            </Notice>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function CheckList({ checks }: { checks: CheckResult[] }) {
  return (
    <ul className="grid gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-2">
      {checks.map((c) => (
        <li key={c.id} className="flex min-w-0 items-start gap-2" title={`${c.expected} / observed: ${c.observed}`}>
          <Ok ok={c.ok} />
          <span className="font-mono text-[12px] text-muted">{c.id}</span>
          <span className={`min-w-0 ${c.ok ? "text-ink-2" : "font-medium text-red-fg"}`}>{c.label}</span>
        </li>
      ))}
    </ul>
  );
}

function GuardSummary() {
  const { run } = useStore();
  const all = [...run.guard.pre, ...run.guard.post];
  const failed = all.filter((c) => !c.ok);
  return (
    <Section
      title={
        <span className="flex items-center gap-2">
          <IconShield size={16} className="text-accent" /> Guard
        </span>
      }
      subtitle="Every source is checked before matching; the result is checked after."
      info="overview.guard"
      right={
        failed.length ? (
          <Badge tone="red" size="md">
            {failed.length} failed
          </Badge>
        ) : (
          <Badge tone="green" size="md">
            {all.length} of {all.length} passed
          </Badge>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <div className="eyebrow mb-2">Before matching · halts the run</div>
          <CheckList checks={run.guard.pre} />
        </div>
        {run.guard.post.length ? (
          <div>
            <div className="eyebrow mb-2">After matching · blocks the sign-off</div>
            <CheckList checks={run.guard.post} />
          </div>
        ) : null}
        <a href="#/guard" className="text-[13px] font-medium text-accent hover:underline">
          Open the guard, with two incidents it stopped
        </a>
      </div>
    </Section>
  );
}

function InfoItems() {
  const { run } = useStore();
  if (!run.info.length) return null;
  const count = run.info.reduce((s, i) => s + i.count, 0);
  return (
    <section className="card" aria-label="Expected items, tier A">
      <Disclosure
        info="overview.expected"
        buttonClass="px-4 py-3"
        summary={
          <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
            <span className="text-[14.5px] font-semibold">Expected at month end, no action (tier A)</span>
            <span className="num text-[12.5px] text-muted">
              {run.info.length} groups · {int(count)} items
            </span>
          </span>
        }
      >
        <div className="overflow-x-auto border-t border-line">
          <table className="data-table min-w-[760px]">
            <thead>
              <tr>
                <th>Market</th>
                <th>Item</th>
                <th className="text-right">Count</th>
                <th className="text-right">Amount</th>
                <th>Why it needs no action</th>
              </tr>
            </thead>
            <tbody>
              {run.info.map((i) => (
                <tr key={i.id}>
                  <td title={MARKET_NAME[i.market]}>{i.market}</td>
                  <td className="font-medium">{i.label}</td>
                  <td className="num text-right">{int(i.count)}</td>
                  <td className="num whitespace-nowrap text-right">{money(i.amount, i.currency)}</td>
                  <td className="max-w-[520px] text-ink-2">{i.explanation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Disclosure>
    </section>
  );
}

export function OverviewPage() {
  const { run, review } = useStore();
  const noLine = run.exceptions.filter((e) => e.line === "");
  const lockedCount = run.exceptions.filter((e) => isLocked(e, review)).length;
  const t = run.totals;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <PageTitle info="overview.page">{closeLabel(run.month)} close</PageTitle>
          <p className="mt-1 max-w-3xl text-[13.5px] text-ink-2">
            Code matched {percent(t.matched_pct, 2)} of the paid payouts. {int(t.exceptions)} exceptions remain: {t.by_source.rule ?? 0} explained by rules, {t.by_source.ai ?? 0} by AI and {t.by_source.human ?? 0} sent to a person. People decide every one.
          </p>
        </div>
        <dl className="num flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
          <div className="flex gap-1">
            <dt>Run</dt>
            <dd className="font-mono text-ink-2">{run.run_id}</dd>
          </div>
          <div className="flex gap-1">
            <dt>Created</dt>
            <dd className="text-ink-2">{dateTime(run.created_at)}</dd>
          </div>
          <div className="flex gap-1">
            <dt>Rulebook</dt>
            <dd className="font-mono text-ink-2">{run.config.rulebook_sha}</dd>
          </div>
          <div className="flex gap-1">
            <dt>Prompt</dt>
            <dd className="font-mono text-ink-2">{run.config.prompt_sha}</dd>
          </div>
        </dl>
      </div>

      {run.status !== "completed" ? (
        <Notice tone="red" icon={<IconStop size={16} />} title={`This run ${run.status === "halted" ? "halted before matching" : "is blocked from sign-off"}`}>
          <a className="underline" href="#/guard">
            See what the guard found
          </a>
          .
        </Notice>
      ) : null}

      <Kpis />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Business lines" subtitle="Rides is reviewed and signed off first; Delivery opens after that." info="overview.lines">
            <div className="grid gap-3 sm:grid-cols-2">
              <LineCard line="rides" />
              <LineCard line="delivery" />
            </div>
            <p className="mt-3 text-[12.5px] text-muted">
              {noLine.length} ledger and bank items belong to no business line and stay open in both phases.
              {lockedCount ? ` ${lockedCount} Delivery items wait for the Rides sign-off.` : ""}{" "}
              <a href="#/queue" className="font-medium text-accent hover:underline">
                Open the queue
              </a>
            </p>
          </Section>
          <InfoItems />
        </div>
        <GuardSummary />
      </div>
    </div>
  );
}
