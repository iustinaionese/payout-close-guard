// Shared building blocks: badges, cards, disclosures, check marks.

import { useId, useState, type ReactNode } from "react";
import type { DefinitionId, ItemState, Tier } from "../lib/domain";
import type { Drafter, StatusKey } from "../lib/labels";
import { IconCheck, IconChevron, IconCross, IconLock } from "./icons";
import { InfoButton } from "./Info";

export type Tone = "grey" | "blue" | "violet" | "orange" | "amber" | "red" | "green" | "accent";

const TONE: Record<Tone, string> = {
  grey: "bg-grey-bg text-grey-fg ring-grey-line",
  blue: "bg-blue-bg text-blue-fg ring-blue-line",
  violet: "bg-violet-bg text-violet-fg ring-violet-line",
  orange: "bg-orange-bg text-orange-fg ring-orange-line",
  amber: "bg-amber-bg text-amber-fg ring-amber-line",
  red: "bg-red-bg text-red-fg ring-red-line",
  green: "bg-green-bg text-green-fg ring-green-line",
  accent: "bg-accent-soft text-accent ring-accent/30",
};

export function Badge({ tone = "grey", children, title, className = "", size = "sm" }: { tone?: Tone; children: ReactNode; title?: string; className?: string; size?: "sm" | "md" }) {
  const pad = size === "md" ? "px-2 py-0.5 text-[12.5px]" : "px-1.5 py-px text-[11.5px]";
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md font-medium ring-1 ring-inset ${pad} ${TONE[tone]} ${className}`}>
      {children}
    </span>
  );
}

export const DRAFTER_TONE: Record<Drafter, Tone> = { rule: "grey", small: "blue", large: "violet", person: "orange" };

export function DrafterBadge({ drafter, label }: { drafter: Drafter; label: string }) {
  return (
    <Badge tone={DRAFTER_TONE[drafter]} title={`Drafted by: ${label}`}>
      <span className={`inline-block size-1.5 rounded-full ${MARK_BG[drafter]}`} aria-hidden="true" />
      {label}
    </Badge>
  );
}

export const MARK_BG: Record<Drafter, string> = { rule: "bg-mark-rule", small: "bg-mark-small", large: "bg-mark-large", person: "bg-mark-person" };

export function TierBadge({ tier, done = false, long = false }: { tier: Tier; done?: boolean; long?: boolean }) {
  if (done) return <Badge tone="green">{long ? `Tier ${tier}, done` : `${tier} · done`}</Badge>;
  const tone: Tone = tier === "C" ? "red" : tier === "B" ? "amber" : "grey";
  const who = tier === "C" ? "Controller" : tier === "B" ? "Finance lead" : "No action";
  return (
    <Badge tone={tone} title={`Tier ${tier}: ${who}`}>
      {long ? `Tier ${tier} · ${who}` : `${tier} · ${who}`}
    </Badge>
  );
}

export function StatusBadge({ status, item, required }: { status: StatusKey; item?: ItemState; required: number }) {
  switch (status) {
    case "locked":
      return (
        <Badge tone="grey" title="Delivery opens after Rides is signed off">
          <IconLock size={12} /> Locked
        </Badge>
      );
    case "approved":
      return (
        <Badge tone="green">
          <IconCheck size={12} /> Approved
        </Badge>
      );
    case "proposed":
      return (
        <Badge tone="blue">
          Proposed · {item?.approvals.length ?? 0}/{required}
        </Badge>
      );
    case "rejected":
      return <Badge tone="red">Rejected</Badge>;
    case "corrected":
      return <Badge tone="violet">Corrected</Badge>;
    default:
      return <Badge tone="grey">To propose</Badge>;
  }
}

/** A pass or fail mark. Labelled with aria-label rather than hidden text, so nothing is positioned outside scroll containers. */
export function Ok({ ok, size = 14 }: { ok: boolean; size?: number }) {
  return ok ? (
    <span role="img" aria-label="passed" className="inline-flex shrink-0 items-center justify-center rounded-full bg-green-bg p-0.5 text-green-fg ring-1 ring-inset ring-green-line">
      <IconCheck size={size - 4} strokeWidth={2.2} />
    </span>
  ) : (
    <span role="img" aria-label="failed" className="inline-flex shrink-0 items-center justify-center rounded-full bg-red-bg p-0.5 text-red-fg ring-1 ring-inset ring-red-line">
      <IconCross size={size - 4} strokeWidth={2.2} />
    </span>
  );
}

export function Card({ children, className = "", as: Tag = "section", ...rest }: { children: ReactNode; className?: string; as?: "section" | "div" | "article"; "aria-labelledby"?: string; id?: string }) {
  return (
    <Tag className={`card ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

/** A titled card section; the title is a real heading so the page outline reads well. `info` adds the "i" with its definition. */
export function Section({ title, subtitle, right, children, className = "", bodyClass = "p-4", level = 2, info }: { title: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; level?: 2 | 3; info?: DefinitionId }) {
  const id = useId();
  const H = level === 2 ? "h2" : "h3";
  return (
    <section aria-labelledby={id} className={`card min-w-0 ${className}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex items-center gap-1.5">
            <H id={id} className="text-[14.5px] font-semibold leading-snug">
              {title}
            </H>
            {info ? <InfoButton id={info} /> : null}
          </div>
          {subtitle ? <p className="mt-0.5 text-[12.5px] text-muted">{subtitle}</p> : null}
        </div>
        {right ? <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{right}</div> : null}
      </header>
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/** A disclosure with a real button; content is rendered only when open. `info` puts the "i" beside the button, not inside it. */
export function Disclosure({ summary, children, defaultOpen = false, className = "", buttonClass = "", info }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string; buttonClass?: string; info?: DefinitionId }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const toggle = (
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className={`flex w-full items-center gap-2 text-left ${buttonClass}`}>
      <IconChevron size={14} className={`shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
      <span className="min-w-0 flex-1">{summary}</span>
    </button>
  );
  return (
    <div className={className}>
      {info ? (
        <div className="flex items-center gap-1 pr-3">
          <div className="min-w-0 flex-1">{toggle}</div>
          <InfoButton id={info} />
        </div>
      ) : (
        toggle
      )}
      <div id={id} hidden={!open}>
        {open ? children : null}
      </div>
    </div>
  );
}

export function Stat({ label, value, sub, children, info }: { label: string; value: ReactNode; sub?: ReactNode; children?: ReactNode; info?: DefinitionId }) {
  return (
    <div className="card flex min-w-0 flex-col gap-1 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[12.5px] font-medium text-muted">{label}</div>
        {info ? <InfoButton id={info} className="-my-1 -mr-1" /> : null}
      </div>
      <div className="text-[26px] font-semibold leading-tight tracking-tight">{value}</div>
      {sub ? <div className="text-[12.5px] text-ink-2">{sub}</div> : null}
      {children}
    </div>
  );
}

/** A page title with its "i". */
export function PageTitle({ children, info }: { children: ReactNode; info: DefinitionId }) {
  return (
    <div className="flex items-center gap-2">
      <h1 className="text-[22px] font-semibold tracking-tight">{children}</h1>
      <InfoButton id={info} />
    </div>
  );
}

export function Mono({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`font-mono text-[12.5px] ${className}`}>{children}</span>;
}

export function Notice({ tone, title, children, icon }: { tone: "amber" | "red" | "green" | "blue" | "grey"; title?: ReactNode; children?: ReactNode; icon?: ReactNode }) {
  const cls = { amber: "bg-amber-bg text-amber-fg ring-amber-line", red: "bg-red-bg text-red-fg ring-red-line", green: "bg-green-bg text-green-fg ring-green-line", blue: "bg-blue-bg text-blue-fg ring-blue-line", grey: "bg-grey-bg text-grey-fg ring-grey-line" }[tone];
  return (
    <div className={`flex gap-2.5 rounded-lg px-3 py-2.5 ring-1 ring-inset ${cls}`}>
      {icon ? <span className="mt-0.5 shrink-0">{icon}</span> : null}
      <div className="min-w-0 text-[13px] leading-snug">
        {title ? <div className="font-semibold">{title}</div> : null}
        {children ? <div className={title ? "mt-0.5" : ""}>{children}</div> : null}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, className = "" }: { value: T; options: { value: T; label: ReactNode; disabled?: boolean }[]; onChange: (v: T) => void; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`inline-flex flex-wrap gap-0.5 rounded-lg bg-surface-2 p-0.5 ring-1 ring-inset ring-line ${className}`}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={`rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50 ${on ? "bg-surface text-ink shadow-card ring-1 ring-line" : "text-muted hover:text-ink"}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <div className="font-medium">{title}</div>
      {children ? <div className="mx-auto mt-1 max-w-md text-[13px] text-muted">{children}</div> : null}
    </div>
  );
}

export const btn = {
  primary: "inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[13px] font-semibold text-accent-ink shadow-card hover:opacity-90 disabled:opacity-50",
  secondary: "inline-flex items-center justify-center gap-1.5 rounded-md bg-surface px-3 py-1.5 text-[13px] font-medium text-ink ring-1 ring-inset ring-line-strong hover:bg-surface-2 disabled:opacity-50",
  danger: "inline-flex items-center justify-center gap-1.5 rounded-md bg-surface px-3 py-1.5 text-[13px] font-medium text-red-fg ring-1 ring-inset ring-red-line hover:bg-red-bg disabled:opacity-50",
  approve: "inline-flex items-center justify-center gap-1.5 rounded-md bg-green-fg px-3 py-1.5 text-[13px] font-semibold text-surface shadow-card hover:opacity-90 disabled:opacity-50",
  ghost: "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[13px] font-medium text-accent hover:underline",
};
