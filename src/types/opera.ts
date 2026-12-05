// Mirrors CONTRACT.md §2 — keep in sync with the data contract.
export interface OperaMeta {
  generated_at: string; // ISO 8601 UTC timestamp, e.g. "2026-12-05T13:25:00Z"
  corago_version: string;
  is_seed: boolean;
  counts: {
    works: number;
    librettos: number;
    performances: number;
    people: number;
    theaters: number;
    cast_links: number;
    arias: number;
  };
  year_min: number;
  year_max: number;
  genres: string[];
  cities: string[];
}

export interface Theater {
  theater_id: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  opened_year: number | null;
  event_count: number;
}
export type TheatersFile = Theater[];

export interface WorkDiffusionEvent {
  event_id: string;
  theater_id: string;
  theater_name: string;
  city: string;
  lat: number;
  lon: number;
  year: number;
  date: string; // ISO date "YYYY-MM-DD" or "YYYY"
  season: string | null;
  is_premiere: boolean;
  origin_theater_id: string;
  delta_years: number; // >= 0, years elapsed since premiere_year
}

export interface DiffusionWork {
  work_id: string;
  title: string;
  composer: string;
  genre: string;
  premiere_year: number;
  premiere_theater_id: string;
  total_events: number;
  events: WorkDiffusionEvent[]; // sorted chronologically ascending
}
export type DiffusionWorksFile = DiffusionWork[];

export interface LibrettoSetting {
  work_id: string;
  title: string;
  composer: string;
  year: number;
  theater_id: string;
  theater_name: string;
  city: string;
  lat: number;
  lon: number;
  is_first: boolean;
  origin_theater_id: string;
  delta_years: number; // >= 0, years elapsed since first_year
}

export interface DiffusionLibretto {
  libretto_id: string;
  title: string;
  librettist: string;
  composer_count: number;
  first_year: number;
  settings: LibrettoSetting[]; // sorted chronologically ascending
}
export type DiffusionLibrettosFile = DiffusionLibretto[];

export interface DecadeBucket {
  count: number;
  genres: Record<string, number>;
}

export interface CityHeatmapEntry {
  city: string;
  lat: number;
  lon: number;
  total: number;
  by_decade: Record<string, DecadeBucket>; // decade string keys e.g. "1630", "1740"
}

export interface RegionalHeatmap {
  decades: number[]; // sorted ascending e.g. [1630, 1640, ..., 1900]
  cities: CityHeatmapEntry[];
}

export interface SingerItineraryStop {
  year: number;
  theater_id: string;
  theater_name: string;
  city: string;
  lat: number;
  lon: number;
  work_title: string;
  composer: string;
  character_name: string | null;
}

export interface SingerNetworkNode {
  id: string;
  name: string;
  role: "singer" | "composer";
  voice_type: string | null; // null for composers; e.g. "Castrato", "Soprano", "Mezzo-Soprano"
  era: string; // e.g. "1720-1760"
  event_count: number;
  cities: string[];
  itinerary: SingerItineraryStop[]; // sorted chronologically ascending
}

export interface SingerNetworkEdge {
  source: string; // node.id
  target: string; // node.id
  type: "co_star" | "tailored_role";
  weight: number;
  shared_works: string[];
}

export interface SingerNetwork {
  nodes: SingerNetworkNode[];
  edges: SingerNetworkEdge[];
}

export interface AriaIncipit {
  rism_id: string;
  title: string;
  composer: string;
  opera_title: string;
  character: string | null;
  voice_type: string;
  city: string;
  decade: number; // e.g. 1730, 1780, 1850
  year: number | null;
  scoring: string | null;
  clef: string;
  keysig: string;
  timesig: string;
  pae: string;
  source_url: string;
}
export type AriaIncipitsFile = AriaIncipit[];
