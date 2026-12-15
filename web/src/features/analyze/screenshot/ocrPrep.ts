// What the OCR gives back, as lines: Tesseract's blocks of words turned into lines of text in the picture's own
// coordinates. Pure. (What it is given is drawn from the picture's ink: ink.ts and text.ts.)
import type { Box } from "./glyph";
import type { OcrLine, OcrWord } from "./numbers";

interface TBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** Tesseract.js's blocks, as much of them as is read here. */
export interface TBlock {
  paragraphs: { lines: { text: string; confidence: number; bbox: TBox; words: { text: string; confidence: number; bbox: TBox }[] }[] }[];
}

const toBox = (b: TBox, scale: number): Box => ({ x: b.x0 / scale, y: b.y0 / scale, w: (b.x1 - b.x0) / scale, h: (b.y1 - b.y0) / scale });

/** The blocks' lines, in the original picture's pixels; empty words dropped. A line Tesseract joined across a wide gap
 * (two seats' stacks on one row, say) is split there. */
export function linesOf(blocks: readonly TBlock[] | null | undefined, scale: number): OcrLine[] {
  const out: OcrLine[] = [];
  for (const b of blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines) {
        const words: OcrWord[] = l.words.map((w) => ({ text: w.text.trim(), conf: w.confidence, box: toBox(w.bbox, scale) })).filter((w) => w.text);
        let part: OcrWord[] = [];
        const flush = () => {
          if (!part.length) return;
          const x0 = Math.min(...part.map((w) => w.box.x)), y0 = Math.min(...part.map((w) => w.box.y));
          const x1 = Math.max(...part.map((w) => w.box.x + w.box.w)), y1 = Math.max(...part.map((w) => w.box.y + w.box.h));
          out.push({ text: part.map((w) => w.text).join(" "), conf: Math.min(...part.map((w) => w.conf)), box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, words: part });
          part = [];
        };
        for (const w of words) {
          const prev = part.at(-1);
          if (prev && w.box.x - (prev.box.x + prev.box.w) > 3 * Math.max(prev.box.h, w.box.h)) flush();
          part.push(w);
        }
        flush();
      }
  return out;
}
