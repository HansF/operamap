import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { SPEEDS, type TimelineState } from "../lib/useTimeline";

interface Props {
  clock: TimelineState;
  min: number;
  max: number;
  step: number;
  readout: string;
  valueText: string;
  ticks: { at: number; color: string; weight?: number }[];
  startLabel: string;
  endLabel: string;
}

export function Timeline({ clock, min, max, step, readout, valueText, ticks, startLabel, endLabel }: Props) {
  const span = max - min || 1;
  return (
    <div className="timeline" role="group" aria-label="Timeline controls">
      <div className="transport">
        <button type="button" className="icon-btn" onClick={clock.reset} aria-label="Back to the beginning">
          <SkipBack size={15} />
        </button>
        <button type="button" className="play-btn" onClick={clock.toggle} aria-label={clock.playing ? "Pause" : "Play"}>
          {clock.playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <button type="button" className="icon-btn" onClick={() => clock.seek(max)} aria-label="Jump to the end">
          <SkipForward size={15} />
        </button>
      </div>
      <output className="year-readout">{readout}</output>
      <div className="scrubber">
        <svg className="ticks" viewBox="0 0 1000 18" preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((k, i) => (
            <rect
              key={i}
              x={((k.at - min) / span) * 996}
              y={18 - 18 * (k.weight ?? 0.7)}
              width={3}
              height={18 * (k.weight ?? 0.7)}
              fill={k.color}
              opacity={k.at <= clock.t ? 1 : 0.3}
            />
          ))}
        </svg>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={clock.t}
          onChange={(e) => clock.seek(Number(e.target.value))}
          aria-label="Timeline position"
          aria-valuetext={valueText}
          style={{ "--fill": `${((clock.t - min) / span) * 100}%` } as React.CSSProperties}
        />
        <div className="scrub-ends mono">
          <span>{startLabel}</span>
          <span>{endLabel}</span>
        </div>
      </div>
      <div className="segmented" role="group" aria-label="Playback speed">
        {SPEEDS.map((s) => (
          <button type="button" key={s} aria-pressed={clock.speed === s} onClick={() => clock.setSpeed(s)}>
            {s}x
          </button>
        ))}
      </div>
    </div>
  );
}
