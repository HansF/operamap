import { useMemo, useState } from "react";
import AtlasMap, { type MapArc, type MapNode } from "../components/AtlasMap";
import { Picker, SearchBox, Status } from "../components/Common";
import { EventLog, type LogEntry } from "../components/EventLog";
import type { Place } from "../components/TheaterDrawer";
import { Timeline } from "../components/Timeline";
import { useData } from "../lib/data";
import { useTimeline } from "../lib/useTimeline";
import { fmt, fractionalYear, matches, PALETTE, validCoord } from "../lib/util";
import type { DiffusionLibretto, DiffusionWork } from "../types/opera";

type OnPlace = (p: Place) => void;

/** One staging (mode A) or one musical setting (mode B). */
interface Hop {
  id: string;
  at: number;
  year: number;
  stamp: string;
  theater_id: string;
  theater_name: string;
  city: string;
  lat: number;
  lon: number;
  origin: boolean;
  delta: number;
  color: string;
  title: string;
  sub: string;
}

const GOLD = "#e8c477";
const CRIMSON = "#d4545c";

function Stage({ hops, selectionKey, onPlace, legend, heading, caption, logTitle }: {
  hops: Hop[];
  selectionKey: string;
  onPlace: OnPlace;
  legend?: React.ReactNode;
  heading: string;
  caption: string;
  logTitle: string;
}) {
  const first = hops[0]?.at ?? 0;
  const last = hops.at(-1)?.at ?? first;
  const min = first;
  const max = last > first ? last : first + 1;
  // A full run takes about 24 s at 1x, whether the work travelled for two years or two centuries.
  const clock = useTimeline(min, max, Math.min(12, Math.max(0.12, (max - min) / 24)), selectionKey);
  const t = clock.t;
  const visibleCount = hops.reduce((n, h) => n + (h.at <= t ? 1 : 0), 0);

  // The scene only changes when an event appears or a pulse window opens or closes.
  const window_ = Math.max(0.35, (max - min) / 40);
  const fresh = hops.filter((h) => h.at <= t && t - h.at < window_).map((h) => h.id).join("|");
  const premiereLit = hops.length > 0 && Math.floor(t) === hops[0].year;

  const { nodes, arcs } = useMemo(() => {
    const visible = hops.slice(0, visibleCount).filter(validCoord);
    const freshIds = new Set(fresh.split("|"));
    const houses = new Map<string, Hop[]>();
    for (const h of visible) {
      const list = houses.get(h.theater_id);
      if (list) list.push(h);
      else houses.set(h.theater_id, [h]);
    }
    const nodes: MapNode[] = [...houses.values()].map((list) => {
      const h = list[0];
      const isOrigin = list.some((e) => e.origin);
      const colors = new Map<string, number>();
      for (const e of list) colors.set(e.color, (colors.get(e.color) ?? 0) + 1);
      return {
        id: h.theater_id,
        lat: h.lat,
        lon: h.lon,
        r: Math.min(22, 3.5 + Math.sqrt(list.length) * 3),
        color: list.at(-1)!.color,
        segments: [...colors].map(([color, value]) => ({ color, value })),
        label: h.city,
        detail: `${h.theater_name} · ${list.length} ${list.length === 1 ? "event" : "events"}`,
        pulse: isOrigin && premiereLit ? 1 : list.some((e) => freshIds.has(e.id)) ? 0.6 : 0,
      };
    });
    const origin = hops[0];
    const pairs = new Map<string, number>();
    const arcs: MapArc[] = [];
    for (const h of visible) {
      if (h.origin || !origin || !validCoord(origin)) continue;
      const key = `${h.theater_id}`;
      const n = pairs.get(key) ?? 0;
      pairs.set(key, n + 1);
      arcs.push({ id: h.id, from: origin, to: h, color: h.color, bend: n % 5, strong: freshIds.has(h.id) });
    }
    return { nodes, arcs: arcs.slice(-400) };
  }, [hops, visibleCount, fresh, premiereLit]);

  const entries: LogEntry[] = useMemo(
    () => hops.map((h) => ({ id: h.id, at: h.at, stamp: h.stamp, title: h.title, sub: h.sub, color: h.color, tag: h.origin ? "origin" : h.delta ? `+${h.delta}y` : "same year" })),
    [hops],
  );
  const byId = useMemo(() => new Map(hops.map((h) => [h.id, h])), [hops]);
  const cities = new Set(hops.slice(0, visibleCount).map((h) => h.city)).size;

  return (
    <>
      <div className="stage">
        <div className="stage-title">
          <h2>{heading}</h2>
          <p>{caption}</p>
          <p className="telemetry mono">{visibleCount}/{hops.length} events · {cities} {cities === 1 ? "city" : "cities"}</p>
          {legend}
        </div>
        <AtlasMap
          nodes={nodes}
          arcs={arcs}
          label={`Diffusion map of ${heading}: ${visibleCount} events in ${cities} cities. The event log lists them as text.`}
          focusKey={selectionKey}
          focus={hops.filter(validCoord)}
          onNodeClick={(id) => onPlace({ kind: "theater", id })}
        />
        <Timeline
          clock={clock}
          min={min}
          max={max}
          step={0.01}
          readout={String(Math.floor(t))}
          valueText={`Year ${Math.floor(t)}`}
          startLabel={String(Math.floor(min))}
          endLabel={String(Math.floor(max))}
          ticks={hops.slice(0, 600).map((h) => ({ at: h.at, color: h.color, weight: h.origin ? 1 : 0.55 }))}
        />
      </div>
      <aside className="panel right" aria-label={logTitle}>
        <h3>{logTitle}</h3>
        <EventLog
          entries={entries}
          t={t}
          onPick={(e) => {
            clock.seek(Math.min(max, e.at + 0.001));
            onPlace({ kind: "theater", id: byId.get(e.id)!.theater_id });
          }}
        />
      </aside>
    </>
  );
}

