import type { VerovioToolkit } from "verovio/esm";
import type { AriaIncipit } from "../types/opera";

export interface Note {
  id: string;
  midi: number;
  /** Position and length in quarter notes, independent of tempo. */
  start: number;
  length: number;
}

export type Engraving = { ok: true; svg: string; notes: Note[] } | { ok: false; reason: string };

let toolkit: Promise<VerovioToolkit> | null = null;
const cache = new WeakMap<AriaIncipit, Engraving>();

function getToolkit() {
  toolkit ??= Promise.all([import("verovio/wasm"), import("verovio/esm")]).then(async ([wasm, esm]) => {
    const tk = new esm.VerovioToolkit(await wasm.default());
    tk.setOptions({
      inputFrom: "pae",
      pageWidth: 1100,
      pageHeight: 60000,
      adjustPageHeight: true,
      pageMarginTop: 20,
      pageMarginBottom: 20,
      pageMarginLeft: 10,
      pageMarginRight: 10,
      scale: 50,
      header: "none",
      footer: "none",
      svgViewBox: true,
    });
    return tk;
  });
  toolkit.catch(() => (toolkit = null));
  return toolkit;
}

export const paeDocument = (a: AriaIncipit) =>
  [`@clef:${a.clef}`, `@keysig:${a.keysig}`, `@timesig:${a.timesig}`, `@data:${a.pae}`].join("\n");

export async function engrave(aria: AriaIncipit): Promise<Engraving> {
  const hit = cache.get(aria);
  if (hit) return hit;
  let tk: VerovioToolkit;
  try {
    tk = await getToolkit();
  } catch (e) {
    return { ok: false, reason: `The engraver failed to start: ${String(e)}` };
  }
  let result: Engraving;
  try {
    // Everything below is synchronous: the toolkit is shared and holds one document at a time.
    if (!aria.pae?.trim() || !tk.loadData(paeDocument(aria))) {
      result = { ok: false, reason: "Verovio could not parse this incipit." };
    } else {
      const svg = tk.renderToSVG(1);
      const notes: Note[] = [];
      // The timemap is expressed at 120 bpm, i.e. 500 ms per quarter note.
      for (const entry of tk.renderToTimemap() ?? []) {
        for (const id of entry.on ?? []) {
          const v = tk.getMIDIValuesForElement(id) as { pitch?: number; duration?: number };
          if (!v.pitch) continue;
          notes.push({ id, midi: v.pitch, start: entry.qstamp ?? 0, length: Math.max(0.125, (v.duration ?? 0) / 500) });
        }
      }
      result = { ok: true, svg, notes };
    }
  } catch (e) {
    toolkit = null; // A WASM abort can poison the instance; start a fresh one next time.
    result = { ok: false, reason: `Engraving error: ${String(e)}` };
  }
  cache.set(aria, result);
  return result;
}
