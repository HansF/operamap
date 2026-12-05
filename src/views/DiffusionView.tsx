import { useState } from "react";
import type { Place } from "../components/TheaterDrawer";
import TheaterDrawer from "../components/TheaterDrawer";
import HeatMode from "./HeatMode";
import { LibrettoMode, WorkMode } from "./ArcModes";

const MODES = [
  { id: "work", label: "Single-work diffusion", sub: "Premiere → revivals" },
  { id: "libretto", label: "Libretto mutation", sub: "One text, many composers" },
  { id: "wave", label: "Regional wave", sub: "Genre heatmap by decade" },
] as const;

export default function DiffusionView() {
  const [mode, setMode] = useState<(typeof MODES)[number]["id"]>("work");
  const [place, setPlace] = useState<Place | null>(null);
  return (
    <section className="view" aria-label="Spatiotemporal diffusion map">
      <div className="modebar" role="group" aria-label="Diffusion mode">
        {MODES.map((m, i) => (
          <button type="button" key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
            <span className="mono">{"ABC"[i]}</span>
            <span><strong>{m.label}</strong><small>{m.sub}</small></span>
          </button>
        ))}
      </div>
      {mode === "work" && <WorkMode onPlace={setPlace} />}
      {mode === "libretto" && <LibrettoMode onPlace={setPlace} />}
      {mode === "wave" && <HeatMode onPlace={setPlace} />}
      {place && <TheaterDrawer place={place} onPlace={setPlace} onClose={() => setPlace(null)} />}
    </section>
  );
}
