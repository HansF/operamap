import { useEffect, useRef } from "react";

export interface LogEntry {
  id: string;
  at: number;
  stamp: string;
  title: string;
  sub: string;
  color: string;
  tag?: string;
}

const WINDOW = 150;

/** Chronological log kept in step with the clock; the latest entry stays in view. */
export function EventLog({ entries, t, onPick }: { entries: LogEntry[]; t: number; onPick: (e: LogEntry) => void }) {
  const list = useRef<HTMLOListElement>(null);
  let latest = -1;
  while (latest + 1 < entries.length && entries[latest + 1].at <= t) latest++;
  const from = Math.max(0, Math.min(latest - WINDOW / 2, entries.length - WINDOW));
  const shown = entries.slice(from, from + WINDOW);

  useEffect(() => {
    const box = list.current;
    if (!box) return;
    const el = box.querySelector<HTMLElement>("[data-latest]");
    box.scrollTop = el ? el.offsetTop - box.clientHeight / 2 : 0;
  }, [latest, entries]);

  return (
    <ol className="log scroll" ref={list}>
      {shown.map((e, i) => {
        const index = from + i;
        return (
          <li key={e.id} className={index > latest ? "future" : ""} data-latest={index === latest || undefined}>
            <button type="button" onClick={() => onPick(e)} aria-current={index === latest ? "step" : undefined}>
              <span className="mono stamp">{e.stamp}</span>
              <span className="dot" style={{ background: e.color }} aria-hidden="true" />
              <span className="body">
                <strong>{e.title}</strong>
                <small>{e.sub}</small>
              </span>
              {e.tag && <span className="tag">{e.tag}</span>}
            </button>
          </li>
        );
      })}
      {!entries.length && <li className="empty">No events recorded.</li>}
    </ol>
  );
}
