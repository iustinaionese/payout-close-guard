// The "i" next to a page, a section or a number: a click opens a short panel with
// what it shows, how it is calculated, why it is there and where the code lives.
// Texts come from src/shared/definitions.ts. The panel is portalled to <body>, so
// cards that clip their content cannot cut it off, and only one is open at a time.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DEFINITIONS, type DefinitionId } from "../lib/domain";
import { IconInfo } from "./icons";

const OPEN_EVENT = "pcg:info-open";
const REPO = "https://github.com/iustinaionese/payout-close-guard/blob/main/";
const MARGIN = 12;
const MAX_WIDTH = 400;

/** The visible page width, without a scrollbar, so the panel never slides under it. */
const viewport = () => ({ w: document.documentElement.clientWidth, h: document.documentElement.clientHeight });
const panelWidth = () => Math.min(MAX_WIDTH, viewport().w - 2 * MARGIN);

export function InfoButton({ id, className = "" }: { id: DefinitionId; className?: string }) {
  const d = DEFINITIONS[id];
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const place = useCallback(() => {
    const b = button.current?.getBoundingClientRect();
    const p = panel.current;
    if (!b || !p) return;
    const { w: vw, h: vh } = viewport();
    const width = panelWidth();
    p.style.width = `${width}px`; // set before measuring, so the height is the wrapped one
    const height = p.offsetHeight;
    const left = Math.max(MARGIN, Math.min(b.left - 8, vw - width - MARGIN));
    const below = b.bottom + 6;
    const above = b.top - height - 6;
    const top = below + height > vh - MARGIN && above > MARGIN ? above : below;
    setPos({ top, left, width });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
    else setPos(null);
  }, [open, place]);

  // Another "i" opened: close this one.
  useEffect(() => {
    const onOther = (ev: Event) => {
      if ((ev as CustomEvent<string>).detail !== panelId) setOpen(false);
    };
    window.addEventListener(OPEN_EVENT, onOther);
    return () => window.removeEventListener(OPEN_EVENT, onOther);
  }, [panelId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || button.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  const toggle = () => {
    const next = !open;
    if (next) window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: panelId }));
    setOpen(next);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-label={`What this is: ${d.title}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full align-middle text-muted transition-colors hover:bg-surface-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${open ? "bg-accent-soft text-accent" : ""} ${className}`}
      >
        <IconInfo size={15} />
      </button>
      {open
        ? createPortal(
            <div
              ref={panel}
              id={panelId}
              role="dialog"
              aria-label={d.title}
              className="fixed z-50 rounded-lg bg-surface p-3.5 text-left text-ink shadow-lg ring-1 ring-line-strong"
              style={pos ? { top: pos.top, left: pos.left, width: pos.width } : { top: 0, left: 0, width: panelWidth(), visibility: "hidden" }}
            >
              <div className="text-[13.5px] font-semibold leading-snug">{d.title}</div>
              <dl className="mt-2 flex flex-col gap-2 text-[12.5px] leading-snug">
                <div>
                  <dt className="eyebrow">What it shows</dt>
                  <dd className="mt-0.5 text-ink-2">{d.what}</dd>
                </div>
                <div>
                  <dt className="eyebrow">How it is calculated</dt>
                  <dd className="mt-0.5 text-ink-2">{d.how}</dd>
                </div>
                <div>
                  <dt className="eyebrow">Why it is here</dt>
                  <dd className="mt-0.5 text-ink-2">{d.why}</dd>
                </div>
              </dl>
              <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-t border-line pt-2 text-[11.5px] text-muted">
                <span>Code:</span>
                {d.source.map((s) => (
                  <a key={s} href={`${REPO}${s}`} target="_blank" rel="noreferrer" className="font-mono text-accent hover:underline [overflow-wrap:anywhere]">
                    {s}
                  </a>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
