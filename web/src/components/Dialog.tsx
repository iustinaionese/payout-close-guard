// A modal dialog on the native <dialog> element: the browser keeps focus inside it,
// Escape closes it and the page behind it cannot be clicked. No window.confirm, which
// would block the page and cannot ask for a reason.

import { useEffect, useId, useRef, type ReactNode } from "react";

export function Dialog({ open, title, onClose, children, footer }: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} className="m-auto w-[min(540px,calc(100vw-32px))] max-w-none rounded-xl bg-surface p-0 text-ink shadow-xl ring-1 ring-line backdrop:bg-black/45">
      {open ? (
        <div className="flex flex-col gap-3 p-5">
          <h2 id={titleId} className="text-[16px] font-semibold leading-snug">
            {title}
          </h2>
          {children}
          {footer ? <div className="mt-1 flex flex-wrap justify-end gap-2">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}
