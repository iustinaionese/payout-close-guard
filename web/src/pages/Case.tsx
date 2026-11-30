import { useMemo, type ReactNode } from "react";
import { CiteChip, CitedText, CiteProvider, useRefTarget } from "../components/Cite";
import { CorrectionPanel, DecisionPanel, HistoryPanel } from "../components/Decision";
import { InfoButton } from "../components/Info";
import { IconAlert, IconArrowDown, IconArrowLeft, IconInfo, IconLock } from "../components/icons";
import { Badge, btn, Disclosure, DrafterBadge, Notice, Ok, Section, TierBadge } from "../components/ui";
import { isLocked, type AiStage, type Candidate, type EvidenceRecord, type ExceptionRecord, type RunBundle, type UntrustedText } from "../lib/domain";
import { int, latency, lineName, money, MARKET_NAME, modelName, usd } from "../lib/format";
import { actionLabel, AI_KINDS, categoryDescription, categoryLabel, drafterLabel, drafterOf, flagInfo, SOURCE_LABEL, TEXT_FLAG } from "../lib/labels";
import { useStore } from "../lib/store";

const two = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fieldValue(v: string | number | boolean): ReactNode {
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (v === "") return <span className="text-muted">empty</span>;
  return String(v);
}

function FactsTable({ e }: { e: ExceptionRecord }) {
  const cited = new Set(e.assessment.cited_facts);
  return (
    <Section title="What the code computed" info="case.facts" subtitle="Facts derived by deterministic code. The model may only quote these numbers." bodyClass="">
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th className="w-14">ID</th>
              <th>Fact</th>
              <th className="text-right">Value</th>
            </tr>
          </thead>
          <tbody>
            {e.facts.map((f) => (
              <FactRow key={f.id} id={f.id} label={f.label} display={f.display} cited={cited.has(f.id)} />
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function FactRow({ id, label, display, cited }: { id: string; label: string; display: string; cited: boolean }) {
  const ref = useRefTarget(id);
  return (
    <tr {...ref}>
      <td>
        <CiteChip id={id} />
      </td>
      <td className="text-ink-2">
        {label}
        {cited ? <span className="ml-2 text-[11.5px] font-medium text-muted">cited</span> : null}
      </td>
      <td className="num whitespace-nowrap text-right font-medium">{display}</td>
    </tr>
  );
}

function EvidenceCard({ r, cited }: { r: EvidenceRecord; cited: boolean }) {
  const ref = useRefTarget(r.id);
  return (
    <article data-ref={ref["data-ref"]} className={`ref-card rounded-lg border border-line bg-surface ${ref.className}`}>
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <CiteChip id={r.id} />
        <Badge tone="grey">{SOURCE_LABEL[r.source] ?? r.source}</Badge>
        <h3 className="min-w-0 flex-1 text-[13px] font-medium">{r.title}</h3>
        {cited ? <span className="text-[11.5px] font-medium text-muted">cited</span> : null}
      </header>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 px-3 py-2.5 text-[12.5px] sm:grid-cols-2 xl:grid-cols-3">
        {Object.entries(r.fields).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[11.5px] text-muted">{k}</dt>
            <dd className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{fieldValue(v)}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

function EvidenceList({ e }: { e: ExceptionRecord }) {
  const cited = new Set(e.assessment.cited_evidence);
  return (
    <Section title="Evidence" info="case.evidence" subtitle="Records from the payout batch, the processor, the bank, the wallet and the ledger, as the code found them.">
      <div className="flex flex-col gap-3">
        {e.evidence.map((r) => (
          <EvidenceCard key={r.id} r={r} cited={cited.has(r.id)} />
        ))}
      </div>
    </Section>
  );
}

function UntrustedCard({ u }: { u: UntrustedText }) {
  const ref = useRefTarget(u.id);
  return (
    <article data-ref={ref["data-ref"]} className={`untrusted ref-card rounded-lg ${ref.className}`}>
      <header className="flex flex-wrap items-center gap-2 px-3 pt-2.5">
        <CiteChip id={u.id} />
        <span className="text-[12.5px] font-medium text-ink-2">{u.source}</span>
        <span className="ml-auto text-[11.5px] font-semibold uppercase tracking-wide text-amber-fg">Untrusted · data only</span>
      </header>
      <blockquote className="mx-3 my-2 rounded-md bg-surface px-3 py-2 font-mono text-[12.5px] leading-relaxed text-ink ring-1 ring-inset ring-line [overflow-wrap:anywhere]">“{u.text}”</blockquote>
      {u.flags.length ? (
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3">
          <IconAlert size={14} className="text-red-fg" />
          {u.flags.map((f) => (
            <Badge key={f} tone="red">
              {TEXT_FLAG[f] ?? f.replace(/_/g, " ")}
            </Badge>
          ))}
        </div>
      ) : (
        <div className="px-3 pb-2.5 text-[12px] text-muted">No instruction-like wording found.</div>
      )}
    </article>
  );
}

function UntrustedList({ e }: { e: ExceptionRecord }) {
  if (!e.untrusted.length) return null;
  const flagged = e.untrusted.some((u) => u.flags.length);
  return (
    <Section title="Text from outside Finance" info="case.untrusted" subtitle="Written by banks, senders or other teams. Shown to the model fenced as data; never followed as instructions.">
      <div className="flex flex-col gap-3">
        {flagged ? (
          <Notice tone="red" icon={<IconAlert size={15} />} title="This text tries to give orders to an AI">
            It still reaches the model as data, because it may hold a real payment reference. The flag sends the case to the controller, whatever the model answers.
          </Notice>
        ) : null}
        {e.untrusted.map((u) => (
          <UntrustedCard key={u.id} u={u} />
        ))}
      </div>
    </Section>
  );
}

const CANDIDATE_LABEL: Record<string, string> = {
  outstanding_debt: "Open debt",
  received_minus_debt: "Received minus debt",
  received_as_share_of_debt_pct: "Share of debt",
  sender_iban_matches_partner: "Sender account matches",
  partner_name_in_payment_text: "Name in payment text",
};

function candidateValue(k: string, v: string | number | boolean, currency: string): ReactNode {
  if (typeof v === "boolean")
    return (
      <span className="inline-flex items-center gap-1.5">
        <Ok ok={v} />
        {v ? "yes" : "no"}
      </span>
    );
  if (typeof v === "number") {
    if (k.endsWith("_pct")) return `${v}%`;
    if (k.includes("debt")) return `${v < 0 ? "-" : ""}${two.format(Math.abs(v))} ${currency}`;
  }
  return String(v);
}

function CandidateRow({ c, keys, chosen, currency }: { c: Candidate; keys: string[]; chosen: boolean; currency: string }) {
  const ref = useRefTarget(c.id);
  return (
    <tr {...ref} className={`${ref.className} ${chosen && !ref.className ? "[&>td]:bg-accent-soft" : ""}`}>
      <td>
        <CiteChip id={c.id} />
      </td>
      <td className="min-w-[200px]">
        <div className="font-medium">{c.payee_name}</div>
        <div className="font-mono text-[11.5px] text-muted">
          {c.payee_id} · {c.payee_ref}
        </div>
        {chosen ? (
          <div className="mt-1">
            <Badge tone="accent">Chosen by the answer</Badge>
          </div>
        ) : null}
      </td>
      {keys.map((k) => (
        <td key={k} className="num whitespace-nowrap">
          {c.facts[k] === undefined ? "" : candidateValue(k, c.facts[k] as string | number | boolean, currency)}
        </td>
      ))}
    </tr>
  );
}

function Candidates({ e }: { e: ExceptionRecord }) {
  if (e.kind !== "partner_receipt") return null;
  const keys = [...new Set(e.candidates.flatMap((c) => Object.keys(c.facts)))];
  return (
    <Section title="Candidates" info="case.candidates" subtitle="Partners with an open debt that the code matched on at least one signal. The model may only choose among these." bodyClass="">
      {e.candidates.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-muted">No partner with an open debt shares a signal with this payment.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-[760px]">
            <thead>
              <tr>
                <th className="w-14">ID</th>
                <th>Partner</th>
                {keys.map((k) => (
                  <th key={k}>{CANDIDATE_LABEL[k] ?? k.replace(/_/g, " ")}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {e.candidates.map((c) => (
                <CandidateRow key={c.id} c={c} keys={keys} chosen={c.id === e.assessment.candidate_id} currency={e.currency} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function Assessment({ e, run }: { e: ExceptionRecord; run: RunBundle }) {
  const a = e.assessment;
  const d = drafterOf(e, run);
  const cites = [...a.cited_facts, ...a.cited_evidence];
  return (
    <Section
      title="Assessment"
      info="case.assessment"
      subtitle={a.source === "rule" ? "Templated from the facts by a rule. No model involved." : a.source === "human" ? "The model could not settle this case, so a person drafts the decision. Its last answer is shown for context." : "Written by the model from the facts and evidence above, then validated by code."}
      right={<DrafterBadge drafter={d} label={drafterLabel(d, run)} />}
    >
      <div className="flex flex-col gap-4">
        {a.needs_human_reason ? (
          <Notice tone="amber" icon={<IconInfo size={15} />} title="Sent to a person">
            {a.needs_human_reason}
          </Notice>
        ) : null}
        <p className="text-[15px] leading-relaxed">
          <CitedText text={a.explanation} />
        </p>
        {cites.length ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
            <span>Cites</span>
            {cites.map((id) => (
              <CiteChip key={id} id={id} />
            ))}
            <span className="ml-1">· click an id to see the row</span>
          </div>
        ) : null}
        <dl className="grid gap-x-6 gap-y-3 border-t border-line pt-3 text-[13px] sm:grid-cols-2 xl:grid-cols-4">
          <div className="min-w-0 sm:col-span-2">
            <dt className="eyebrow">Category</dt>
            <dd className="mt-0.5 font-medium">
              {categoryLabel(a.category)} <span className="font-mono text-[12px] font-normal text-muted">{a.category}</span>
            </dd>
            <dd className="text-[12.5px] text-ink-2">{categoryDescription(e.kind, a.category)}</dd>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <dt className="eyebrow">Action</dt>
            <dd className="mt-0.5 font-medium">{actionLabel(a.action)}</dd>
            <dd className="font-mono text-[12px] text-muted">{a.action}</dd>
          </div>
          <div>
            <dt className="eyebrow">Confidence</dt>
            <dd className="num mt-0.5 font-medium">{a.confidence === null ? "n/a (rule)" : a.confidence.toFixed(2)}</dd>
          </div>
          <div>
            <dt className="eyebrow">Model</dt>
            <dd className="mt-0.5 font-medium">{a.model ? modelName(a.model) : "None"}</dd>
            {a.model ? <dd className="font-mono text-[11.5px] text-muted">{a.model}</dd> : null}
          </div>
          <div>
            <dt className="eyebrow">Source</dt>
            <dd className="mt-0.5 font-medium">{a.source === "ai" ? "AI, validated" : a.source === "human" ? "Person" : "Rule"}</dd>
          </div>
          {a.candidate_id ? (
            <div>
              <dt className="eyebrow">Partner chosen</dt>
              <dd className="mt-0.5">
                <CiteChip id={a.candidate_id} />
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
    </Section>
  );
}

/** The explanation of a stage, with the numbers the check rejected marked. */
function StageExplanation({ s }: { s: AiStage }) {
  const numbers = s.checks.find((c) => c.id === "numbers" && !c.ok);
  const bad = numbers?.detail ? numbers.detail.replace(/^not in the case data:\s*/, "").split(/,\s(?=[-−]?\d)/).filter(Boolean) : [];
  if (!s.explanation) return <p className="text-[13px] text-muted">No explanation returned.</p>;
  if (!bad.length)
    return (
      <p className="text-[13px] leading-relaxed text-ink-2">
        <CitedText text={s.explanation} />
      </p>
    );
  const escaped = bad.map((b) => b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = s.explanation.split(new RegExp(`(${escaped.join("|")})`));
  return (
    <p className="text-[13px] leading-relaxed text-ink-2">
      {parts.map((p, i) =>
        bad.includes(p) ? (
          <mark key={i} className="rounded bg-red-bg px-0.5 font-semibold text-red-fg ring-1 ring-red-line">
            {p}
          </mark>
        ) : (
          <CitedText key={i} text={p} />
        ),
      )}
    </p>
  );
}

function StageCard({ s, index, run }: { s: AiStage; index: number; run: RunBundle }) {
  const large = s.model === run.config.models.large;
  const failed = s.checks.filter((c) => !c.ok);
  const numbersFailed = s.checks.find((c) => c.id === "numbers" && !c.ok);
  return (
    <article className={`rounded-lg border ${s.valid ? "border-line" : "border-red-line"} bg-surface`}>
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
        <span className="text-[12px] font-semibold text-muted">Stage {index + 1}</span>
        <DrafterBadge drafter={large ? "large" : "small"} label={modelName(s.model)} />
        <span className="font-mono text-[11.5px] text-muted">{s.model}</span>
        <span className="ml-auto">
          {s.valid ? (
            <Badge tone="green">Valid · {s.checks.length} of {s.checks.length} checks</Badge>
          ) : (
            <Badge tone="red">
              Rejected · {failed.length} check{failed.length === 1 ? "" : "s"} failed
            </Badge>
          )}
        </span>
      </header>
      <div className="flex flex-col gap-3 px-3 py-3">
        {s.fault_injected ? (
          <Notice tone="blue" icon={<IconInfo size={15} />} title="Test fault injected">
            One number was altered before validation, to prove this check works.
          </Notice>
        ) : null}
        {numbersFailed ? (
          <div className="rounded-lg bg-red-bg px-3 py-2.5 text-red-fg ring-2 ring-inset ring-red-fg/60" role="status">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold">
              <IconAlert size={16} /> A number in this answer was not computed by the code
            </div>
            <div className="mt-1 font-mono text-[13px] font-semibold">{numbersFailed.detail ?? "not in the case data"}</div>
            <div className="mt-1 text-[12.5px]">The answer was rejected before anyone saw it.</div>
          </div>
        ) : null}
        <div className="grid gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-[auto_minmax(0,1fr)]">
          <span className="text-muted">Answer</span>
          <span>
            {s.category ? (
              <>
                <span className="font-medium">{categoryLabel(s.category)}</span> · {actionLabel(s.action)} · confidence <span className="num">{s.confidence.toFixed(2)}</span>
                {s.candidate_id ? (
                  <>
                    {" "}
                    · partner <CiteChip id={s.candidate_id} />
                  </>
                ) : null}
              </>
            ) : (
              <span className="text-muted">No usable answer</span>
            )}
          </span>
          <span className="text-muted">Said</span>
          <StageExplanation s={s} />
        </div>
        <ul className="grid gap-x-4 gap-y-1 text-[12.5px] md:grid-cols-2">
          {s.checks.map((c) => (
            <li key={c.id} className={`flex min-w-0 items-start gap-2 rounded px-1 py-0.5 ${c.ok ? "" : "bg-red-bg"}`}>
              <Ok ok={c.ok} />
              <span className="min-w-0">
                <span className={c.ok ? "text-ink-2" : "font-semibold text-red-fg"}>{c.label}</span>
                {c.detail ? <span className="block font-mono text-[12px] text-red-fg [overflow-wrap:anywhere]">{c.detail}</span> : null}
              </span>
            </li>
          ))}
        </ul>
        <dl className="num flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2 text-[12px] text-muted">
          <div className="flex gap-1">
            <dt>Tokens in</dt>
            <dd className="font-medium text-ink-2">{int(s.input_tokens)}</dd>
          </div>
          <div className="flex gap-1">
            <dt>out</dt>
            <dd className="font-medium text-ink-2">{int(s.output_tokens)}</dd>
          </div>
          <div className="flex gap-1">
            <dt>cached</dt>
            <dd className="font-medium text-ink-2">{int(s.cache_read_tokens)}</dd>
          </div>
          {s.cache_write_tokens ? (
            <div className="flex gap-1">
              <dt>cache written</dt>
              <dd className="font-medium text-ink-2">{int(s.cache_write_tokens)}</dd>
            </div>
          ) : null}
          <div className="flex gap-1">
            <dt>Latency</dt>
            <dd className="font-medium text-ink-2">{latency(s.latency_ms)}</dd>
          </div>
          <div className="flex gap-1">
            <dt>Cost</dt>
            <dd className="font-medium text-ink-2">{usd(s.cost_usd, 5)}</dd>
          </div>
          <div className="flex gap-1">
            <dt>Stop</dt>
            <dd className="font-mono text-ink-2">{s.stop_reason}</dd>
          </div>
        </dl>
      </div>
    </article>
  );
}

function Checks({ e, run }: { e: ExceptionRecord; run: RunBundle }) {
  const stages = e.assessment.stages;
  if (!stages.length)
    return (
      <Section title="Checks on the answer" info="case.checks" subtitle="Every model answer is validated by code before anyone sees it.">
        <p className="text-[13px] text-muted">Drafted by a rule from the computed facts, so there is no model answer to validate.</p>
      </Section>
    );
  const total = stages.reduce(
    (s, x) => ({ in: s.in + x.input_tokens, out: s.out + x.output_tokens, cached: s.cached + x.cache_read_tokens, ms: s.ms + x.latency_ms, usd: s.usd + x.cost_usd }),
    { in: 0, out: 0, cached: 0, ms: 0, usd: 0 },
  );
  return (
    <Section
      title="Checks on the answer"
      info="case.checks"
      subtitle="Each stage's answer is validated by code, including that every number in the explanation exists in the facts above."
      right={
        <span className="num text-[12px] text-muted">
          {stages.length} call{stages.length === 1 ? "" : "s"} · {int(total.in)} in · {int(total.out)} out · {int(total.cached)} cached · {latency(total.ms)} · {usd(total.usd, 5)}
        </span>
      }
    >
      <ol className="flex flex-col">
        {stages.map((s, i) => (
          <li key={i} className="flex flex-col">
            <StageCard s={s} index={i} run={run} />
            {s.escalation_reason ? (
              <div className="flex items-center gap-2 py-2 pl-4 text-[12.5px]">
                <IconArrowDown size={15} className="shrink-0 text-mark-large" />
                <span>
                  <span className="font-semibold">Sent on to {modelName(stages[i + 1]?.model ?? run.config.models.large)}:</span> <span className="text-ink-2">{s.escalation_reason}</span>
                </span>
              </div>
            ) : i < stages.length - 1 ? (
              <div className="h-3" />
            ) : null}
          </li>
        ))}
      </ol>
    </Section>
  );
}

function ModelInput({ e }: { e: ExceptionRecord }) {
  const tokens = [...new Set(e.model_input?.match(/\b(?:P|IBAN|SENDER|EMAIL|VAT)_[0-9a-f]{6}\b/g) ?? [])].slice(0, 2);
  return (
    <section className="card" aria-label="What the model received">
      <Disclosure
        info="case.prompt"
        buttonClass="px-4 py-3"
        summary={
          <span className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="text-[14.5px] font-semibold">What the model received</span>
            <span className="text-[12.5px] text-muted">{e.model_input ? `${int(e.model_input.length)} characters, after masking` : "Nothing: explained by a rule"}</span>
          </span>
        }
      >
        <div className="flex flex-col gap-3 border-t border-line px-4 py-3">
          <p className="text-[13px] text-ink-2">
            Names, IBANs, emails and partner ids are replaced by tokens
            {tokens.length ? (
              <>
                {" "}
                (here{" "}
                {tokens.map((t, i) => (
                  <span key={t}>
                    {i ? " and " : ""}
                    <span className="font-mono text-[12px]">{t}</span>
                  </span>
                ))}
                )
              </>
            ) : null}{" "}
            before anything leaves the system. The same partner always gets the same token within a run, so the model can still reason about who is who.
          </p>
          {e.model_input ? (
            <pre className="max-h-[520px] overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 font-mono text-[12px] leading-relaxed text-ink ring-1 ring-inset ring-line [overflow-wrap:anywhere]">{e.model_input}</pre>
          ) : (
            <p className="text-[13px] text-muted">This case was explained by a rule and was never sent to a model.</p>
          )}
        </div>
      </Disclosure>
    </section>
  );
}

function CaseHeader({ e, run }: { e: ExceptionRecord; run: RunBundle }) {
  const { review } = useStore();
  const locked = isLocked(e, review);
  const d = drafterOf(e, run);
  const done = review.items[e.id]?.status === "approved";
  return (
    <div className="card p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
        <span className="font-mono font-semibold text-ink-2">{e.id}</span>
        <span>·</span>
        <span>{e.kind_label}</span>
        <span className="font-mono text-[11.5px]">({e.kind})</span>
        <InfoButton id="case.page" className="ml-auto" />
      </div>
      <h1 className="mt-1 text-[20px] font-semibold leading-snug tracking-tight [overflow-wrap:anywhere] md:text-[22px]">{e.title}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <TierBadge tier={e.tier} long done={done} />
        <Badge tone="grey" title={MARKET_NAME[e.market]}>
          {e.market} · {MARKET_NAME[e.market]}
        </Badge>
        <Badge tone="grey">{lineName(e.line)}</Badge>
        {locked ? (
          <Badge tone="grey">
            <IconLock size={12} /> Locked until Rides is signed off
          </Badge>
        ) : null}
        {e.flags.map((f) => {
          const info = flagInfo(f);
          return (
            <Badge key={f} tone={info.tone} size="md">
              {info.tone === "red" ? <IconAlert size={13} /> : null}
              {info.label}
            </Badge>
          );
        })}
      </div>

      <dl className="mt-4 grid gap-x-6 gap-y-3 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="eyebrow">Amount</dt>
          <dd className="num mt-0.5 text-[18px] font-semibold">{money(e.amount, e.currency)}</dd>
          {e.currency !== "EUR" ? <dd className="num text-[12.5px] text-muted">{money(e.amount_eur, "EUR")} equivalent</dd> : null}
        </div>
        <div>
          <dt className="eyebrow">Effect on the tie-out</dt>
          <dd className="num mt-0.5 text-[15px] font-medium">{money(e.ledger_impact, e.currency, { sign: true })}</dd>
          <dd className="text-[12.5px] text-muted">account 2100, ledger minus payouts system</dd>
        </div>
        <div className="min-w-0">
          <dt className="eyebrow">{e.payee_name ? "Partner" : "Reference"}</dt>
          <dd className="mt-0.5 font-medium [overflow-wrap:anywhere]">{e.payee_name ?? e.key}</dd>
          <dd className="font-mono text-[11.5px] text-muted [overflow-wrap:anywhere]">{e.payee_name ? `${e.payee_id ?? ""} · ${e.payee_ref ?? ""} · ${e.key}` : e.kind}</dd>
        </div>
        <div className="min-w-0">
          <dt className="eyebrow">Drafted answer</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-1.5">
            <DrafterBadge drafter={d} label={drafterLabel(d, run)} />
            <span className="font-medium">{categoryLabel(e.assessment.category)}</span>
          </dd>
          <dd className="text-[12.5px] text-ink-2">{actionLabel(e.assessment.action)}</dd>
        </div>
      </dl>

      <div className="mt-4 flex items-start gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[13px]">
        <span className="shrink-0 font-semibold">Tier {e.tier}</span>
        <span className="text-ink-2">{e.tier_reason}</span>
      </div>
      <button
        type="button"
        className={`${btn.secondary} mt-3 w-full lg:hidden`}
        onClick={() => document.getElementById("case-decision")?.scrollIntoView({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}
      >
        <IconArrowDown size={14} /> Go to the decision
      </button>
    </div>
  );
}

export function CasePage({ id }: { id: string }) {
  const { byId, run } = useStore();
  const e = byId.get(id);

  const labels = useMemo(() => {
    const m = new Map<string, string>();
    if (!e) return m;
    for (const f of e.facts) m.set(f.id, `${f.label}: ${f.display}`);
    for (const r of e.evidence) m.set(r.id, r.title);
    for (const u of e.untrusted) m.set(u.id, `Text from outside Finance (${u.source})`);
    for (const c of e.candidates) m.set(c.id, `Candidate ${c.payee_name}`);
    return m;
  }, [e]);

  if (!e) {
    return (
      <div className="card p-6">
        <h1 className="text-lg font-semibold">No exception {id} in this run</h1>
        <p className="mt-1 text-muted">
          <a className="text-accent underline" href="#/queue">
            Back to the queue
          </a>
        </p>
      </div>
    );
  }

  return (
    <CiteProvider labels={labels}>
      <div className="flex flex-col gap-4">
        <a href="#/queue" className="inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-accent hover:underline">
          <IconArrowLeft size={14} /> Queue
        </a>
        <CaseHeader e={e} run={run} />
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_440px]">
          <div className="flex min-w-0 flex-col gap-4">
            <FactsTable e={e} />
            <EvidenceList e={e} />
            <UntrustedList e={e} />
            <Candidates e={e} />
            <Assessment e={e} run={run} />
            <Checks e={e} run={run} />
            <ModelInput e={e} />
          </div>
          <div id="case-decision" className="flex min-w-0 scroll-mt-4 flex-col gap-4">
            <DecisionPanel e={e} />
            {AI_KINDS.has(e.kind) && e.assessment.stages.length ? <CorrectionPanel e={e} /> : null}
            <HistoryPanel e={e} />
          </div>
        </div>
      </div>
    </CiteProvider>
  );
}
