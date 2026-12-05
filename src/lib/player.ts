import * as Tone from "tone";
import type { Note } from "./verovio";

let synth: Tone.PolySynth | null = null;
let part: Tone.Part | null = null;
let run = 0;

function voice() {
  if (synth) return synth;
  const hall = new Tone.Freeverb({ roomSize: 0.76, dampening: 3200, wet: 0.24 }).toDestination();
  const vibrato = new Tone.Vibrato({ frequency: 5.4, depth: 0.07 }).connect(hall);
  synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "custom", partials: [1, 0.42, 0.22, 0.09, 0.05] },
    envelope: { attack: 0.035, decay: 0.12, sustain: 0.75, release: 0.28 },
    volume: -10,
  }).connect(vibrato);
  return synth;
}

export function stop() {
  run++;
  const transport = Tone.getTransport();
  transport.stop();
  transport.cancel();
  Tone.getDraw().cancel();
  part?.dispose();
  part = null;
  synth?.releaseAll();
}

export function setTempo(bpm: number) {
  Tone.getTransport().bpm.value = bpm;
}

export async function play(notes: Note[], bpm: number, onNote: (id: string) => void, onEnd: () => void) {
  stop();
  const mine = run;
  await Tone.start();
  if (mine !== run) return;
  const instrument = voice();
  const transport = Tone.getTransport();
  setTempo(bpm);
  // Scheduling in ticks lets the tempo slider act while the phrase is sounding.
  const ticks = (quarters: number) => Math.round(quarters * transport.PPQ);
  part = new Tone.Part(
    (time, ev: { time: string; note: Note }) => {
      const seconds = Tone.Ticks(ticks(ev.note.length)).toSeconds();
      instrument.triggerAttackRelease(Tone.Frequency(ev.note.midi, "midi").toFrequency(), seconds * 0.94, time);
      Tone.getDraw().schedule(() => mine === run && onNote(ev.note.id), time);
    },
    notes.map((note) => ({ time: `${ticks(note.start)}i`, note })),
  ).start(0);
  const end = Math.max(...notes.map((n) => n.start + n.length));
  transport.scheduleOnce(() => {
    // Leave the release tail ringing; only reset the clock.
    setTimeout(() => {
      if (mine !== run) return;
      stop();
      onEnd();
    }, 120);
  }, `${ticks(end)}i`);
  transport.start("+0.05", 0);
}
