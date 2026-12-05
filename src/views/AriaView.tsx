import { ExternalLink, Play, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SearchBox, Status } from "../components/Common";
import { useData } from "../lib/data";
import * as player from "../lib/player";
import { fmt, matches, voiceColor } from "../lib/util";
import { engrave, paeDocument, type Engraving, type Note } from "../lib/verovio";
import type { AriaIncipit } from "../types/opera";

const PAGE = 24;
const unique = <T,>(list: T[]) => [...new Set(list)];

export default function AriaView() {
  const { data, error } = useData("aria_incipits");
  const [filters, setFilters] = useState({ city: "", decade: "", voice: "", query: "" });
  const [limit, setLimit] = useState(PAGE);
  const [bpm, setBpm] = useState(88);
  const [playing, setPlaying] = useState<string | null>(null);

  useEffect(() => () => player.stop(), []);

  const toggle = useCallback(
    (key: string, notes: Note[], onNote: (id: string) => void) => {
      if (playing === key) {
        player.stop();
        setPlaying(null);
        return;
      }
      setPlaying(key);
      player.play(notes, bpm, onNote, () => setPlaying(null)).catch(() => setPlaying(null));
    },
    [playing, bpm],
  );

  const keyed = useMemo(() => (data ?? []).map((aria, i) => ({ aria, key: `${aria.rism_id}#${i}` })), [data]);
  const options = useMemo(
    () => ({
      city: unique((data ?? []).map((a) => a.city).filter(Boolean)).sort(),
      decade: unique((data ?? []).map((a) => a.decade)).sort((a, b) => a - b).map(String),
      voice: unique((data ?? []).map((a) => a.voice_type).filter(Boolean)).sort(),
    }),
    [data],
  );
  const results = keyed.filter(
    ({ aria: a }) =>
      (!filters.city || a.city === filters.city) &&
      (!filters.decade || String(a.decade) === filters.decade) &&
      (!filters.voice || a.voice_type === filters.voice) &&
      matches(filters.query, a.title, a.composer, a.opera_title, a.character),
  );

  const update = (patch: Partial<typeof filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setLimit(PAGE);
  };

  // A card that is filtered away must not keep singing.
  const audible = playing !== null && results.slice(0, limit).some((r) => r.key === playing);
  useEffect(() => {
    if (playing && !audible) {
      player.stop();
      setPlaying(null);
    }
  }, [playing, audible]);

  if (!data) return <section className="view"><Status error={error} what="incipit cabinets" /></section>;

  const select = (name: "city" | "decade" | "voice", label: string, all: string) => (
    <label className="field">
      <span>{label}</span>
      <select value={filters[name]} onChange={(e) => update({ [name]: e.target.value })}>
        <option value="">{all}</option>
        {options[name].map((o) => <option key={o} value={o}>{name === "decade" ? `${o}s` : o}</option>)}
      </select>
    </label>
  );
  const current = keyed.find((r) => r.key === playing)?.aria;

  return (
    <section className="view wall-view" aria-label="Aria incipit wall">
      <div className="wall-bar">
        {select("city", "City", "All cities")}
        {select("decade", "Decade", "All decades")}
        {select("voice", "Voice type", "All voices")}
        <SearchBox value={filters.query} onChange={(query) => update({ query })} label="Search aria, opera, composer, role" />
        <label className="field tempo">
          <span>Tempo <b className="mono">{bpm} BPM</b></span>
          <input type="range" min={40} max={200} step={1} value={bpm}
            style={{ "--fill": `${((bpm - 40) / 160) * 100}%` } as React.CSSProperties}
            onChange={(e) => {
              const v = Number(e.target.value);
              setBpm(v);
              player.setTempo(v);
            }} />
        </label>
        <p className="now mono" role="status">
          {current ? <><span className="eq" aria-hidden="true"><i /><i /><i /></span>Now sounding: {current.title}</> : `${fmt.format(results.length)} of ${fmt.format(data.length)} incipits`}
        </p>
      </div>
      <div className="wall scroll">
        {results.length ? (
          <ul>
            {results.slice(0, limit).map(({ aria, key }) => (
              <AriaCard key={key} aria={aria} active={playing === key} onToggle={(notes, onNote) => toggle(key, notes, onNote)} />
            ))}
          </ul>
        ) : (
          <p className="status">No incipit matches these filters.</p>
        )}
        {results.length > limit && (
          <button type="button" className="text-btn more" onClick={() => setLimit((l) => l + PAGE)}>
            Show {Math.min(PAGE, results.length - limit)} more of {fmt.format(results.length - limit)}
          </button>
        )}
      </div>
    </section>
  );
}

function AriaCard({ aria, active, onToggle }: { aria: AriaIncipit; active: boolean; onToggle: (notes: Note[], onNote: (id: string) => void) => void }) {
  const card = useRef<HTMLLIElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [score, setScore] = useState<Engraving | null>(null);

  // Engrave only as cards approach the viewport.
  useEffect(() => {
    let live = true;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        engrave(aria).then((r) => live && setScore(r));
      },
      { rootMargin: "400px" },
    );
    io.observe(card.current!);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [aria]);

  // Set once per score, so note highlighting survives re-renders.
  const markup = useMemo(() => (score?.ok ? { __html: score.svg } : null), [score]);

  const light = (id: string | null) => {
    const root = sheet.current;
    if (!root) return;
    root.querySelectorAll(".sounding").forEach((n) => n.classList.remove("sounding"));
    if (id) root.querySelector(`#${CSS.escape(id)}`)?.classList.add("sounding");
  };
  useEffect(() => {
    if (!active) light(null);
  }, [active]);

  const playable = score?.ok && score.notes.length > 0;
  const link = /^https?:\/\//i.test(aria.source_url ?? "") ? aria.source_url : null;

  return (
    <li ref={card} className={`aria${active ? " active" : ""}`}>
      <article>
        <header>
          <div>
            <p className="eyebrow"><i className="swatch" style={{ background: voiceColor(aria.voice_type) }} />{aria.voice_type} · {aria.city} · {aria.year ?? `${aria.decade}s`}</p>
            <h2>{aria.title}</h2>
            <p className="muted"><em>{aria.opera_title}</em> — {aria.composer}{aria.character ? ` · ${aria.character}` : ""}</p>
          </div>
          <button type="button" className="play-btn" disabled={!playable}
            aria-label={`${active ? "Stop" : "Play"} ${aria.title}`}
            onClick={() => score?.ok && onToggle(score.notes, light)}>
            {active ? <Square size={15} /> : <Play size={17} />}
          </button>
        </header>
        {markup ? (
          <div className="sheet" ref={sheet} role="img" aria-label={`Opening bars of ${aria.title}`} dangerouslySetInnerHTML={markup} />
        ) : score && !score.ok ? (
          <div className="sheet fallback">
            <p>{score.reason}</p>
            <pre tabIndex={0}><code>{paeDocument(aria)}</code></pre>
          </div>
        ) : (
          <div className="sheet pending" role="status"><span className="spinner" aria-hidden="true" />Engraving…</div>
        )}
        <footer className="mono">
          <span>{aria.scoring ?? "scoring unknown"}</span>
          <details>
            <summary>PAE</summary>
            <pre><code>{paeDocument(aria)}</code></pre>
          </details>
          {link ? <a href={link} target="_blank" rel="noreferrer">RISM {aria.rism_id} <ExternalLink size={11} aria-hidden="true" /></a> : <span>RISM {aria.rism_id}</span>}
        </footer>
      </article>
    </li>
  );
}
