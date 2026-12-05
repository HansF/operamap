import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useData } from "../lib/data";
import { fmt } from "../lib/util";

export type Place = { kind: "theater"; id: string } | { kind: "city"; city: string };

interface Row {
  year: number;
  title: string;
  note: string;
}

export default function TheaterDrawer({ place, onClose, onPlace }: { place: Place; onClose: () => void; onPlace: (p: Place) => void }) {
  const theaters = useData("theaters").data;
  const works = useData("diffusion_works").data;
  const librettos = useData("diffusion_librettos").data;
  const network = useData("singer_network").data;
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const theater = place.kind === "theater" ? theaters?.find((t) => t.theater_id === place.id) : undefined;
  const here = (e: { theater_id: string; city: string }) =>
    place.kind === "theater" ? e.theater_id === place.id : e.city === place.city;

  const stagings: Row[] = (works ?? [])
    .flatMap((w) => w.events.filter(here).map((e) => ({ year: e.year, title: w.title, note: `${w.composer}${e.is_premiere ? " · premiere" : ""} · ${e.theater_name}` })))
    .sort((a, b) => a.year - b.year);
  const settings: Row[] = (librettos ?? [])
    .flatMap((l) => l.settings.filter(here).map((s) => ({ year: s.year, title: l.title, note: `set by ${s.composer} · text by ${l.librettist}` })))
    .sort((a, b) => a.year - b.year);
  const singers: Row[] = (network?.nodes ?? [])
    .filter((n) => n.role === "singer")
    .flatMap((n) => n.itinerary.filter(here).map((s) => ({ year: s.year, title: n.name, note: `${s.character_name ? `${s.character_name} in ` : ""}${s.work_title} · ${s.composer}` })))
    .sort((a, b) => a.year - b.year);
  const houses = place.kind === "city" ? (theaters ?? []).filter((t) => t.city === place.city) : [];

  const title = place.kind === "city" ? place.city : (theater?.name ?? "Theatre");
  const sections: [string, Row[]][] = [["Documented stagings", stagings], ["Libretto settings", settings], ["Singers on this stage", singers]];

  return (
    <aside className="drawer" aria-label={`Theatre inspector: ${title}`}>
      <header>
        <div>
          <p className="eyebrow">{place.kind === "city" ? "City" : "Theatre"} inspector</p>
          <h2>{title}</h2>
          {theater && <p className="muted">{theater.city}, {theater.country}</p>}
        </div>
        <button type="button" ref={close} className="icon-btn" onClick={onClose} aria-label="Close inspector"><X size={16} /></button>
      </header>
      <div className="scroll drawer-body">
        {theater && (
          <dl className="facts">
            <div><dt>Opened</dt><dd>{theater.opened_year ?? "unknown"}</dd></div>
            <div><dt>Events</dt><dd>{fmt.format(theater.event_count)}</dd></div>
            <div><dt>Position</dt><dd>{theater.lat.toFixed(3)}, {theater.lon.toFixed(3)}</dd></div>
          </dl>
        )}
        {theater && (
          <button type="button" className="text-btn" onClick={() => onPlace({ kind: "city", city: theater.city })}>
            All of {theater.city}
          </button>
        )}
        {houses.length > 0 && (
          <section>
            <h3>Houses <span className="mono">{houses.length}</span></h3>
            <ul className="rows">
              {houses.slice(0, 60).map((t) => (
                <li key={t.theater_id}>
                  <button type="button" onClick={() => onPlace({ kind: "theater", id: t.theater_id })}>
                    <span className="mono year">{t.opened_year ?? "—"}</span>
                    <span><strong>{t.name}</strong><small>{fmt.format(t.event_count)} events</small></span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {sections.map(([heading, rows]) => (
          <section key={heading}>
            <h3>{heading} <span className="mono">{rows.length}</span></h3>
            {rows.length ? (
              <ul className="rows">
                {rows.slice(0, 120).map((r, i) => (
                  <li key={i}>
                    <span className="mono year">{r.year}</span>
                    <span><strong>{r.title}</strong><small>{r.note}</small></span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">None in the loaded slices.</p>
            )}
            {rows.length > 120 && <p className="muted mono">+{rows.length - 120} more</p>}
          </section>
        ))}
      </div>
    </aside>
  );
}
