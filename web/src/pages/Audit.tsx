import { useCallback, useEffect, useState } from "react";
import { eventSummary, eventTypeLabel } from "../components/Decision";
import { IconAlert, IconCheck, IconDownload, IconShield } from "../components/icons";
import { Badge, EmptyState, Notice, PageTitle, Section, btn } from "../components/ui";
import { actorById, auditPack, verifyChain, type ReviewEvent } from "../lib/domain";
import { eventTime, shortHash } from "../lib/format";
import { ROLE_LABEL } from "../lib/labels";
import { caseHref } from "../lib/router";
import { useStore } from "../lib/store";

type Chain = { ok: boolean; brokenAt: number | null; head: string };

/** Changes one recorded decision in a copy of the log, the way someone editing history would. */
function tamperedCopy(events: ReviewEvent[]): { copy: ReviewEvent[]; seq: number; what: string } | null {
  const target = events.find((e) => e.type === "approved") ?? events[0];
  if (!target) return null;
  const other = target.actor === "ana" ? "mihai" : "ana";
  const copy = events.map((e) => (e.seq === target.seq ? { ...e, actor: other } : e));
  return { copy, seq: target.seq, what: `event #${target.seq} (${eventTypeLabel(target.type).toLowerCase()} by ${actorById(target.actor)?.name ?? target.actor}) rewritten as by ${actorById(other)?.name ?? other}` };
}

