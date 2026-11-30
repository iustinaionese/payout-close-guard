import { useMemo } from "react";
import { IconLock } from "../components/icons";
import { InfoButton } from "../components/Info";
import { DrafterBadge, EmptyState, PageTitle, StatusBadge, TierBadge, btn } from "../components/ui";
import { isLocked, type ExceptionKind, type ExceptionRecord, type Line, type Market, type ReviewState } from "../lib/domain";
import { lineName, money, MARKET_NAME } from "../lib/format";
import { drafterLabel, drafterOf, statusOf } from "../lib/labels";
import { caseHref, go } from "../lib/router";
import { useStore } from "../lib/store";

export type QueueTab = "B" | "C" | "done";

export interface QueueView {
  tab: QueueTab;
  market: "all" | Market;
  line: "all" | Line | "none";
  kind: "all" | ExceptionKind;
}

/** Done means approved. A rejected item goes back to the analyst for a new proposal. */
function inTab(e: ExceptionRecord, tab: QueueTab, review: ReviewState): boolean {
  const approved = review.items[e.id]?.status === "approved";
  return tab === "done" ? approved : !approved && e.tier === tab;
}

const TABS: { id: QueueTab; label: string }[] = [
  { id: "B", label: "Needs approval (B)" },
  { id: "C", label: "Controller (C)" },
  { id: "done", label: "Done" },
];