const workHops = (w: DiffusionWork): Hop[] =>
  w.events
    .map((e) => ({
      id: e.event_id,
      at: fractionalYear(e.date, e.year),
      year: e.year,
      stamp: String(e.year),
      theater_id: e.theater_id,
      theater_name: e.theater_name,
      city: e.city,
      lat: e.lat,
      lon: e.lon,
      origin: e.is_premiere,
      delta: e.delta_years,
      color: e.is_premiere ? CRIMSON : GOLD,
      title: e.city,
      sub: [e.theater_name, e.season ?? e.date].filter(Boolean).join(" · "),
    }))
    .sort((a, b) => a.at - b.at || Number(b.origin) - Number(a.origin));

export function WorkMode({ onPlace }: { onPlace: OnPlace }) {
  const { data, error } = useData("diffusion_works");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const sorted = useMemo(() => [...(data ?? [])].sort((a, b) => b.total_events - a.total_events), [data]);
  const work = sorted.find((w) => w.work_id === chosen) ?? sorted.find((w) => /traviata/i.test(w.title)) ?? sorted[0];
  const hops = useMemo(() => (work ? workHops(work) : []), [work]);
  if (!data || !work) return <Status error={error ?? (data ? "diffusion_works.json is empty" : null)} what="performance ledgers" />;
  const items = sorted
    .filter((w) => matches(query, w.title, w.composer, w.genre, String(w.premiere_year)))
    .map((w) => ({ id: w.work_id, title: w.title, sub: w.composer, meta: `${w.premiere_year} · ${w.genre} · ${fmt.format(w.total_events)} perf.` }));
  return (
    <>
      <aside className="panel left" aria-label="Choose a work">
        <h3>Works</h3>
        <SearchBox value={query} onChange={setQuery} label="Search title, composer, year" />
        <Picker items={items} total={sorted.length} selected={work.work_id} onSelect={setChosen} />
      </aside>
      <Stage
        hops={hops}
        selectionKey={work.work_id}
        onPlace={onPlace}
        heading={work.title}
        caption={`${work.composer} · ${work.genre} · first heard ${work.premiere_year} · ${fmt.format(work.total_events)} documented performances`}
        logTitle="Chronological event log"
        legend={
          <ul className="legend">
            <li><i style={{ background: CRIMSON }} />Premiere house</li>
            <li><i style={{ background: GOLD }} />Revival (size = stagings)</li>
          </ul>
        }
      />
    </>
  );
}

function librettoView(l: DiffusionLibretto) {
  const composers = [...new Set(l.settings.map((s) => s.composer))];
  const color = new Map(composers.map((c, i) => [c, PALETTE[i % PALETTE.length]]));
  const hops: Hop[] = l.settings.map((s, i) => ({
    id: `${l.libretto_id}:${s.work_id}:${i}`,
    // Settings carry only a year; spread same-year ones slightly so each gets its own arc.
    at: s.year + l.settings.slice(0, i).filter((p) => p.year === s.year).length * 0.04,
    year: s.year,
    stamp: String(s.year),
    theater_id: s.theater_id,
    theater_name: s.theater_name,
    city: s.city,
    lat: s.lat,
    lon: s.lon,
    origin: s.is_first,
    delta: s.delta_years,
    color: color.get(s.composer)!,
    title: s.composer,
    sub: `${s.city} · ${s.theater_name}`,
  }));
  hops.sort((a, b) => Number(b.origin) - Number(a.origin) || a.at - b.at);
  if (hops[0]) hops[0].at = Math.min(hops[0].at, ...hops.map((h) => h.at));
  return { hops, composers: composers.map((name) => ({ name, color: color.get(name)! })) };
}

export function LibrettoMode({ onPlace }: { onPlace: OnPlace }) {
  const { data, error } = useData("diffusion_librettos");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const sorted = useMemo(() => [...(data ?? [])].sort((a, b) => b.composer_count - a.composer_count), [data]);
  const libretto = sorted.find((l) => l.libretto_id === chosen) ?? sorted[0];
  const view = useMemo(() => (libretto ? librettoView(libretto) : null), [libretto]);
  if (!data || !libretto || !view) return <Status error={error ?? (data ? "diffusion_librettos.json is empty" : null)} what="libretto shelves" />;
  const items = sorted
    .filter((l) => matches(query, l.title, l.librettist, ...l.settings.map((s) => s.composer)))
    .map((l) => ({ id: l.libretto_id, title: l.title, sub: l.librettist, meta: `from ${l.first_year} · ${l.composer_count} composers` }));
  return (
    <>
      <aside className="panel left" aria-label="Choose a libretto">
        <h3>Librettos</h3>
        <SearchBox value={query} onChange={setQuery} label="Search text, poet, composer" />
        <Picker items={items} total={sorted.length} selected={libretto.libretto_id} onSelect={setChosen} />
        <h3>Composers <span className="mono">{view.composers.length}</span></h3>
        <ul className="legend column scroll">
          {view.composers.map((c) => <li key={c.name}><i style={{ background: c.color }} />{c.name}</li>)}
        </ul>
      </aside>
      <Stage
        hops={view.hops}
        selectionKey={libretto.libretto_id}
        onPlace={onPlace}
        heading={libretto.title}
        caption={`Text by ${libretto.librettist} · ${libretto.composer_count} composers · first set ${libretto.first_year}`}
        logTitle="Settings in order"
      />
    </>
  );
}