export function AuditPage() {
  const { run, events, persisted, source } = useStore();
  const [chain, setChain] = useState<Chain | null>(null);
  const [tamper, setTamper] = useState<{ what: string; result: Chain } | null>(null);
  const [downloaded, setDownloaded] = useState<string | null>(null);

  const verify = useCallback(async () => {
    setChain(await verifyChain(run, events));
  }, [run, events]);

  useEffect(() => {
    void verify();
    setTamper(null);
  }, [verify]);

  const download = async () => {
    const pack = await auditPack(run, events);
    const name = `audit-pack-${run.run_id}.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    setDownloaded(name);
  };

  const tryTamper = async () => {
    const t = tamperedCopy(events);
    if (!t) return;
    setTamper({ what: t.what, result: await verifyChain(run, t.copy) });
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <PageTitle info="audit.page">Audit</PageTitle>
        <p className="mt-1 max-w-3xl text-[13.5px] text-ink-2">
          Every decision is an event, and each event carries the SHA-256 of the one before it. Editing any past event breaks the chain from that point on. The audit pack holds what an auditor needs to retrace the close: inputs and their hashes, versions, guard results, tie-outs, decisions and the chain.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section
          title={
            <span className="flex items-center gap-2">
              <IconShield size={16} className="text-accent" /> Review log chain
            </span>
          }
          subtitle="Verified in this browser with Web Crypto, using the same verifyChain() the server uses."
          info="audit.chain"
          right={
            <button type="button" className={btn.secondary} onClick={() => void verify()}>
              Verify again
            </button>
          }
        >
          {!chain ? (
            <p className="text-muted">Verifying…</p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className={`flex items-center gap-3 rounded-lg px-4 py-3 ring-1 ring-inset ${chain.ok ? "bg-green-bg text-green-fg ring-green-line" : "bg-red-bg text-red-fg ring-red-line"}`}>
                {chain.ok ? <IconCheck size={22} strokeWidth={2.4} /> : <IconAlert size={22} />}
                <div>
                  <div className="text-[16px] font-semibold">{chain.ok ? "Chain intact" : `Chain broken at event #${chain.brokenAt}`}</div>
                  <div className="text-[12.5px]">
                    {events.length} event{events.length === 1 ? "" : "s"} · {chain.ok ? "every hash matches its content and its predecessor" : "an event does not match its hash or its predecessor"}
                  </div>
                </div>
              </div>
              <dl className="grid gap-1 text-[12.5px]">
                <dt className="text-muted">Head hash</dt>
                <dd className="font-mono text-[12px] [overflow-wrap:anywhere]">{chain.head}</dd>
                <dt className="mt-1 text-muted">First link</dt>
                <dd className="text-ink-2">
                  The first event points at <span className="font-mono text-[12px]">sha256("genesis:{run.run_id}")</span>, so a log cannot be moved to another run.
                </dd>
              </dl>
              <div className="flex flex-col gap-2 border-t border-line pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className={btn.secondary} onClick={() => void tryTamper()} disabled={!events.length}>
                    Test it: edit a copy of the log
                  </button>
                  {!events.length ? <span className="text-[12px] text-muted">Record a decision first.</span> : null}
                </div>
                {tamper ? (
                  <Notice tone={tamper.result.ok ? "amber" : "blue"} title={tamper.result.ok ? "The edit was not detected" : `Detected: the copy breaks at event #${tamper.result.brokenAt}`}>
                    In a copy only, {tamper.what}. The stored log is unchanged.
                  </Notice>
                ) : null}
              </div>
            </div>
          )}
        </Section>

        <Section title="Audit pack" info="audit.pack" subtitle="One JSON file, built by auditPack() from the run and the events.">
          <div className="flex flex-col gap-3">
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12.5px] text-ink-2">
              <li>Inputs and SHA-256</li>
              <li>Model and prompt versions</li>
              <li>Guard checks and alerts</li>
              <li>Tie-outs per market</li>
              <li>Every decision and status</li>
              <li>Events and the chain result</li>
            </ul>
            <div>
              <button type="button" className={btn.primary} onClick={() => void download()}>
                <IconDownload size={15} /> Download audit pack
              </button>
            </div>
            <p className="font-mono text-[11.5px] text-muted [overflow-wrap:anywhere]">audit-pack-{run.run_id}.json</p>
            {downloaded ? (
              <div role="status">
                <Notice tone="green" icon={<IconCheck size={15} />}>
                  Saved {downloaded}.
                </Notice>
              </div>
            ) : null}
            {source === "recorded" && !persisted ? (
              <Notice tone="amber" icon={<IconAlert size={15} />}>
                This browser blocks storage, so the decisions last until the page is reloaded.
              </Notice>
            ) : null}
          </div>
        </Section>
      </div>

      <Section title="Events" info="audit.events" subtitle={source === "live" ? "Stored by the local API." : "Stored in this browser for this run."} bodyClass="">
        {events.length === 0 ? (
          <EmptyState title="No decisions yet">Propose an action on a case in the queue; every proposal, approval, rejection, correction and sign-off appears here.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[980px]">
              <thead>
                <tr>
                  <th className="w-12">#</th>
                  <th>Time</th>
                  <th>Who</th>
                  <th>Event</th>
                  <th>Item</th>
                  <th>Details</th>
                  <th>Previous hash</th>
                  <th>Hash</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => {
                  const who = actorById(ev.actor);
                  return (
                    <tr key={ev.seq} className={chain && !chain.ok && chain.brokenAt === ev.seq ? "[&>td]:bg-red-bg" : ""}>
                      <td className="num font-mono text-[12px] text-muted">{ev.seq}</td>
                      <td className="num whitespace-nowrap text-[12.5px]">{eventTime(ev.ts)}</td>
                      <td className="whitespace-nowrap">
                        <div className="font-medium">{who?.name ?? ev.actor}</div>
                        <div className="text-[11.5px] text-muted">{who ? ROLE_LABEL[who.role] : ""}</div>
                      </td>
                      <td>
                        <Badge tone={ev.type === "line_signed_off" && Number(ev.payload.open_items ?? 0) > 0 ? "amber" : ev.type === "approved" || ev.type === "line_signed_off" ? "green" : ev.type === "rejected" ? "red" : ev.type === "corrected" ? "violet" : "blue"}>
                          {eventTypeLabel(ev.type)}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap">
                        {ev.exception_id ? (
                          <a className="font-mono text-[12.5px] text-accent hover:underline" href={caseHref(ev.exception_id)}>
                            {ev.exception_id}
                          </a>
                        ) : (
                          <span className="text-ink-2">{ev.line === "rides" ? "Rides" : ev.line === "delivery" ? "Delivery" : ""}</span>
                        )}
                      </td>
                      <td className="min-w-[240px] max-w-[420px] text-[12.5px] text-ink-2 [overflow-wrap:anywhere]">{eventSummary(ev)}</td>
                      <td className="font-mono text-[11.5px] text-muted" title={ev.prev_hash}>
                        {shortHash(ev.prev_hash)}
                      </td>
                      <td className="font-mono text-[11.5px]" title={ev.hash}>
                        {shortHash(ev.hash)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
