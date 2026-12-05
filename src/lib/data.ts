import { useEffect, useState } from "react";
import type {
  AriaIncipitsFile,
  DiffusionLibrettosFile,
  DiffusionWorksFile,
  OperaMeta,
  RegionalHeatmap,
  SingerNetwork,
  TheatersFile,
} from "../types/opera";

interface Files {
  meta: OperaMeta;
  theaters: TheatersFile;
  diffusion_works: DiffusionWorksFile;
  diffusion_librettos: DiffusionLibrettosFile;
  regional_heatmap: RegionalHeatmap;
  singer_network: SingerNetwork;
  aria_incipits: AriaIncipitsFile;
}

const cache = new Map<keyof Files, Promise<unknown>>();

function load<K extends keyof Files>(name: K): Promise<Files[K]> {
  let p = cache.get(name);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}data/${name}.json`, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`${name}.json: HTTP ${r.status}`);
      return r.json();
    });
    p.catch(() => cache.delete(name));
    cache.set(name, p);
  }
  return p as Promise<Files[K]>;
}

export interface Loaded<T> {
  data: T | null;
  error: string | null;
}

export function useData<K extends keyof Files>(name: K): Loaded<Files[K]> {
  const [state, setState] = useState<Loaded<Files[K]>>({ data: null, error: null });
  useEffect(() => {
    let live = true;
    load(name).then(
      (data) => live && setState({ data, error: null }),
      (e: unknown) => live && setState({ data: null, error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [name]);
  return state;
}
