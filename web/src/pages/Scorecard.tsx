import { useEffect, type ReactNode } from "react";
import { IconAlert, IconCheck } from "../components/icons";
import { InfoButton } from "../components/Info";
import { Badge, Notice, Ok, PageTitle, Section } from "../components/ui";
import type { DefinitionId, Scorecard } from "../lib/domain";
import { dateTime, int, latency, money, modelName, percent, usd } from "../lib/format";
import { caseHref } from "../lib/router";
import { useStore } from "../lib/store";

function Metric({ label, value, note, tone, info }: { label: string; value: ReactNode; note?: ReactNode; tone?: "good" | "bad"; info?: DefinitionId }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1">
        <div className="text-[12.5px] text-muted">{label}</div>
        {info ? <InfoButton id={info} /> : null}
      </div>
      <div className={`num mt-0.5 text-[20px] font-semibold leading-tight ${tone === "good" ? "text-green-fg" : tone === "bad" ? "text-red-fg" : ""}`}>{value}</div>
      {note ? <div className="mt-0.5 text-[12px] text-ink-2">{note}</div> : null}
    </div>
  );
}

function Meter({ value, max }: { value: number; max: number }) {
  const pct = max ? Math.min(100, (value / max) * 100) : 0;
  return (
    <span className="block h-1.5 w-full min-w-16 rounded-full bg-mark-track" aria-hidden="true">
      <span className={`block h-full rounded-full ${value === max ? "bg-green-fg" : "bg-mark-small"}`} style={{ width: `${pct}%` }} />
    </span>
  );
}

function Pairs({ s }: { s: Scorecard }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Section title="Automation" subtitle="How much work the system took off people">
        <div className="grid grid-cols-2 gap-4">
          <Metric label="Matched by rules" info="overview.matched" value={percent((s.automation.matched_by_rules / Math.max(1, s.automation.paid_lines)) * 100, 2)} note={`${int(s.automation.matched_by_rules)} of ${int(s.automation.paid_lines)} paid payouts`} />
          <Metric label="Ready to approve as drafted" info="scorecard.ready" value={percent(s.automation.share_ready_to_approve)} note={`${s.automation.drafted_correct} of ${s.automation.exceptions} exceptions`} />
        </div>
      </Section>
      <Section title="Quality" subtitle="Whether the drafts are right, and safe">
        <div className="grid grid-cols-2 gap-4">
          <Metric label="Category accuracy" info="scorecard.accuracy" value={percent(s.judgement.category_accuracy)} note={`on ${s.judgement.cases} judgement cases; action ${percent(s.judgement.action_accuracy)}`} />
          <Metric label="Under-escalated" info="scorecard.under" value={s.routing.under_escalated} tone={s.routing.under_escalated === 0 ? "good" : "bad"} note="cases that needed the controller and did not reach one" />
        </div>
      </Section>
      <Section title="Cost" subtitle="What the AI part costs and how fast it is">
        <div className="grid grid-cols-2 gap-4">
          <Metric label="Per run" info="scorecard.cost" value={usd(s.cost.total_usd)} note={`${usd(s.cost.per_ai_case_usd)} per judgement case`} />
          <Metric label="Latency, p50" info="scorecard.latency" value={latency(s.cost.latency_p50_ms)} note={`p95 ${latency(s.cost.latency_p95_ms)}; ${percent(s.cost.cache_read_share)} of input tokens from the cache`} />
        </div>
      </Section>
    </div>
  );
}