function FilterSelect<T extends string>({ label, value, onChange, options, className = "" }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; className?: string }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-[12px] font-medium text-muted ${className}`}>
      {label}
      <select className="field w-full min-w-0 text-[13px] font-normal text-ink sm:w-auto sm:min-w-[150px]" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function QueuePage({ view, onView }: { view: QueueView; onView: (v: QueueView) => void }) {
  const { run, review } = useStore();

  const kinds = useMemo(() => {
    const m = new Map<ExceptionKind, string>();
    for (const e of run.exceptions) m.set(e.kind, e.kind_label);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [run]);

  const filtered = useMemo(
    () =>
      run.exceptions.filter(
        (e) =>
          (view.market === "all" || e.market === view.market) &&
          (view.kind === "all" || e.kind === view.kind) &&
          (view.line === "all" || (view.line === "none" ? e.line === "" : e.line === view.line)),
      ),
    [run, view.market, view.kind, view.line],
  );

  const rows = useMemo(
    () =>
      filtered
        .filter((e) => inTab(e, view.tab, review))
        .map((e) => ({ e, locked: isLocked(e, review) }))
        .sort((a, b) => Number(a.locked) - Number(b.locked) || b.e.amount_eur - a.e.amount_eur),
    [filtered, review, view.tab],
  );

  const counts = Object.fromEntries(TABS.map((t) => [t.id, filtered.filter((e) => inTab(e, t.id, review)).length])) as Record<QueueTab, number>;
  const filtering = view.market !== "all" || view.line !== "all" || view.kind !== "all";
  const markets = [...new Set(run.exceptions.map((e) => e.market))];
  // The same count as the number next to Queue in the header: not approved and not locked.
  const openNow = run.exceptions.filter((e) => review.items[e.id]?.status !== "approved" && !isLocked(e, review)).length;
  const lockedNow = run.exceptions.filter((e) => isLocked(e, review)).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <PageTitle info="queue.page">Review queue</PageTitle>
          <p className="mt-1 text-[13.5px] text-ink-2">Every exception waits for a person. Tier B: a Finance lead approves. Tier C: the controller decides. The proposer never approves.</p>
          <p className="num mt-1 text-[12.5px] text-muted">
            {openNow} of the {run.exceptions.length} exceptions can be worked on now, the number next to Queue at the top.
            {lockedNow ? ` The tabs below also count the ${lockedNow} Delivery items that open after Rides is signed off.` : " Every business line is open."}
          </p>
        </div>
      </div>

      <div className="card">
        <div className="flex flex-col gap-3 border-b border-line px-4 pt-3">
          <div role="tablist" aria-label="Queue" className="no-scrollbar -mb-px flex gap-1 overflow-x-auto">
            {TABS.map((t) => {
              const on = t.id === view.tab;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => onView({ ...view, tab: t.id })}
                  className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-2.5 pb-2.5 pt-1 text-[13.5px] font-medium ${on ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
                >
                  {t.label}
                  <span className={`num rounded-full px-1.5 text-[11.5px] font-semibold ${t.id === "B" ? "bg-amber-bg text-amber-fg" : t.id === "C" ? "bg-red-bg text-red-fg" : "bg-green-bg text-green-fg"}`}>{counts[t.id]}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid grid-cols-2 items-end gap-3 border-b border-line px-4 py-3 sm:flex sm:flex-wrap">
          <FilterSelect
            label="Market"
            value={view.market}
            onChange={(market) => onView({ ...view, market })}
            options={[{ value: "all" as const, label: "All markets" }, ...markets.map((m) => ({ value: m, label: `${m} · ${MARKET_NAME[m] ?? m}` }))]}
          />
          <FilterSelect
            label="Business line"
            value={view.line}
            onChange={(line) => onView({ ...view, line })}
            options={[
              { value: "all" as const, label: "All lines" },
              { value: "rides" as const, label: "Rides" },
              { value: "delivery" as const, label: "Delivery" },
              { value: "none" as const, label: "No business line" },
            ]}
          />
          <FilterSelect className="col-span-2" label="Kind" value={view.kind} onChange={(kind) => onView({ ...view, kind })} options={[{ value: "all" as const, label: "All kinds" }, ...kinds.map(([k, l]) => ({ value: k, label: l }))]} />
          <div className="col-span-2 flex items-center gap-3 sm:contents">
            {filtering ? (
              <button type="button" className={`${btn.ghost} sm:mb-1.5`} onClick={() => onView({ ...view, market: "all", line: "all", kind: "all" })}>
                Clear filters
              </button>
            ) : null}
            <span className="num ml-auto inline-flex items-center gap-1 text-[12.5px] text-muted sm:mb-1.5">
              {rows.length} item{rows.length === 1 ? "" : "s"}
              <InfoButton id="queue.table" />
            </span>
          </div>
        </div>

        {rows.length === 0 ? (
          <EmptyState title={view.tab === "done" ? "Nothing approved yet" : "Nothing waiting here"}>
            {view.tab === "done" ? "Approved items move here. Propose an action as Ana, then approve it as Mihai or Elena." : filtering ? "No item matches these filters." : "Every item in this tier is approved."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[980px]">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Kind</th>
                  <th>Partner or reference</th>
                  <th>Market</th>
                  <th className="text-right">Amount</th>
                  <th>Drafted by</th>
                  <th>
                    <span className="inline-flex items-center gap-1">
                      Tier <InfoButton id="queue.tier" />
                    </span>
                  </th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ e, locked }) => {
                  const it = review.items[e.id];
                  const d = drafterOf(e, run);
                  return (
                    <tr key={e.id} onClick={() => go(caseHref(e.id))} className={`cursor-pointer hover:[&>td]:bg-surface-2 ${locked ? "text-muted" : ""}`}>
                      <td className="whitespace-nowrap">
                        <a href={caseHref(e.id)} onClick={(ev) => ev.stopPropagation()} className={`inline-flex items-center gap-1.5 font-mono text-[12.5px] font-medium hover:underline ${locked ? "text-muted" : "text-accent"}`}>
                          {locked ? <IconLock size={13} aria-label="Locked" /> : null}
                          {e.id}
                        </a>
                      </td>
                      <td className="min-w-[180px]">{e.kind_label}</td>
                      <td className="min-w-[200px]">
                        <div className={locked ? "" : "font-medium text-ink"}>{e.payee_name ?? <span className="font-mono text-[12.5px]">{e.key}</span>}</div>
                        <div className="text-[12px] text-muted">
                          {lineName(e.line)}
                          {e.payee_name ? <span className="font-mono"> · {e.key}</span> : null}
                        </div>
                      </td>
                      <td title={MARKET_NAME[e.market]}>{e.market}</td>
                      <td className="num whitespace-nowrap text-right">
                        <div className={locked ? "" : "font-medium text-ink"}>{money(e.amount, e.currency)}</div>
                        {e.currency !== "EUR" ? <div className="text-[12px] text-muted">{money(e.amount_eur, "EUR")}</div> : null}
                      </td>
                      <td>
                        <DrafterBadge drafter={d} label={drafterLabel(d, run)} />
                      </td>
                      <td>
                        <TierBadge tier={e.tier} />
                        {e.approvals_required > 1 ? <div className="mt-1 text-[11.5px] text-muted">2 approvers: lead and controller</div> : null}
                      </td>
                      <td>
                        <StatusBadge status={statusOf(it, locked)} item={it} required={e.approvals_required} />
                        {locked ? <div className="mt-1 text-[11.5px]">After Rides sign-off</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
