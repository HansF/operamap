import { useCallback, useEffect, useState } from "react";

export const SPEEDS = [1, 2, 4] as const;

export interface TimelineState {
  t: number;
  playing: boolean;
  speed: number;
  seek: (t: number) => void;
  toggle: () => void;
  reset: () => void;
  setSpeed: (s: number) => void;
}

/** A clock running from `min` to `max` at `rate` units per second (×speed). Resets when `resetKey` changes. */
export function useTimeline(min: number, max: number, rate: number, resetKey: string): TimelineState {
  const [state, setState] = useState({ key: resetKey, t: min, playing: false });
  const [speed, setSpeed] = useState(1);
  // Derive during render so a new selection never paints one frame with the old clock.
  const current = state.key === resetKey ? state : { key: resetKey, t: min, playing: false };
  if (current !== state) setState(current);
  const t = Math.min(max, Math.max(min, current.t));

  useEffect(() => {
    if (!current.playing) return;
    let last = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      // ~30 updates per second is smooth enough and keeps React work low.
      if (dt >= 0.032) {
        last = now;
        setState((s) => {
          const next = Math.min(max, s.t + dt * rate * speed);
          return { ...s, t: next, playing: s.playing && next < max };
        });
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [current.playing, max, rate, speed]);

  const seek = useCallback((v: number) => setState((s) => ({ ...s, t: v, playing: false })), []);
  const toggle = useCallback(
    () => setState((s) => ({ ...s, t: !s.playing && s.t >= max ? min : s.t, playing: !s.playing && max > min })),
    [min, max],
  );
  const reset = useCallback(() => setState((s) => ({ ...s, t: min, playing: false })), [min]);

  return { t, playing: current.playing, speed, seek, toggle, reset, setSpeed };
}
