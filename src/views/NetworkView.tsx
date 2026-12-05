import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomTransform } from "d3-zoom";
import { useEffect, useMemo, useRef, useState } from "react";
import AtlasMap, { type MapArc, type MapNode } from "../components/AtlasMap";
import { SearchBox, Status } from "../components/Common";
import TheaterDrawer, { type Place } from "../components/TheaterDrawer";
import { useData } from "../lib/data";
import { COMPOSER_COLOR, fmt, matches, validCoord, VOICE_COLORS, voiceColor } from "../lib/util";
import type { SingerNetwork, SingerNetworkEdge, SingerNetworkNode } from "../types/opera";

const MAX_SINGERS = 160;
const MAX_COMPOSERS = 70;
const MAX_EDGES = 600;

function eraSpan(era: string): [number, number] {
  const years = era.match(/\d{4}/g)?.map(Number);
  return years ? [years[0], years.at(-1)!] : [0, 9999];
}

const PERIODS = [
  { id: "all", label: "All eras", span: [0, 9999] },
  { id: "early", label: "Before 1700", span: [0, 1699] },
  { id: "baroque", label: "1700–1749", span: [1700, 1749] },
  { id: "classical", label: "1750–1799", span: [1750, 1799] },
  { id: "belcanto", label: "1800–1849", span: [1800, 1849] },
  { id: "late", label: "1850 onward", span: [1850, 9999] },
];

export default function NetworkView() {
  const { data, error } = useData("singer_network");
  if (!data?.nodes.length) return <section className="view"><Status error={error ?? (data ? "singer_network.json is empty" : null)} what="company rosters" /></section>;
  return <Network data={data} />;
}

