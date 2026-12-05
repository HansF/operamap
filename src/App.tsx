import { Map as MapIcon, Music4, Users } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Status } from "./components/Common";
import { useData } from "./lib/data";
import { fmt } from "./lib/util";

const DiffusionView = lazy(() => import("./views/DiffusionView"));
const NetworkView = lazy(() => import("./views/NetworkView"));
const AriaView = lazy(() => import("./views/AriaView"));

const VIEWS = [
  { id: "map", label: "Diffusion Atlas", icon: MapIcon, View: DiffusionView },
  { id: "network", label: "Singers & Divas", icon: Users, View: NetworkView },
  { id: "arias", label: "Aria Wall", icon: Music4, View: AriaView },
];

const COUNT_LABELS = [
  ["works", "works"],
  ["librettos", "librettos"],
  ["performances", "performances"],
  ["theaters", "theatres"],
  ["people", "people"],
  ["cast_links", "cast links"],
  ["arias", "arias"],
] as const;

const fromHash = () => VIEWS.find((v) => `#${v.id}` === location.hash)?.id ?? "map";

export default function App() {
  const [view, setView] = useState(fromHash);
  const { data: meta, error } = useData("meta");
  useEffect(() => {
    const sync = () => setView(fromHash());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const { View } = VIEWS.find((v) => v.id === view)!;

  return (
    <div className="app">
      <header className="masthead">
        <div className="brand">
          <h1>Italian Opera <em>Universe</em></h1>
          <p className="mono">{meta ? `${meta.year_min}–${meta.year_max}` : "1600–1900"} · an archival atlas</p>
        </div>
        <nav aria-label="Exploration views">
          {VIEWS.map((v) => (
            <a key={v.id} href={`#${v.id}`} aria-current={view === v.id ? "page" : undefined}>
              <v.icon size={15} aria-hidden="true" />
              <span>{v.label}</span>
            </a>
          ))}
        </nav>
        <div className="stats">
          {meta ? (
            <>
              <dl>
                {COUNT_LABELS.map(([key, label]) => (
                  <div key={key}><dt>{label}</dt><dd>{fmt.format(meta.counts[key])}</dd></div>
                ))}
              </dl>
              <p className={`badge mono${meta.is_seed ? " seed" : ""}`}
                title={`Corago ${meta.corago_version} · generated ${meta.generated_at}`}>
                {meta.is_seed ? "Seed fixtures" : "Corago + RISM"}
              </p>
            </>
          ) : (
            <p className="mono muted">{error ? "dataset statistics unavailable" : "reading catalogue…"}</p>
          )}
        </div>
      </header>
      <main>
        <Suspense fallback={<Status error={null} what="reading room" />}>
          <View />
        </Suspense>
      </main>
    </div>
  );
}