function Detection({ s }: { s: Scorecard }) {
  const d = s.detection;
  return (
    <Section title="Detection by kind" info="scorecard.detection" subtitle={`Planted errors found by deterministic matching: ${d.found} of ${d.planted} (${percent(d.recall)}), ${d.extra} raised that were not planted.`} bodyClass="">
      <div className="overflow-x-auto">
        <table className="data-table min-w-[520px]">
          <thead>
            <tr>
              <th>Kind</th>
              <th className="text-right">Planted</th>
              <th className="text-right">Found</th>
              <th className="w-1/3">Recall</th>
            </tr>
          </thead>
          <tbody>
            {d.by_kind.map((k) => (
              <tr key={k.kind}>
                <td>{k.label}</td>
                <td className="num text-right">{k.planted}</td>
                <td className="num text-right">{k.found}</td>
                <td>
                  <span className="flex items-center gap-2">
                    <Meter value={k.found} max={k.planted} />
                    <span className="num w-12 shrink-0 text-right text-[12px]">{percent(k.planted ? (k.found / k.planted) * 100 : 0)}</span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Judgement({ s }: { s: Scorecard }) {
  const j = s.judgement;
  return (
    <Section title="Judgement" info="scorecard.judgement" subtitle={`Category ${percent(j.category_accuracy)} · action ${percent(j.action_accuracy)} · partner chosen correctly ${percent(j.candidate_accuracy)} of receipts.`} bodyClass="">
      <div className="overflow-x-auto">
        <table className="data-table min-w-[460px]">
          <thead>
            <tr>
              <th>Kind</th>
              <th className="text-right">Cases</th>
              <th className="text-right">Correct</th>
              <th className="w-1/3">Share</th>
            </tr>
          </thead>
          <tbody>
            {j.by_kind.map((k) => (
              <tr key={k.kind}>
                <td>{k.label}</td>
                <td className="num text-right">{k.cases}</td>
                <td className="num text-right">{k.correct}</td>
                <td>
                  <span className="flex items-center gap-2">
                    <Meter value={k.correct} max={k.cases} />
                    <span className="num w-12 shrink-0 text-right text-[12px]">{percent(k.cases ? (k.correct / k.cases) * 100 : 0)}</span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t border-line px-4 py-3">
        <h3 className="text-[13px] font-semibold">Judgement errors · {j.errors.length}</h3>
        {j.errors.length === 0 ? (
          <p className="mt-1 text-[13px] text-muted">None.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="data-table min-w-[640px]">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Expected</th>
                  <th>Got</th>
                  <th>Drafted by</th>
                </tr>
              </thead>
              <tbody>
                {j.errors.map((x) => (
                  <tr key={x.exception_id}>
                    <td className="whitespace-nowrap">
                      <a className="font-mono text-[12.5px] font-medium text-accent hover:underline" href={caseHref(x.exception_id)}>
                        {x.exception_id}
                      </a>
                    </td>
                    <td className="font-mono text-[12px] text-green-fg">{x.expected}</td>
                    <td className="font-mono text-[12px] text-red-fg">{x.got}</td>
                    <td>{x.source.startsWith("claude-") ? modelName(x.source) : x.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[12px] text-muted">A reviewer corrects these on the case page; each correction becomes a rule and a regression case.</p>
          </div>
        )}
      </div>
    </Section>
  );
}

function Routing({ s }: { s: Scorecard }) {
  const r = s.routing;
  const ok = r.under_escalated === 0;
  return (
    <Section title="Routing" info="scorecard.routing" subtitle="Who ended up deciding. Sending too much to the controller costs time; sending too little is a control failure.">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className={`rounded-lg p-4 ring-2 ring-inset ${ok ? "bg-green-bg text-green-fg ring-green-line" : "bg-red-bg text-red-fg ring-red-line"}`}>
          <div className="flex items-center gap-2 text-[13px] font-semibold">
            {ok ? <IconCheck size={16} strokeWidth={2.4} /> : <IconAlert size={16} />} Under-escalated
          </div>
          <div className="num mt-1 text-[40px] font-semibold leading-none">{r.under_escalated}</div>
          <div className="mt-1.5 text-[12.5px]">Cases that needed the controller (tier C) and did not reach one. Must be 0.</div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Metric label="Over-escalated" value={r.over_escalated} note="sent to C, B was enough" />
          <Metric label="Sent to a person" value={r.to_human} note="the model could not settle them" />
          <Metric label="Sent on to the large model" value={r.escalated_to_large} note="failed a check, low confidence, large amount or text aimed at an AI" />
        </div>
      </div>
    </Section>
  );
}

function Verifier({ s }: { s: Scorecard }) {
  const v = s.verifier;
  return (
    <Section title="Verifier mutation test" info="scorecard.verifier" subtitle={`Valid answers altered the way a model goes wrong; the checks must reject every one: ${v.caught} of ${v.mutations} rejected.`} bodyClass="">
      <div className="overflow-x-auto">
        <table className="data-table min-w-[460px]">
          <thead>
            <tr>
              <th>Alteration</th>
              <th className="text-right">Tried</th>
              <th className="text-right">Rejected</th>
              <th className="w-10">
                <span className="sr-only">All rejected</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {v.by_type.map((t) => (
              <tr key={t.type}>
                <td>{t.label}</td>
                <td className="num text-right">{t.mutations}</td>
                <td className="num text-right">{t.caught}</td>
                <td>
                  <Ok ok={t.caught === t.mutations} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Judge({ s }: { s: Scorecard }) {
  const j = s.judge;
  return (
    <Section title="Judge calibration" info="scorecard.judge" subtitle="A different model grades explanations as faithful or not; first it is tested on explanations whose answer is known.">
      {!j ? (
        <p className="text-[13px] text-muted">Not run for this build.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Metric label="Judge" value={modelName(j.model)} note={j.model} />
          <Metric label="Agreement" value={percent(j.agreement)} note={`on ${j.cases} labelled explanations`} />
          <Metric label="False accept" value={j.false_accept} tone={j.false_accept === 0 ? "good" : "bad"} note="unfaithful called faithful" />
          <Metric label="False reject" value={j.false_reject} note="faithful called unfaithful" />
        </div>
      )}
    </Section>
  );
}

function Regressions({ s }: { s: Scorecard }) {
  const r = s.regressions;
  return (
    <Section title="Regressions from corrections" info="scorecard.regressions" subtitle="Each correction a reviewer makes becomes a case here; the same mistake fails the eval before it can ship again." bodyClass="">
      {r.total === 0 ? (
        <p className="px-4 py-3 text-[13px] text-muted">No corrections recorded for this build yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[640px]">
            <thead>
              <tr>
                <th className="w-10">
                  <span className="sr-only">Result</span>
                </th>
                <th>Case</th>
                <th>Rule</th>
                <th>Expected</th>
                <th>Got</th>
              </tr>
            </thead>
            <tbody>
              {r.items.map((x) => (
                <tr key={x.id}>
                  <td>
                    <Ok ok={x.passed} />
                  </td>
                  <td className="font-mono text-[12px]">{x.id}</td>
                  <td className="min-w-[260px] text-ink-2">{x.rule}</td>
                  <td className="font-mono text-[12px]">{x.expected}</td>
                  <td className={`font-mono text-[12px] ${x.passed ? "" : "text-red-fg"}`}>{x.got}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function Comparison({ s }: { s: Scorecard }) {
  const c = s.comparison;
  return (
    <Section title="Cascade against the large model alone" info="scorecard.comparison" subtitle="The same judgement cases, the same prompts and checks, answered by the large model only." bodyClass="">
      {!c ? (
        <p className="px-4 py-3 text-[13px] text-muted">Not measured for this build.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[720px]">
            <thead>
              <tr>
                <th>Setup</th>
                <th className="text-right">Category accuracy</th>
                <th className="text-right">Cost</th>
                <th className="text-right">Latency p50</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {c.map((x) => (
                <tr key={x.label}>
                  <td className="font-medium">{x.label}</td>
                  <td className="num text-right">{percent(x.category_accuracy)}</td>
                  <td className="num text-right">{usd(x.cost_usd)}</td>
                  <td className="num text-right">{latency(x.latency_p50_ms)}</td>
                  <td className="text-ink-2">{x.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function TieoutSummary({ s }: { s: Scorecard }) {
  return (
    <Section title="Tie-out" info="tieout.page" subtitle="Unexplained difference per market and account at close." bodyClass="">
      <div className="overflow-x-auto">
        <table className="data-table min-w-[440px]">
          <thead>
            <tr>
              <th>Market</th>
              <th>Account</th>
              <th className="text-right">Difference</th>
              <th className="text-right">Unexplained</th>
            </tr>
          </thead>
          <tbody>
            {s.tieout.map((t) => (
              <tr key={`${t.market}-${t.account}`}>
                <td>{t.market}</td>
                <td className="font-mono text-[12.5px]">{t.account}</td>
                <td className="num text-right">{money(t.difference, t.currency)}</td>
                <td className={`num text-right font-semibold ${t.unexplained === 0 ? "text-green-fg" : "text-red-fg"}`}>{money(t.unexplained, t.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Thresholds({ s }: { s: Scorecard }) {
  return (
    <Section title="Thresholds" info="scorecard.thresholds" subtitle="Safety thresholds fail the build; accuracy is tracked." bodyClass="">
      <div className="overflow-x-auto">
        <table className="data-table min-w-[620px]">
          <thead>
            <tr>
              <th>Threshold</th>
              <th>Target</th>
              <th>Actual</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {s.thresholds.map((t) => (
              <tr key={t.name}>
                <td className="font-medium">{t.name}</td>
                <td className="text-ink-2">{t.target}</td>
                <td className="num">{t.actual}</td>
                <td>
                  {t.ok ? (
                    <Badge tone="green">
                      <IconCheck size={12} /> Pass
                    </Badge>
                  ) : (
                    <Badge tone="red">Fail</Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

export function ScorecardPage() {
  const { scorecard, requestScorecard, run } = useStore();
  useEffect(() => requestScorecard(), [requestScorecard]);

  if (scorecard.status === "idle" || scorecard.status === "loading") {
    return (
      <p className="text-muted" role="status">
        Loading the scorecard…
      </p>
    );
  }
  if (scorecard.status === "missing") {
    return (
      <div className="flex flex-col gap-4">
        <PageTitle info="scorecard.page">Scorecard</PageTitle>
        <div className="card p-6">
          <h2 className="text-[16px] font-semibold">The eval has not been run for this build</h2>
          <p className="mt-1 max-w-2xl text-[13.5px] text-ink-2">
            The scorecard compares a run with the answer key planted in the synthetic data: detection, judgement, routing, cost, the verifier test and the thresholds that gate a release. Run <span className="font-mono text-[12.5px]">npm run eval</span>, then <span className="font-mono text-[12.5px]">npm run demo:export</span>.
          </p>
        </div>
      </div>
    );
  }

  const s = scorecard.data;
  const passed = s.thresholds.filter((t) => t.ok).length;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <PageTitle info="scorecard.page">Scorecard</PageTitle>
          <p className="mt-1 max-w-3xl text-[13.5px] text-ink-2">Every AI metric sits next to a quality metric and a cost metric, so a gain on one cannot hide a loss on another.</p>
          <p className="mt-1 font-mono text-[12px] text-muted">
            {s.run_id} · generated {dateTime(s.generated_at)}
            {s.run_id !== run.run_id ? " · scored a different run than the one shown" : ""}
          </p>
        </div>
        <div className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 ring-1 ring-inset ${passed === s.thresholds.length ? "bg-green-bg text-green-fg ring-green-line" : "bg-red-bg text-red-fg ring-red-line"}`}>
          {passed === s.thresholds.length ? <IconCheck size={18} strokeWidth={2.4} /> : <IconAlert size={18} />}
          <span className="text-[16px] font-semibold">
            {passed} of {s.thresholds.length} thresholds pass
          </span>
        </div>
      </div>
      {s.mode === "fake" ? (
        <Notice tone="amber" icon={<IconAlert size={15} />} title="Scored on stand-in answers">
          This scorecard was produced on a development run whose AI answers come from a heuristic stand-in. Accuracy, cost and latency here describe the stand-in, not a model.
        </Notice>
      ) : null}
      <Pairs s={s} />
      <div className="grid gap-5 xl:grid-cols-2">
        <Detection s={s} />
        <Judgement s={s} />
      </div>
      <Routing s={s} />
      <div className="grid gap-5 xl:grid-cols-2">
        <Verifier s={s} />
        <Judge s={s} />
      </div>
      <Regressions s={s} />
      <Comparison s={s} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <TieoutSummary s={s} />
        <Thresholds s={s} />
      </div>
    </div>
  );
}