function Network({ data }: { data: SingerNetwork }) {
  const [voices, setVoices] = useState<Set<string>>(new Set());
  const [period, setPeriod] = useState("all");
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data]);
  const links = useMemo(() => {
    const map = new Map<string, { other: SingerNetworkNode; edge: SingerNetworkEdge }[]>();
    for (const edge of data.edges) {
      for (const [a, b] of [[edge.source, edge.target], [edge.target, edge.source]]) {
        const other = byId.get(b);
        if (!other) continue;
        if (!map.has(a)) map.set(a, []);
        map.get(a)!.push({ other, edge });
      }
    }
    for (const list of map.values()) list.sort((a, b) => b.edge.weight - a.edge.weight);
    return map;
  }, [data, byId]);

  const voiceTypes = useMemo(() => {
    const present = new Set(data.nodes.map((n) => n.voice_type).filter((v): v is string => !!v));
    const known = Object.keys(VOICE_COLORS).filter((v) => present.has(v));
    return [...known, ...[...present].filter((v) => !(v in VOICE_COLORS)).sort()];
  }, [data]);

  const singers = useMemo(() => {
    const [from, to] = PERIODS.find((p) => p.id === period)!.span;
    return data.nodes
      .filter((n) => {
        if (n.role !== "singer") return false;
        if (voices.size && !voices.has(n.voice_type ?? "")) return false;
        const [a, b] = eraSpan(n.era);
        return period === "all" || (a <= to && b >= from);
      })
      .sort((a, b) => b.event_count - a.event_count);
  }, [data, voices, period]);

  const found = useMemo(
    () => {
      const composers = query.trim() ? data.nodes.filter((n) => n.role === "composer" && matches(query, n.name)) : [];
      return [...singers.filter((n) => matches(query, n.name, n.voice_type, n.era, ...n.cities)), ...composers];
    },
    [data, singers, query],
  );

  const [chosen, setChosen] = useState<string | null>(null);
  const selected = (chosen ? byId.get(chosen) : undefined) ?? singers[0] ?? data.nodes[0];

  // Which part of the (possibly huge) network is drawn: the busiest singers, their composers, and the selection's circle.
  const shown = useMemo(() => {
    const ids = new Set<string>((query.trim() ? found : singers).slice(0, MAX_SINGERS).map((n) => n.id));
    ids.add(selected.id);
    for (const l of (links.get(selected.id) ?? []).slice(0, 40)) ids.add(l.other.id);
    const composers = new Map<string, number>();
    for (const id of ids)
      for (const l of links.get(id) ?? [])
        if (l.other.role === "composer") composers.set(l.other.id, (composers.get(l.other.id) ?? 0) + l.edge.weight);
    for (const [id] of [...composers].sort((a, b) => b[1] - a[1]).slice(0, MAX_COMPOSERS)) ids.add(id);
    // Unfiltered, spare room goes to composers with no recorded link to the drawn singers.
    if (!voices.size && period === "all" && !query.trim()) {
      const spare = data.nodes.filter((n) => n.role === "composer" && !ids.has(n.id)).sort((a, b) => b.event_count - a.event_count);
      for (const n of spare.slice(0, Math.max(0, MAX_COMPOSERS / 2 - composers.size))) ids.add(n.id);
    }
    const touches = (e: SingerNetworkEdge) => Number(e.source === selected.id || e.target === selected.id);
    return {
      nodes: data.nodes.filter((n) => ids.has(n.id)),
      edges: data.edges
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .sort((a, b) => touches(b) - touches(a) || b.weight - a.weight)
        .slice(0, MAX_EDGES),
    };
  }, [data, singers, found, query, selected, links, voices, period]);

  const toggleVoice = (v: string) =>
    setVoices((prev) => {
      const next = new Set(prev);
      if (!next.delete(v)) next.add(v);
      return next;
    });

  return (
    <section className="view" aria-label="Singer and diva network">
      <aside className="panel left" aria-label="Singer filters">
        <h3>Voice</h3>
        <div className="chips" role="group" aria-label="Voice type filter">
          <button type="button" aria-pressed={!voices.size} onClick={() => setVoices(new Set())}>All voices</button>
          {voiceTypes.map((v) => (
            <button type="button" key={v} aria-pressed={voices.has(v)} onClick={() => toggleVoice(v)}>
              <i style={{ background: voiceColor(v) }} />{v}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Era</span>
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <SearchBox value={query} onChange={setQuery} label="Search singer, composer, city" />
        <ul className="picker scroll">
          {found.slice(0, 100).map((n) => (
            <li key={n.id}>
              <button type="button" aria-current={n.id === selected.id} onClick={() => setChosen(n.id)}>
                <span className="p-title">{n.name}</span>
                <span className="p-sub"><i className="swatch" style={{ background: voiceColor(n.voice_type) }} />{n.voice_type ?? "Composer"}</span>
                <span className="p-meta mono">{n.era} · {fmt.format(n.event_count)} events</span>
              </button>
            </li>
          ))}
          {!found.length && <li className="empty">No one matches these filters.</li>}
        </ul>
        <p className="count-note mono">{singers.length} singers in filter · {shown.nodes.length} nodes drawn</p>
      </aside>

      <div className="stage">
        <div className="stage-title">
          <h2>Golden-age company</h2>
          <p>Click a name to trace their tour. Drag nodes, scroll to zoom.</p>
          <ul className="legend">
            <li><i className="line gold" />Role tailored by composer</li>
            <li><i className="line dashed" />Shared billing</li>
            <li><i className="diamond" style={{ background: COMPOSER_COLOR }} />Composer</li>
          </ul>
        </div>
        <ForceGraph nodes={shown.nodes} edges={shown.edges} selected={selected.id} onSelect={setChosen} />
      </div>

      <Profile key={selected.id} node={selected} links={links.get(selected.id) ?? []} onSelect={setChosen} onPlace={setPlace} />
      {place && <TheaterDrawer place={place} onPlace={setPlace} onClose={() => setPlace(null)} />}
    </section>
  );
}

type SimNode = SimulationNodeDatum & { id: string; data: SingerNetworkNode; r: number };
type SimLink = SimulationLinkDatum<SimNode> & { data: SingerNetworkEdge };

function ForceGraph({ nodes, edges, selected, onSelect }: { nodes: SingerNetworkNode[]; edges: SingerNetworkEdge[]; selected: string; onSelect: (id: string) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<ZoomTransform>(zoomIdentity);
  const [, setTick] = useState(0);
  const [size, setSize] = useState({ w: 600, h: 500 });
  const positions = useRef(new Map<string, { x: number; y: number }>());
  const key = nodes.map((n) => n.id).join("|");

  const graph = useMemo(() => {
    const max = Math.max(1, ...nodes.map((n) => n.event_count));
    const sim: SimNode[] = nodes.map((n) => ({ id: n.id, data: n, r: 7 + 13 * Math.sqrt(n.event_count / max), ...positions.current.get(n.id) }));
    const ids = new Set(sim.map((n) => n.id));
    const links: SimLink[] = edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => ({ source: e.source, target: e.target, data: e }));
    return { sim, links };
    // Layout identity follows the node set, not array identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const simulation = useRef<ReturnType<typeof forceSimulation<SimNode>> | null>(null);
  useEffect(() => {
    const spread = graph.sim.length < 30 ? 2.4 : 1;
    const s = forceSimulation(graph.sim)
      .force("link", forceLink<SimNode, SimLink>(graph.links).id((d) => d.id).distance(70 * spread).strength(0.25))
      .force("charge", forceManyBody().strength(-170 * spread * spread))
      .force("collide", forceCollide<SimNode>((d) => d.r + 10))
      .force("x", forceX(0).strength(0.06))
      .force("y", forceY(0).strength(0.09))
      .stop();
    // Mostly-settled layouts only need a nudge, so people don't jump around on selection.
    const known = graph.sim.filter((n) => positions.current.has(n.id)).length;
    if (known > graph.sim.length * 0.8) s.alpha(0.12).tick(60);
    else s.tick(220);
    const save = () => {
      for (const n of graph.sim) positions.current.set(n.id, { x: n.x!, y: n.y! });
      setTick((v) => v + 1);
    };
    save();
    s.on("tick", save);
    simulation.current = s;
    return () => {
      s.stop();
    };
  }, [graph]);

  useEffect(() => {
    const el = svg.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.2, 6])
      .filter((e: Event) => !(e.target as Element).closest(".gnode") || e.type === "wheel")
      .on("zoom", (e: { transform: ZoomTransform }) => setView(e.transform));
    select(el).call(z);
    return () => {
      ro.disconnect();
      select(el).on(".zoom", null);
    };
  }, []);

  // Fit the settled layout into the frame; the user's zoom composes on top.
  const fit = (() => {
    const xs = graph.sim.map((n) => n.x ?? 0);
    const ys = graph.sim.map((n) => n.y ?? 0);
    if (!xs.length) return { k: 1, x: size.w / 2, y: size.h / 2 };
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const top = 110;
    const k = Math.min(1.5, (size.w - 160) / Math.max(1, x1 - x0), (size.h - top - 60) / Math.max(1, y1 - y0));
    const safe = Math.max(0.15, k);
    return { k: safe, x: size.w / 2 - (safe * (x0 + x1)) / 2, y: (size.h + top - 20) / 2 - (safe * (y0 + y1)) / 2 };
  })();
  const frozen = useRef(fit);
  const dragging = useRef<{ node: SimNode; moved: boolean; sx: number; sy: number } | null>(null);
  if (!dragging.current) frozen.current = fit;
  const base = frozen.current;

  const near = new Set([selected]);
  for (const e of edges) {
    if (e.source === selected) near.add(e.target);
    if (e.target === selected) near.add(e.source);
  }
  const labelled = new Set([...graph.sim].sort((a, b) => b.r - a.r).slice(0, 18).map((n) => n.id));

  const local = (e: React.PointerEvent) => {
    const rect = svg.current!.getBoundingClientRect();
    const [x, y] = view.invert([e.clientX - rect.left, e.clientY - rect.top]);
    return { x: (x - base.x) / base.k, y: (y - base.y) / base.k };
  };
  const release = () => {
    const d = dragging.current;
    if (!d) return;
    d.node.fx = d.node.fy = null;
    simulation.current?.alphaTarget(0);
    dragging.current = null;
    if (!d.moved) onSelect(d.node.id);
  };

  return (
    <svg ref={svg} className="graph" role="group" aria-label="Network of singers and composers">
      <g transform={`${view.toString()} translate(${base.x},${base.y}) scale(${base.k})`}>
        {graph.links.map((l, i) => {
          const s = l.source as SimNode;
          const t = l.target as SimNode;
          if (typeof s !== "object" || typeof t !== "object") return null;
          const lit = s.id === selected || t.id === selected;
          return (
            <line key={i} x1={s.x} y1={s.y} x2={t.x} y2={t.y} className={`edge ${l.data.type}${lit ? " lit" : ""}`}
              strokeWidth={(0.8 + Math.sqrt(l.data.weight) * 0.6) / Math.max(1, view.k)} />
          );
        })}
        {graph.sim.map((n) => {
          const composer = n.data.role === "composer";
          const isSel = n.id === selected;
          return (
            <g key={n.id} className={`gnode${near.has(n.id) ? "" : " dim"}${isSel ? " selected" : ""}`}
              transform={`translate(${n.x ?? 0},${n.y ?? 0})`} tabIndex={0} role="button" aria-pressed={isSel}
              aria-label={`${n.data.name}, ${n.data.voice_type ?? "composer"}`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(n.id);
                }
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                dragging.current = { node: n, moved: false, sx: e.clientX, sy: e.clientY };
              }}
              onPointerMove={(e) => {
                const d = dragging.current;
                if (!d || d.node !== n) return;
                if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
                d.moved = true;
                const p = local(e);
                n.fx = p.x;
                n.fy = p.y;
                simulation.current?.alphaTarget(0.25).restart();
              }}
              onPointerUp={release}
              onPointerCancel={release}
            >
              {isSel && <circle r={n.r + 7} className="halo" />}
              {composer
                ? <rect x={-n.r * 0.75} y={-n.r * 0.75} width={n.r * 1.5} height={n.r * 1.5} transform="rotate(45)" fill={COMPOSER_COLOR} />
                : <circle r={n.r} fill={voiceColor(n.data.voice_type)} />}
              {(near.has(n.id) || labelled.has(n.id)) && <text y={n.r + 15} style={{ fontSize: 14 / Math.max(0.55, Math.min(1, base.k * view.k)) }}>{n.data.name}</text>}
              <title>{`${n.data.name} · ${n.data.voice_type ?? "Composer"} · ${n.data.era}`}</title>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

function Profile({ node, links, onSelect, onPlace }: {
  node: SingerNetworkNode;
  links: { other: SingerNetworkNode; edge: SingerNetworkEdge }[];
  onSelect: (id: string) => void;
  onPlace: (p: Place) => void;
}) {
  const singer = node.role === "singer";
  const route = useMemo(() => node.itinerary.filter(validCoord), [node]);
  const { nodes, arcs } = useMemo(() => {
    const houses = new Map<string, { stop: (typeof route)[number]; orders: number[] }>();
    route.forEach((stop, i) => {
      const h = houses.get(stop.theater_id) ?? { stop, orders: [] };
      h.orders.push(i + 1);
      houses.set(stop.theater_id, h);
    });
    const color = voiceColor(node.voice_type);
    const nodes: MapNode[] = [...houses.values()].map(({ stop, orders }) => ({
      id: stop.theater_id,
      lat: stop.lat,
      lon: stop.lon,
      r: 8,
      color,
      badge: String(orders[0]),
      label: stop.city,
      detail: `${stop.theater_name} · stop ${orders.slice(0, 8).join(", ")}`,
    }));
    const arcs: MapArc[] = route.slice(1).flatMap((stop, i) =>
      route[i].theater_id === stop.theater_id ? [] : [{ id: `${node.id}-${i}`, from: route[i], to: stop, color, bend: i % 3, strong: i === route.length - 2 }],
    );
    return { nodes, arcs: arcs.slice(-120) };
  }, [route, node]);

  const tailored = links.filter((l) => l.edge.type === "tailored_role");
  const costars = links.filter((l) => l.edge.type === "co_star");

  const relation = (heading: string, list: typeof links, empty: string) => (
    <section>
      <h3>{heading} <span className="mono">{list.length}</span></h3>
      {list.length ? (
        <ul className="rows">
          {list.slice(0, 40).map((l, i) => (
            <li key={i}>
              <button type="button" onClick={() => onSelect(l.other.id)}>
                <span className="mono year">×{l.edge.weight}</span>
                <span><strong>{l.other.name}</strong><small>{l.edge.shared_works.slice(0, 6).join(" · ")}</small></span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="muted">{empty}</p>}
    </section>
  );

  return (
    <aside className="panel right profile" aria-label={`Profile of ${node.name}`}>
      <p className="eyebrow"><i className="swatch" style={{ background: voiceColor(node.voice_type) }} />{node.voice_type ?? "Composer"} · {node.era}</p>
      <h2>{node.name}</h2>
      <p className="telemetry mono">{fmt.format(node.event_count)} events · {node.cities.length} cities · {node.itinerary.length} stops</p>
      <div className="mini">
        <AtlasMap compact nodes={nodes} arcs={arcs} focus={route} focusKey={node.id}
          label={`Itinerary map of ${node.name}: ${node.cities.join(", ")}`}
          onNodeClick={(id) => onPlace({ kind: "theater", id })} />
      </div>
      <div className="scroll profile-body">
        {relation(singer ? "Composers who tailored roles" : "Singers they wrote for", tailored, "No tailored roles recorded.")}
        {relation(singer ? "Co-stars" : "Associates", costars, "No shared billing recorded.")}
        <section>
          <h3>{singer ? "Itinerary & role history" : "Itinerary"}</h3>
          <ol className="rows">
            {node.itinerary.slice(0, 200).map((s, i) => (
              <li key={i}>
                <button type="button" onClick={() => onPlace({ kind: "theater", id: s.theater_id })}>
                  <span className="mono year">{s.year}</span>
                  <span>
                    <strong>{s.character_name ? `${s.character_name} — ` : ""}<em>{s.work_title}</em></strong>
                    <small>{s.composer} · {s.theater_name}, {s.city}</small>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </aside>
  );
}
