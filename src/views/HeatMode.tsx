import { useMemo, useState } from "react";
import AtlasMap, { type Gravity, type MapNode } from "../components/AtlasMap";
import { Status } from "../components/Common";
import { EventLog } from "../components/EventLog";
import type { Place } from "../components/TheaterDrawer";
import { Timeline } from "../components/Timeline";
import { useData } from "../lib/data";
import { useTimeline } from "../lib/useTimeline";
import { fmt, PALETTE, validCoord } from "../lib/util";
import type { CityHeatmapEntry, RegionalHeatmap } from "../types/opera";

const RAD = Math.PI / 180;

function bucketValue(city: CityHeatmapEntry, decade: number, genres: Set<string>) {
  const b = city.by_decade[String(decade)];
  if (!b) return 0;
  if (!genres.size) return b.count;
  let sum = 0;
  for (const g of genres) sum += b.genres[g] ?? 0;
  return sum;
}

/** Performance-weighted mean position on the sphere. */
function centre(points: { lat: number; lon: number; w: number }[]) {
  let x = 0, y = 0, z = 0, total = 0;
  for (const p of points) {
    x += p.w * Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD);
    y += p.w * Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD);
    z += p.w * Math.sin(p.lat * RAD);
    total += p.w;
  }
  return total ? { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD } : null;
}

const distanceKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  6371 * Math.hypot((a.lat - b.lat) * RAD, (a.lon - b.lon) * RAD * Math.cos(((a.lat + b.lat) / 2) * RAD));

export default function HeatMode({ onPlace }: { onPlace: (p: Place) => void }) {
  const { data, error } = useData("regional_heatmap");
  if (!data?.decades.length) return <Status error={error ?? (data ? "regional_heatmap.json is empty" : null)} what="decade census" />;
  return <Heat data={data} onPlace={onPlace} />;
}

