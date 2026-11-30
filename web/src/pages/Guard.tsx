import { IconAlert, IconCheck, IconInfo, IconShield, IconStop } from "../components/icons";
import { InfoButton } from "../components/Info";
import { Badge, Notice, Ok, PageTitle, Section, Segmented } from "../components/ui";
import type { CheckResult, DefinitionId, GuardAlert, RunBundle } from "../lib/domain";
import { dateTime, int } from "../lib/format";
import { useStore } from "../lib/store";

export type Scenario = "run" | "halted" | "drift";

function ChecksTable({ checks, title, subtitle, info }: { checks: CheckResult[]; title: string; subtitle: string; info: DefinitionId }) {
  const failed = checks.filter((c) => !c.ok).length;
  return (
    <Section
      title={title}
      subtitle={subtitle}
      info={info}
      bodyClass=""
      right={
        failed ? (
          <Badge tone="red" size="md">
            {failed} failed
          </Badge>
        ) : (
          <Badge tone="green" size="md">
            {checks.length} of {checks.length} passed
          </Badge>
        )
      }
    >
      <div className="overflow-x-auto">
        <table className="data-table min-w-[860px]">
          <thead>
            <tr>
              <th className="w-10">
                <span className="sr-only">Result</span>
              </th>
              <th className="w-12">ID</th>
              <th>Check</th>
              <th>Expected</th>
              <th>Observed</th>
            </tr>
          </thead>
          <tbody>
            {checks.map((c) => (
              <tr key={c.id} className={c.ok ? "" : "[&>td]:bg-red-bg"}>
                <td>
                  <Ok ok={c.ok} size={16} />
                </td>
                <td className="font-mono text-[12px] text-muted">{c.id}</td>
                <td className={`min-w-[220px] font-medium ${c.ok ? "" : "text-red-fg"}`}>{c.label}</td>
                <td className="min-w-[220px] text-ink-2">{c.expected}</td>
                <td className={`min-w-[260px] ${c.ok ? "text-ink-2" : "font-semibold text-red-fg"}`}>{c.observed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

const mentioned = (name: string, text: string) => text.includes(name.split(" (")[0] ?? name);

function HandoffCard({ a, test = false }: { a: GuardAlert; test?: boolean }) {
  return (
    <article className="card overflow-hidden" aria-label={a.title}>
      <header className="flex flex-wrap items-center gap-2 border-b border-red-line bg-red-bg px-4 py-3 text-red-fg">
        <IconStop size={17} />
        <Badge tone="red" size="md" className="uppercase">
          {a.severity}
        </Badge>
        {test ? (
          <Badge tone="blue" size="md">
            Test run
          </Badge>
        ) : null}
        <span className="font-mono text-[12.5px] font-semibold">{a.check_id}</span>
        <h3 className="min-w-0 flex-1 basis-64 text-[14.5px] font-semibold">{a.title}</h3>
        <span className="text-[12px]">{dateTime(a.created_at)}</span>
      </header>
      <div className="flex flex-col gap-4 p-4">
        <p className="text-[14px] leading-relaxed">{a.summary}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-surface-2 p-3 ring-1 ring-inset ring-line">
            <div className="eyebrow">Expected</div>
            <div className="mt-1 text-[13px]">{a.expected}</div>
          </div>
          <div className="rounded-lg bg-red-bg p-3 ring-1 ring-inset ring-red-line">
            <div className="eyebrow text-red-fg">Observed</div>
            <div className="mt-1 text-[13px] font-semibold text-red-fg">{a.observed}</div>
          </div>
        </div>

        <div>
          <div className="eyebrow mb-1.5">Inputs, as received</div>
          <div className="overflow-x-auto rounded-lg ring-1 ring-inset ring-line">
            <table className="data-table min-w-[560px]">
              <thead>
                <tr>
                  <th>Source</th>
                  <th className="text-right">Rows</th>
                  <th>SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {a.inputs.map((i) => {
                  const hit = mentioned(i.name, a.observed);
                  return (
                    <tr key={i.name} className={hit ? "[&>td]:bg-red-bg" : ""}>
                      <td className={`font-mono text-[12.5px] ${hit ? "font-semibold text-red-fg" : ""}`}>{i.name}</td>
                      <td className={`num text-right ${hit ? "font-semibold text-red-fg" : ""}`}>{int(i.rows)}</td>
                      <td className="font-mono text-[12px] text-muted">{i.sha256}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <div>
            <div className="eyebrow mb-1.5">Already verified</div>
            <ul className="flex flex-col gap-1 text-[13px]">
              {a.already_verified.map((v) => (
                <li key={v} className="flex items-start gap-2">
                  <Ok ok size={14} />
                  <span className="text-ink-2">{v}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className="eyebrow mb-1.5">Likely causes</div>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px] text-ink-2">
              {a.likely_causes.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          </div>
          <div>
            <div className="eyebrow mb-1.5">Next steps</div>
            <ol className="flex list-decimal flex-col gap-1 pl-5 text-[13px] text-ink-2">
              {a.next_steps.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ol>
          </div>
        </div>

        <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[12.5px]">
          <span>
            <span className="text-muted">Owner</span> <strong className="font-semibold">{a.owner}</strong>
          </span>
          <span className="font-mono text-[11.5px] text-muted [overflow-wrap:anywhere]">{a.id}</span>
        </footer>
      </div>
    </article>
  );
}

function HaltedView({ b }: { b: RunBundle }) {
  const failed = b.guard.pre.filter((c) => !c.ok);
  const test = b.scenario !== "normal";
  const diffs = b.naive ? `${int(b.naive.exceptions)} difference${b.naive.exceptions === 1 ? "" : "s"}` : "";
  return (
    <div className="flex flex-col gap-5">
      <article className="card flex flex-col gap-3 border-red-line p-5 ring-2 ring-red-line" aria-label="What happened">
        <div className="eyebrow flex items-center gap-1.5">
          <IconShield size={14} /> What happened: the guard halted the run
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-lg bg-red-fg px-3.5 py-1.5 text-[20px] font-bold tracking-wide text-surface">
            <IconStop size={20} strokeWidth={2.2} />
            HALTED
          </span>
          <span className="text-[13px] text-muted">before matching</span>
        </div>
        <p className="text-[13.5px]">Nothing was booked and no partner balance was changed. The run stopped at the first sign that its inputs could not be trusted.</p>
        <ul className="flex flex-col gap-2">
          {failed.map((c) => (
            <li key={c.id} className="rounded-lg bg-red-bg px-3 py-2.5 ring-1 ring-inset ring-red-line">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-red-fg">
                <Ok ok={false} size={16} />
                <span className="font-mono text-[12.5px]">{c.id}</span> {c.label}
              </div>
              <div className="mt-1 grid gap-x-3 gap-y-0.5 text-[12.5px] sm:grid-cols-[auto_minmax(0,1fr)]">
                <span className="text-muted">Expected</span>
                <span className="text-ink-2">{c.expected}</span>
                <span className="text-muted">Observed</span>
                <span className="font-semibold text-red-fg">{c.observed}</span>
              </div>
            </li>
          ))}
        </ul>
      </article>

      {b.naive ? (
        <article className="card flex flex-col gap-2.5 bg-surface-2 p-4" aria-label="Without the guard, for comparison">
          <div className="flex items-center justify-between gap-2">
            <div className="eyebrow">Without the guard: for comparison, not run</div>
            <InfoButton id="guard.naive" />
          </div>
          <p className="text-[13.5px] text-ink-2">
            Without these checks, the run would have gone on to the end and reported <strong className="font-semibold text-ink">{b.naive.status}</strong> with {diffs}, so nobody would have seen that an input was broken.
          </p>
          <div>
            <div className="text-[12px] text-muted">What that job would have printed</div>
            <p className="mt-1 rounded-md bg-surface px-3 py-2 font-mono text-[12.5px] text-ink-2 ring-1 ring-inset ring-line">{b.naive.summary}</p>
          </div>
          <p className="text-[12.5px] text-muted">Why that is the wrong signal: the job only compares what it receives. It never asks whether the input is complete or shaped as before.</p>
        </article>
      ) : null}

      {b.guard.alerts.length ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[16px] font-semibold">
              Handoff to the on-call owner <span className="font-normal text-muted">· {b.guard.alerts.length} alert{b.guard.alerts.length === 1 ? "" : "s"}</span>
            </h2>
            <InfoButton id="guard.alerts" />
          </div>
          {b.guard.alerts.map((a) => (
            <HandoffCard key={a.id} a={a} test={test} />
          ))}
        </div>
      ) : null}

      <ChecksTable checks={b.guard.pre} title="Checks before matching" subtitle="Any failure halts the run before a single payout is matched." info="guard.pre" />
    </div>
  );
}

function CompletedView({ b }: { b: RunBundle }) {
  const all = [...b.guard.pre, ...b.guard.post];
  const failed = all.filter((c) => !c.ok);
  return (
    <div className="flex flex-col gap-5">
      {failed.length === 0 ? (
        <Notice tone="green" icon={<IconCheck size={16} strokeWidth={2.2} />} title="Completed: every check passed">
          {b.guard.pre.length} checks before matching and {b.guard.post.length} after matching. The close can go to review.
        </Notice>
      ) : (
        <Notice tone="red" icon={<IconAlert size={16} />} title={`${failed.length} check(s) failed`}>
          The close cannot be signed off until they pass.
        </Notice>
      )}
      {b.guard.alerts.map((a) => (
        <HandoffCard key={a.id} a={a} />
      ))}
      <ChecksTable checks={b.guard.pre} title="Before matching" subtitle="Halts the run: nothing is matched on inputs that fail these." info="guard.pre" />
      <ChecksTable checks={b.guard.post} title="After matching" subtitle="Blocks the sign-off: the result must reconcile and every AI answer must have passed validation." info="guard.post" />
      <Section title="Inputs" info="guard.inputs" subtitle={`Processor API: ${b.connector.pages} pages, ${b.connector.retries} retried requests, ${b.connector.invalid} invalid records.`} bodyClass="">
        <div className="overflow-x-auto">
          <table className="data-table min-w-[720px]">
            <thead>
              <tr>
                <th>Source</th>
                <th className="text-right">Rows</th>
                <th className="text-right">Bytes</th>
                <th>SHA-256</th>
              </tr>
            </thead>
            <tbody>
              {b.inputs.map((i) => (
                <tr key={i.name}>
                  <td className="font-mono text-[12.5px]">{i.name}</td>
                  <td className="num text-right">{int(i.rows)}</td>
                  <td className="num text-right">{int(i.bytes)}</td>
                  <td className="font-mono text-[11.5px] text-muted [overflow-wrap:anywhere]">{i.sha256}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

// What each test run breaks on purpose. The real close is the "run" scenario.
const TEST_NOTE: Record<Exclude<Scenario, "run">, string> = {
  halted: "The processor report was emptied on purpose, as if its API had answered with no rows.",
  drift: "A column in the ledger export was renamed on purpose, as if an upstream release had changed it.",
};

export function GuardPage({ scenario, onScenario }: { scenario: Scenario; onScenario: (s: Scenario) => void }) {
  const { run, halted, drift } = useStore();
  const bundle = scenario === "run" ? run : scenario === "halted" ? halted : drift;
  const realOk = run.status !== "halted" && [...run.guard.pre, ...run.guard.post].every((c) => c.ok);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <div>
          <PageTitle info="guard.page">Guard</PageTitle>
          <p className="mt-1 max-w-3xl text-[13.5px] text-ink-2">The guard checks every source before matching and halts when something is wrong, so a broken input never turns into a green status. Next to this month's run, two test runs each break one input on purpose to show what the guard stops.</p>
        </div>
        <Segmented<Scenario>
          className="self-start"
          label="Scenario"
          value={scenario}
          onChange={onScenario}
          options={[
            { value: "run", label: "This month's run" },
            { value: "halted", label: "Test: empty processor report", disabled: !halted },
            { value: "drift", label: "Test: renamed column", disabled: !drift },
          ]}
        />
      </div>
      {!bundle ? (
        <Notice tone="grey" title="Not in this build">
          This scenario's run file was not exported.
        </Notice>
      ) : (
        <>
          {scenario !== "run" ? (
            <Notice tone="blue" icon={<IconInfo size={16} />} title="Test run, not the real close">
              {TEST_NOTE[scenario]} The guard has to halt a run like this, and it did. {realOk ? "The real close, on This month's run, passed every check." : "The real close is on This month's run."}
            </Notice>
          ) : null}
          <p className="font-mono text-[12px] text-muted">
            {bundle.run_id} · scenario {bundle.scenario} · {bundle.status}
          </p>
          {bundle.status === "halted" ? <HaltedView b={bundle} /> : <CompletedView b={bundle} />}
        </>
      )}
    </div>
  );
}
