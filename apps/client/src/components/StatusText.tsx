import { Fragment, useEffect, useRef, useState } from "react";
import type { LibraryStatus } from "@dnd/engine";
import { useLibrary } from "./LibraryDialog";
import { StatusMods } from "./statusParts";

/** Название эффекта кнопкой: по нажатию — что он делает. */
function StatusLink({ status }: { status: LibraryStatus }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [open]);
  return (
    <span className="status-link-wrap" ref={root}>
      <button type="button" className="status-link" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{status.name}</button>
      {open && <span className="status-popover" role="dialog" aria-label={status.name}>
        <b>{status.name}</b>
        {status.description && <span className="small">{status.description}</span>}
        <StatusMods s={status} />
        {status.duration > 0 && <span className="muted small">Держится {status.duration} ход.</span>}
      </span>}
    </span>
  );
}

/** Текст, в котором названия эффектов из библиотеки в «ёлочках» можно нажать и прочитать. */
export function StatusText({ text, className }: { text: string; className?: string }) {
  const statuses = useLibrary("statuses");
  const parts = text.split(/(«[^»]+»)/);
  return (
    <span className={className}>
      {parts.map((part, index) => {
        const name = part.startsWith("«") ? part.slice(1, -1) : undefined;
        const status = name ? statuses.find((entry) => entry.name === name) : undefined;
        return status ? <Fragment key={index}>«<StatusLink status={status} />»</Fragment> : <Fragment key={index}>{part}</Fragment>;
      })}
    </span>
  );
}
