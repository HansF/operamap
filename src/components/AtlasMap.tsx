import { geoGraticule, geoMercator, geoPath } from "d3-geo";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { Locate, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import world from "world-atlas/countries-50m.json";
import { reducedMotion, validCoord } from "../lib/util";

export interface MapNode {
  id: string;
  lat: number;
  lon: number;
  r: number;
  color: string;
  label: string;
  detail: string;
  /** 0 = still, 1 = full premiere pulse. */
  pulse?: number;
  glow?: boolean;
  /** Pie slices when several composers share a house. */
  segments?: { color: string; value: number }[];
  badge?: string;
}

export interface MapArc {
  id: string;
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
  color: string;
  /** Separates parallel arcs between the same two places. */
  bend?: number;
  strong?: boolean;
}

export interface Gravity {
  lat: number;
  lon: number;
  label: string;
  trail: { lat: number; lon: number }[];
}

interface Props {
  nodes: MapNode[];
  arcs?: MapArc[];
  gravity?: Gravity | null;
  onNodeClick?: (id: string) => void;
  label: string;
  compact?: boolean;
  /** When this changes the camera re-frames the `focus` points. */
  focusKey?: string;
  focus?: { lat: number; lon: number }[];
}

type Bounds = [[number, number], [number, number]]; // [[west, south], [east, north]]
const ITALY: Bounds = [[6.2, 36.4], [19, 47.2]];
const EUROPE: Bounds = [[-10.5, 35], [31, 60]];
const DRAW_MS = 1100;

const topology = world as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
const countries = feature(topology, topology.objects.countries).features;

const corners = ([[w, s], [e, n]]: Bounds) => ({
  type: "MultiPoint" as const,
  coordinates: [[w, s], [e, n]],
});

const coordKey = (p: { lat: number; lon: number }) => `${p.lat},${p.lon}`;

/** Screen positions per coordinate, fanning out houses that would otherwise hide one another. */
function spread(nodes: MapNode[], at: (p: { lat: number; lon: number }) => [number, number]) {
  const clusters: { x: number; y: number; members: MapNode[] }[] = [];
  for (const n of nodes) {
    const [x, y] = at(n);
    const home = clusters.find((c) => Math.hypot(c.x - x, c.y - y) < 9);
    if (home) home.members.push(n);
    else clusters.push({ x, y, members: [n] });
  }
  const placed = new Map<string, [number, number]>();
  for (const c of clusters) {
    const count = c.members.length;
    const radius = count > 1 ? Math.max(...c.members.map((m) => m.r)) * Math.max(1.15, count / 3.1) : 0;
    c.members.forEach((m, i) => {
      const angle = Math.PI + (i / count) * Math.PI * 2;
      placed.set(coordKey(m), [c.x + Math.cos(angle) * radius, c.y + Math.sin(angle) * radius]);
    });
  }
  return placed;
}

export default function AtlasMap({ nodes, arcs = [], gravity, onNodeClick, label, compact, focusKey, focus }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ node: MapNode; x: number; y: number } | null>(null);
  const transform = useRef<ZoomTransform>(zoomIdentity);
  const behaviour = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const born = useRef(new Map<string, number>());
  const dirty = useRef(true);

  const projection = useMemo(() => {
    const w = Math.max(size.w, 50);
    const h = Math.max(size.h, 50);
    const pad = compact ? 8 : 24;
    return geoMercator().fitExtent([[pad, pad], [w - pad, h - pad]], corners(ITALY));
  }, [size, compact]);

  const base = useMemo(() => {
    const path = geoPath(projection);
    return {
      graticule: new Path2D(path(geoGraticule().step([5, 5])()) ?? ""),
      land: countries
        .filter((f) => f.properties.name !== "Antarctica")
        .map((f) => ({ italy: f.properties.name === "Italy", path: new Path2D(path(f) ?? "") })),
    };
  }, [projection]);

  const project = useCallback(
    (p: { lat: number; lon: number }) => projection([p.lon, p.lat]) ?? [0, 0],
    [projection],
  );

  useEffect(() => {
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ w: Math.round(width), h: Math.round(height) });
    });
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = canvas.current!;
    const z = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.08, 80])
      .on("zoom", (e: { transform: ZoomTransform }) => {
        transform.current = e.transform;
        dirty.current = true;
        setHover(null);
      });
    behaviour.current = z;
    select(el).call(z);
    return () => {
      select(el).on(".zoom", null);
    };
  }, []);

  const frameBounds = useCallback(
    (points: { lat: number; lon: number }[] | Bounds) => {
      if (!size.w || !behaviour.current) return;
      const list = typeof (points as Bounds)[0] !== "undefined" && Array.isArray((points as Bounds)[0])
        ? (points as Bounds).map(([lon, lat]) => ({ lon, lat }))
        : (points as { lat: number; lon: number }[]).filter(validCoord);
      if (!list.length) return;
      const xy = list.map(project);
      const xs = xy.map((p) => p[0]);
      const ys = xy.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      // Keep points clear of the heading above the large map and the zoom tools below.
      const side = compact ? 26 : Math.min(70, size.w * 0.12);
      const top = compact ? 20 : Math.min(140, size.h * 0.25);
      const bottom = compact ? 44 : 60;
      const k = Math.min(compact ? 4 : 3, (size.w - side * 2) / Math.max(x1 - x0, 1), (size.h - top - bottom) / Math.max(y1 - y0, 1));
      const safe = Math.max(0.08, k);
      const t = zoomIdentity
        .translate(size.w / 2 - (safe * (x0 + x1)) / 2, (size.h + top - bottom) / 2 - (safe * (y0 + y1)) / 2)
        .scale(safe);
      select(canvas.current!).call(behaviour.current.transform, t);
    },
    [project, size, compact],
  );

  // Re-frame on new selections and resizes, but never while the timeline merely advances.
  const focusRef = useRef(focus);
  focusRef.current = focus;
  useEffect(() => {
    born.current.clear();
    const pts = focusRef.current;
    if (pts?.length) frameBounds([...pts, { lon: 9, lat: 41 }, { lon: 14, lat: 45.5 }]);
    else frameBounds(ITALY);
  }, [focusKey, frameBounds]);

  const scene = useRef({ nodes, arcs, gravity });
  scene.current = { nodes, arcs, gravity };
  useEffect(() => {
    dirty.current = true;
  }, [nodes, arcs, gravity, base, size]);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const baseLayer = document.createElement("canvas");
    const baseCtx = baseLayer.getContext("2d")!;
    let baseStamp = "";
    let frame = 0;
    const still = reducedMotion();

    const drawBase = (dpr: number, t: ZoomTransform) => {
      baseLayer.width = el.width;
      baseLayer.height = el.height;
      baseCtx.setTransform(dpr * t.k, 0, 0, dpr * t.k, dpr * t.x, dpr * t.y);
      baseCtx.lineWidth = 0.6 / t.k;
      baseCtx.strokeStyle = "rgba(201,164,92,0.07)";
      baseCtx.stroke(base.graticule);
      for (const c of base.land) {
        baseCtx.fillStyle = c.italy ? "#33251d" : "#201816";
        baseCtx.fill(c.path);
        baseCtx.strokeStyle = c.italy ? "rgba(217,178,106,0.75)" : "rgba(201,164,92,0.22)";
        baseCtx.lineWidth = (c.italy ? 1.1 : 0.7) / t.k;
        baseCtx.stroke(c.path);
      }
    };

    const render = (now: number) => {
      frame = requestAnimationFrame(render);
      const { nodes, arcs, gravity } = scene.current;
      const animating =
        !still &&
        (nodes.some((n) => n.pulse) || arcs.some((a) => a.strong || now - (born.current.get(a.id) ?? now) < DRAW_MS));
      if (!dirty.current && !animating) return;
      dirty.current = false;

      const dpr = window.devicePixelRatio || 1;
      const W = Math.round(size.w * dpr);
      const H = Math.round(size.h * dpr);
      if (!W || !H) return;
      if (el.width !== W || el.height !== H) {
        el.width = W;
        el.height = H;
      }
      const t = transform.current;
      const stamp = `${W},${H},${t.k},${t.x},${t.y}`;
      if (stamp !== baseStamp) {
        drawBase(dpr, t);
        baseStamp = stamp;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(baseLayer, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const raw = (p: { lat: number; lon: number }) => t.apply(project(p) as [number, number]);
      const placed = spread(nodes, raw);
      const at = (p: { lat: number; lon: number }) => placed.get(coordKey(p)) ?? raw(p);

      const seen = new Set<string>();
      for (const a of arcs) {
        seen.add(a.id);
        if (!born.current.has(a.id)) born.current.set(a.id, now);
        const age = now - born.current.get(a.id)!;
        const grow = still ? 1 : Math.min(1, age / DRAW_MS);
        const eased = 1 - (1 - grow) ** 3;
        const [x0, y0] = at(a.from);
        const [x1, y1] = at(a.to);
        const len = Math.hypot(x1 - x0, y1 - y0);
        ctx.strokeStyle = a.color;
        ctx.lineCap = "round";
        if (len < 6) {
          // A revival in the same city: draw a halo instead of a zero-length arc.
          ctx.globalAlpha = a.strong ? 0.9 : 0.35;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(x1, y1 - 12 - (a.bend ?? 0) * 3, 12 + (a.bend ?? 0) * 3, Math.PI / 2, Math.PI / 2 + Math.PI * 2 * eased);
          ctx.stroke();
          continue;
        }
        const side = x1 >= x0 ? 1 : -1;
        const curve = (0.18 + (a.bend ?? 0) * 0.07) * side;
        const cx = (x0 + x1) / 2 + (y1 - y0) * curve;
        const cy = (y0 + y1) / 2 - (x1 - x0) * curve;
        const q = (u: number) =>
          [(1 - u) ** 2 * x0 + 2 * (1 - u) * u * cx + u * u * x1, (1 - u) ** 2 * y0 + 2 * (1 - u) * u * cy + u * u * y1] as const;
        ctx.globalAlpha = a.strong ? 0.95 : 0.42;
        ctx.lineWidth = a.strong ? 2 : 1.1;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        // De Casteljau split of the quadratic at `eased`.
        const [ex, ey] = q(eased);
        ctx.quadraticCurveTo(x0 + (cx - x0) * eased, y0 + (cy - y0) * eased, ex, ey);
        ctx.stroke();
        if (!still && (grow < 1 || a.strong)) {
          const u = grow < 1 ? eased : (now / 1600) % 1;
          const [px, py] = q(u);
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#fff3d6";
          ctx.shadowColor = a.color;
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.arc(px, py, 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
      // Forget arcs that left the scene so scrubbing back and forth replays them.
      for (const id of born.current.keys()) if (!seen.has(id)) born.current.delete(id);
      ctx.globalAlpha = 1;

      for (const n of nodes) {
        const [x, y] = at(n);
        if (x < -60 || y < -60 || x > size.w + 60 || y > size.h + 60) continue;
        if (n.glow) {
          const g = ctx.createRadialGradient(x, y, 0, x, y, n.r * 2.6);
          g.addColorStop(0, "rgba(212,84,92,0.45)");
          g.addColorStop(1, "rgba(212,84,92,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, n.r * 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
        if (n.pulse) {
          for (let i = 0; i < 2; i++) {
            const phase = still ? 0.4 + i * 0.3 : (now / 1500 + i / 2) % 1;
            ctx.globalAlpha = (1 - phase) * n.pulse;
            ctx.strokeStyle = n.color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x, y, n.r + phase * 30 * n.pulse, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        const slices = n.segments?.length ? n.segments : [{ color: n.color, value: 1 }];
        const total = slices.reduce((s, v) => s + v.value, 0) || 1;
        let angle = -Math.PI / 2;
        for (const s of slices) {
          const next = angle + (s.value / total) * Math.PI * 2;
          ctx.fillStyle = s.color;
          ctx.globalAlpha = n.glow ? 0.72 : 0.9;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.arc(x, y, n.r, angle, next);
          ctx.fill();
          angle = next;
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "#100c0b";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, n.r, 0, Math.PI * 2);
        ctx.stroke();
        if (n.badge) {
          ctx.fillStyle = "#100c0b";
          ctx.font = '500 10px "IBM Plex Mono", monospace';
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(n.badge, x, y + 0.5);
        }
      }

      if (gravity) {
        ctx.strokeStyle = "rgba(111,179,168,0.65)";
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        gravity.trail.forEach((p, i) => {
          const [x, y] = at(p);
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        const [x, y] = at(gravity);
        ctx.strokeStyle = "#9fe3d6";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.moveTo(x - 16, y);
        ctx.lineTo(x + 16, y);
        ctx.moveTo(x, y - 16);
        ctx.lineTo(x, y + 16);
        ctx.stroke();
      }

      // Labels: biggest first, skipping any that would collide.
      // Every marker is an obstacle too, so no label hides a neighbouring house.
      const boxes: [number, number, number, string][] = nodes.map((n) => {
        const [x, y] = at(n);
        return [x - n.r, y, n.r * 2, ""];
      });
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `600 ${compact ? 13 : 15}px "Cormorant Garamond", Georgia, serif`;
      ctx.lineJoin = "round";
      for (const n of [...nodes].sort((a, b) => (b.pulse ?? 0) - (a.pulse ?? 0) || b.r - a.r).slice(0, 60)) {
        const [x, y] = at(n);
        const w = ctx.measureText(n.label).width;
        // One label per city is enough when its houses sit together.
        if (boxes.some(([bx, by, , text]) => text === n.label && Math.hypot(bx - x, by - y) < 70)) continue;
        const spots = [[x + n.r + 5, y], [x - n.r - 5 - w, y], [x - w / 2, y + n.r + 11], [x - w / 2, y - n.r - 11]];
        const spot = (spots as [number, number][]).find(([lx, ly]) =>
          !boxes.some(([bx, by, bw]) => lx < bx + bw + 4 && lx + w + 4 > bx && Math.abs(ly - by) < 15));
        if (!spot) continue;
        boxes.push([spot[0], spot[1], w, n.label]);
        ctx.strokeStyle = "rgba(16,12,11,0.9)";
        ctx.lineWidth = 3.5;
        ctx.strokeText(n.label, spot[0], spot[1]);
        ctx.fillStyle = "#f2e8d5";
        ctx.fillText(n.label, spot[0], spot[1]);
      }
    };
    dirty.current = true;
    frame = requestAnimationFrame(render);
    document.fonts.ready.then(() => (dirty.current = true));
    return () => cancelAnimationFrame(frame);
  }, [base, project, size, compact]);

  const pick = (e: React.MouseEvent) => {
    const rect = canvas.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let best: { node: MapNode; x: number; y: number } | null = null;
    let dist = Infinity;
    const placed = spread(nodes, (p) => transform.current.apply(project(p) as [number, number]));
    for (const node of nodes) {
      const [x, y] = placed.get(coordKey(node))!;
      const d = Math.hypot(x - mx, y - my);
      if (d <= Math.max(node.r, 6) + 4 && d < dist) {
        dist = d;
        best = { node, x, y };
      }
    }
    return best;
  };

  const zoomBy = (k: number) => select(canvas.current!).call(behaviour.current!.scaleBy, k);

  return (
    <div className={`atlas${compact ? " compact" : ""}`} ref={wrap}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        tabIndex={0}
        style={{ cursor: hover && onNodeClick ? "pointer" : "grab" }}
        onMouseMove={(e) => setHover(pick(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const hit = pick(e);
          if (hit) onNodeClick?.(hit.node.id);
        }}
        onKeyDown={(e) => {
          const pan: Record<string, [number, number]> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
          if (e.key === "+" || e.key === "=") zoomBy(1.4);
          else if (e.key === "-") zoomBy(1 / 1.4);
          else if (pan[e.key]) {
            const k = transform.current.k;
            select(canvas.current!).call(behaviour.current!.translateBy, pan[e.key][0] / k, pan[e.key][1] / k);
          } else return;
          e.preventDefault();
        }}
      />
      {hover && (
        <div className="map-tip" style={{ left: Math.min(hover.x + 14, size.w - 200), top: hover.y + 12 }}>
          <strong>{hover.node.label}</strong>
          <span className="mono">{hover.node.detail}</span>
        </div>
      )}
      <div className="map-tools">
        <button type="button" className="icon-btn" onClick={() => zoomBy(1.5)} aria-label="Zoom in"><Plus size={14} /></button>
        <button type="button" className="icon-btn" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out"><Minus size={14} /></button>
        {compact ? (
          <button type="button" className="icon-btn" onClick={() => frameBounds(focusRef.current?.length ? focusRef.current : ITALY)} aria-label="Fit route"><Locate size={14} /></button>
        ) : (
          <>
            <button type="button" className="text-btn" onClick={() => frameBounds(ITALY)}>Italy</button>
            <button type="button" className="text-btn" onClick={() => frameBounds(EUROPE)}>Europe</button>
            <button type="button" className="text-btn" onClick={() => frameBounds(focusRef.current?.length ? focusRef.current : nodes)}>Fit all</button>
          </>
        )}
      </div>
    </div>
  );
}
