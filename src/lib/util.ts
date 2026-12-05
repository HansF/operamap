export const fmt = new Intl.NumberFormat("en-GB");

/** Accent- and case-insensitive text used for all search boxes. */
export const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export const matches = (query: string, ...fields: (string | null | undefined)[]) => {
  if (!query.trim()) return true;
  const hay = fold(fields.filter(Boolean).join(" "));
  return fold(query).split(/\s+/).every((w) => hay.includes(w));
};

/** "1607-02-24" → 1607.15; bare years stay whole. */
export function fractionalYear(date: string | null | undefined, year: number): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  if (!m || Number(m[1]) !== year) return year;
  return year + Math.min(0.999, ((Number(m[2]) - 1) * 30.44 + Number(m[3]) - 1) / 365);
}

export const PALETTE = [
  "#d9b26a", "#d4545c", "#6fb3a8", "#a58ad0", "#e0885a", "#7ea6d9",
  "#b9c76b", "#d983ac", "#5fc2cf", "#c9b8a0", "#8fbf7f", "#e3c9f0",
];

export const VOICE_COLORS: Record<string, string> = {
  Soprano: "#e0707a",
  "Mezzo-Soprano": "#d983ac",
  Contralto: "#a58ad0",
  Castrato: "#e8c477",
  Tenor: "#6fb3a8",
  Baritone: "#7ea6d9",
  Bass: "#b9c76b",
};
export const COMPOSER_COLOR = "#efe4cd";
export const voiceColor = (v: string | null | undefined) =>
  v ? (VOICE_COLORS[v] ?? "#c9b8a0") : COMPOSER_COLOR;

export const validCoord = (p: { lat: number; lon: number }) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 85 && Math.abs(p.lon) <= 180;

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
