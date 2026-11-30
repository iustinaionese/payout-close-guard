// Citation chips: ids like F1, E2, U1, C1 point at rows of the case. Clicking one
// highlights the row and scrolls it into view.

import { Fragment, createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

interface CiteCtx {
  active: string | null;
  labels: Map<string, string>;
  cite: (id: string) => void;
}

const Ctx = createContext<CiteCtx>({ active: null, labels: new Map(), cite: () => {} });

export function CiteProvider({ labels, children }: { labels: Map<string, string>; children: ReactNode }) {
  const [active, setActive] = useState<string | null>(null);
  const cite = useCallback((id: string) => {
    setActive((cur) => (cur === id ? null : id));
    window.requestAnimationFrame(() => {
      const el = document.querySelector(`[data-ref="${id}"]`);
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    });
  }, []);
  const value = useMemo(() => ({ active, labels, cite }), [active, labels, cite]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useCite = () => useContext(Ctx);

/** Props that make an element a citation target. */
export function useRefTarget(id: string): { "data-ref": string; className: string } {
  const { active } = useCite();
  return { "data-ref": id, className: active === id ? "ref-active" : "" };
}

const KIND_STYLE: Record<string, string> = {
  F: "bg-blue-bg text-blue-fg ring-blue-line",
  E: "bg-grey-bg text-grey-fg ring-grey-line",
  U: "bg-amber-bg text-amber-fg ring-amber-line [border-style:dashed]",
  C: "bg-violet-bg text-violet-fg ring-violet-line",
};

export function CiteChip({ id }: { id: string }) {
  const { active, labels, cite } = useCite();
  const known = labels.has(id);
  const on = active === id;
  if (!known) return <span className="font-mono text-[12px]">{id}</span>;
  return (
    <button
      type="button"
      onClick={() => cite(id)}
      aria-pressed={on}
      title={`${id}: ${labels.get(id)}`}
      aria-label={`${id}: ${labels.get(id)}. Show it in the case.`}
      className={`mx-px inline-flex items-center rounded px-1 align-baseline font-mono text-[11.5px] font-semibold leading-[1.45] ring-1 ring-inset hover:brightness-95 ${KIND_STYLE[id.charAt(0)] ?? KIND_STYLE.E} ${on ? "outline-2 outline-offset-1 outline-amber-fg" : ""}`}
    >
      {id}
    </button>
  );
}

/** Text with the ids it mentions turned into chips. */
export function CitedText({ text }: { text: string }) {
  const { labels } = useCite();
  const parts = text.split(/\b([FEUC]\d{1,2})\b/);
  return (
    <>
      {parts.map((p, i) => (i % 2 === 1 && labels.has(p) ? <CiteChip key={i} id={p} /> : <Fragment key={i}>{p}</Fragment>))}
    </>
  );
}
