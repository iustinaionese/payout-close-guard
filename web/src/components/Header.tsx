// The header on every page: name, close period, data source, navigation, and the
// reviewer switch that drives the maker-checker demo.

import { useEffect, useRef, useState } from "react";
import { ACTORS, isLocked } from "../lib/domain";
import type { Route } from "../lib/router";
import { useStore } from "../lib/store";
import { IconAlert, IconReset } from "./icons";

const NAV: { page: Route["page"]; href: string; label: string }[] = [
  { page: "overview", href: "#/overview", label: "Overview" },
  { page: "queue", href: "#/queue", label: "Queue" },
  { page: "guard", href: "#/guard", label: "Guard" },
  { page: "tieout", href: "#/tieout", label: "Tie-out" },
  { page: "scorecard", href: "#/scorecard", label: "Scorecard" },
  { page: "audit", href: "#/audit", label: "Audit" },
  { page: "about", href: "#/about", label: "About" },
];

export function closeLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

function SourceBadge() {
  const { source } = useStore();
  return source === "live" ? (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-green-bg px-2 py-0.5 text-[12px] font-semibold text-green-fg ring-1 ring-inset ring-green-line" title="Connected to the local API: decisions are stored by the server">
      <span className="size-1.5 rounded-full bg-green-fg" aria-hidden="true" />
      Live
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-grey-bg px-2 py-0.5 text-[12px] font-semibold text-grey-fg ring-1 ring-inset ring-grey-line" title="A recorded run served as static files: decisions are kept in this browser">
      <span className="size-1.5 rounded-full bg-mark-rule" aria-hidden="true" />
      Recorded run
    </span>
  );
}

const SHORT_TITLE: Record<string, string> = { analyst: "Analyst", lead: "Finance lead", controller: "Controller" };

function RoleSwitcher() {
  const { actor, setActor } = useStore();
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="eyebrow hidden xl:inline">Acting as</span>
      <div role="group" aria-label="Acting as" className="grid w-full grid-cols-3 gap-0.5 rounded-lg bg-surface-2 p-0.5 ring-1 ring-inset ring-line sm:w-auto">
        {ACTORS.map((a) => {
          const on = a.id === actor.id;
          return (
            <button
              key={a.id}
              type="button"
              aria-pressed={on}
              onClick={() => setActor(a.id)}
              className={`flex min-w-0 flex-col items-start rounded-md px-2.5 py-1 text-left leading-tight transition-colors sm:min-w-[118px] ${on ? "bg-surface text-ink shadow-card ring-1 ring-line" : "text-muted hover:text-ink"}`}
            >
              <span className="text-[13px] font-semibold">{a.name}</span>
              <span className="hidden max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-[11.5px] sm:block">{a.title}</span>
              <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-[11.5px] sm:hidden">{SHORT_TITLE[a.role]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ResetButton() {
  const { reset, events } = useStore();
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const click = () => {
    if (!armed) {
      setArmed(true);
      timer.current = window.setTimeout(() => setArmed(false), 4000);
      return;
    }
    window.clearTimeout(timer.current);
    setArmed(false);
    reset();
  };
  return (
    <button
      type="button"
      onClick={click}
      title={`Clears the ${events.length} review event(s) kept in this browser`}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12.5px] font-medium ring-1 ring-inset ${armed ? "bg-red-bg text-red-fg ring-red-line" : "bg-surface text-ink-2 ring-line-strong hover:bg-surface-2"}`}
    >
      <IconReset size={14} />
      {armed ? "Click again to reset" : "Reset demo"}
    </button>
  );
}

export function Header({ route }: { route: Route }) {
  const { run, source, review } = useStore();
  const open = run.exceptions.filter((e) => review.items[e.id]?.status !== "approved" && !isLocked(e, review)).length;
  const current = route.page === "case" ? "queue" : route.page;
  return (
    <header className="border-b border-line bg-surface md:sticky md:top-0 md:z-30">
      <div className="mx-auto max-w-[1480px] px-4 md:px-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 pt-3 pb-2">
          <a href="#/overview" className="order-1 flex min-w-0 items-center gap-2.5 rounded">
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-accent-ink" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.5 8.5l3 3 6-7" />
              </svg>
            </span>
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="text-[15px] font-semibold tracking-tight">Payout Close Guard</span>
              <span className="text-[12px] text-muted">{closeLabel(run.month)} close</span>
            </span>
          </a>
          <div className="order-2 ml-auto sm:ml-0">
            <SourceBadge />
          </div>
          <div className="order-3 w-full min-w-0 sm:ml-auto sm:w-auto">
            <RoleSwitcher />
          </div>
          {source === "recorded" ? (
            <div className="order-4">
              <ResetButton />
            </div>
          ) : null}
        </div>
        <nav aria-label="Main" className="no-scrollbar -mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <ul className="flex min-w-max gap-1">
            {NAV.map((n) => {
              const on = n.page === current;
              return (
                <li key={n.page}>
                  <a
                    href={n.href}
                    aria-current={on ? "page" : undefined}
                    className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 pt-1.5 pb-2 text-[13.5px] font-medium ${on ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
                  >
                    {n.label}
                    {n.page === "queue" && open > 0 ? (
                      <span className="num rounded-full bg-surface-3 px-1.5 text-[11px] font-semibold text-ink-2" title={`${open} can be worked on now: open items, without the Delivery items locked until Rides is signed off`}>
                        {open}
                      </span>
                    ) : null}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
      {run.mode === "fake" ? (
        <div role="note" className="border-t border-amber-line bg-amber-bg text-amber-fg">
          <div className="mx-auto flex max-w-[1480px] items-start gap-2 px-4 py-2 text-[12.5px] md:px-6">
            <IconAlert size={15} className="mt-px shrink-0" />
            <p>
              <strong className="font-semibold">Stand-in answers (development).</strong> The AI answers in this run come from a heuristic stand-in, not from a model. The matching, the checks and the review rules are real; model text, tokens, latency and cost are placeholders.
            </p>
          </div>
        </div>
      ) : null}
    </header>
  );
}