function Heat({ data, onPlace }: { data: RegionalHeatmap; onPlace: (p: Place) => void }) {
  const [genres, setGenres] = useState<Set<string>>(new Set());
  const [cumulative, setCumulative] = useState(false);
  const decades = data.decades;
  const cities = useMemo(() => data.cities.filter(validCoord), [data]);
  const allGenres = useMemo(() => {
    const totals = new Map<string, number>();
    for (const c of cities)
      for (const b of Object.values(c.by_decade))
        for (const [g, n] of Object.entries(b.genres)) totals.set(g, (totals.get(g) ?? 0) + n);
    return [...totals].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  }, [cities]);

  const clock = useTimeline(0, decades.length - 1, 0.8, "heat");
  const index = Math.min(decades.length - 1, Math.floor(clock.t + 1e-6));
  const decade = decades[index];

  // table[decadeIndex][cityIndex] under the current genre filter and counting mode.
  const table = useMemo(() => {
    const running = cities.map(() => 0);
    return decades.map((d) =>
      cities.map((c, i) => {
        const v = bucketValue(c, d, genres);
        running[i] += v;
        return cumulative ? running[i] : v;
      }),
    );
  }, [cities, decades, genres, cumulative]);
  const peak = useMemo(() => Math.max(1, ...table.map((row) => Math.max(0, ...row))), [table]);
  const totals = useMemo(() => table.map((row) => row.reduce((a, b) => a + b, 0)), [table]);
  const centres = useMemo(
    () => table.map((row) => centre(cities.map((c, i) => ({ ...c, w: row[i] })))),
    [table, cities],
  );

  const ranking = cities.map((c, i) => ({ city: c, value: table[index][i] })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value);

  const nodes: MapNode[] = useMemo(
    () => {
      const row = table[index];
      const top = Math.max(0, ...row);
      return cities.flatMap((c, i) =>
        row[i] > 0
          ? [{
              id: c.city,
              lat: c.lat,
              lon: c.lon,
              r: 3 + 27 * Math.sqrt(row[i] / peak),
              color: "#c9555a",
              glow: true,
              pulse: row[i] === top ? 0.8 : row[i] > top * 0.5 ? 0.35 : 0,
              label: c.city,
              detail: `${fmt.format(row[i])} performances`,
            }]
          : [],
      );
    },
    [table, index, cities, peak],
  );

  const gravity: Gravity | null = useMemo(() => {
    const now = centres[index];
    if (!now) return null;
    return { ...now, label: "Centre of gravity", trail: centres.slice(0, index + 1).filter((c) => c !== null) };
  }, [centres, index]);

  const nearest = gravity && cities.reduce((best, c) => (distanceKm(c, gravity) < distanceKm(best, gravity) ? c : best), cities[0]);

  const genreNow = allGenres
    .map((g, i) => ({ g, color: PALETTE[i % PALETTE.length], n: cities.reduce((s, c) => s + (c.by_decade[String(decade)]?.genres[g] ?? 0), 0) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  const genreSum = genreNow.reduce((s, x) => s + x.n, 0) || 1;

  const log = useMemo(
    () =>
      decades.map((d, k) => {
        let best = -1;
        table[k].forEach((v, i) => {
          if (v > 0 && (best < 0 || v > table[k][best])) best = i;
        });
        return {
          id: String(d),
          at: k,
          stamp: `${d}s`,
          title: best < 0 ? "Silence" : `${cities[best].city} leads`,
          sub: `${fmt.format(totals[k])} performances in all`,
          color: "#c9555a",
          tag: best < 0 ? undefined : `${Math.round((table[k][best] / totals[k]) * 100)}%`,
        };
      }),
    [decades, table, totals, cities],
  );

  const toggleGenre = (g: string) =>
    setGenres((prev) => {
      const next = new Set(prev);
      if (!next.delete(g)) next.add(g);
      return next;
    });

  const peakTotal = Math.max(1, ...totals);

  return (
    <>
      <aside className="panel left" aria-label="Filters and city ranking">
        <h3>Genres</h3>
        <div className="chips scroll genre-chips" role="group" aria-label="Genre filter">
          <button type="button" aria-pressed={!genres.size} onClick={() => setGenres(new Set())}>All genres</button>
          {allGenres.map((g) => <button type="button" key={g} aria-pressed={genres.has(g)} onClick={() => toggleGenre(g)}>{g}</button>)}
        </div>
        <div className="segmented wide" role="group" aria-label="Counting">
          <button type="button" aria-pressed={!cumulative} onClick={() => setCumulative(false)}>Per decade</button>
          <button type="button" aria-pressed={cumulative} onClick={() => setCumulative(true)}>Cumulative</button>
        </div>
        <h3>Cities · {decade}s</h3>
        <ol className="bars scroll">
          {ranking.map((r) => (
            <li key={r.city.city}>
              <button type="button" onClick={() => onPlace({ kind: "city", city: r.city.city })}>
                <span>{r.city.city}</span>
                <span className="mono">{fmt.format(r.value)}</span>
                <i style={{ width: `${(r.value / (ranking[0]?.value || 1)) * 100}%` }} />
              </button>
            </li>
          ))}
          {!ranking.length && <li className="empty">No performances for this filter.</li>}
        </ol>
      </aside>
      <div className="stage">
        <div className="stage-title">
          <h2>The {decade}s</h2>
          <p>{cumulative ? `Everything from the ${decades[0]}s onward` : "Performances in this decade"} · {genres.size ? [...genres].join(", ") : "all genres"}</p>
          <p className="telemetry mono">
            {fmt.format(totals[index])} perf.
            {gravity && nearest && <> · ⊕ {gravity.lat.toFixed(2)}°N {gravity.lon.toFixed(2)}°E · {Math.round(distanceKm(nearest, gravity))} km from {nearest.city}</>}
          </p>
          <ul className="legend">
            <li><i style={{ background: "#c9555a" }} />Area = performances</li>
            <li><i className="cross" />Centre of gravity and its drift</li>
          </ul>
        </div>
        <AtlasMap
          nodes={nodes}
          gravity={gravity}
          label={`Heatmap of the ${decade}s. ${ranking.slice(0, 3).map((r) => `${r.city.city} ${r.value}`).join(", ")}.`}
          focusKey="heat"
          onNodeClick={(city) => onPlace({ kind: "city", city })}
        />
        <Timeline
          clock={clock}
          min={0}
          max={decades.length - 1}
          step={1}
          readout={`${decade}s`}
          valueText={`${decade}s`}
          startLabel={`${decades[0]}`}
          endLabel={`${decades.at(-1)}`}
          ticks={totals.map((v, k) => ({ at: k, color: "#c9a45c", weight: Math.max(0.08, v / peakTotal) }))}
        />
      </div>
      <aside className="panel right" aria-label="Decade log">
        <h3>Genre mix · {decade}s</h3>
        <div className="mix" aria-hidden="true">
          {genreNow.map((x) => <i key={x.g} style={{ flexGrow: x.n, background: x.color }} />)}
        </div>
        <ul className="legend column mix-legend">
          {genreNow.slice(0, 5).map((x) => <li key={x.g}><i style={{ background: x.color }} />{x.g}<span className="mono">{Math.round((x.n / genreSum) * 100)}%</span></li>)}
        </ul>
        <h3>Decade by decade</h3>
        <EventLog entries={log} t={index} onPick={(e) => clock.seek(e.at)} />
      </aside>
    </>
  );
}
