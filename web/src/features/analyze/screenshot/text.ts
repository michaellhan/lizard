// The picture's lines of text, from its ink (ink.ts) and an OCR: each line the ink shows is read on its own, cut out,
// turned dark on light and drawn at the height the OCR reads best, and again at another height where the first reading
// wasn't sure. The whole picture is read once too, for what the line finder missed, and as a second opinion: a number
// both readings agree on is surer than either alone. The OCR is a function given from outside (the browser's worker in
// ocr.ts, Tesseract in Node for the tests and the folder reader), so both run this same code.
import type { Box } from "./glyph";
import type { Img } from "./image";
import { inkPicture, sizeOf, textLines, type Ink, type InkLine, type Mark } from "./ink";
import { amountsIn, type OcrLine, type OcrWord } from "./numbers";
import { linesOf, type TBlock } from "./ocrPrep";

/** "line": the picture is one line of text; "sparse": text anywhere on it. Dark on light, either way. */
export type OcrMode = "line" | "sparse";
export type Ocr = (img: Img, mode: OcrMode) => Promise<readonly TBlock[] | null>;

const MARGIN = 12;
/** how tall a line is drawn for the OCR, px, and how tall the second time */
const TALL = 32;
const TALLER = 44;

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** One line read at one height: its words in the picture's own pixels. */
async function readLine(k: Ink, l: InkLine, tall: number, ocr: Ocr): Promise<OcrLine | null> {
  const scale = Math.min(6, tall / l.box.h);
  const got = linesOf(await ocr(inkPicture(k, scale, l, MARGIN, tall === TALL), "line"), 1);
  const words: OcrWord[] = got
    .flatMap((x) => x.words)
    .map((w) => ({ ...w, box: { x: l.box.x + (w.box.x - MARGIN) / scale, y: l.box.y + (w.box.y - MARGIN) / scale, w: w.box.w / scale, h: w.box.h / scale } }))
    .map((w) => withPoints(w, l));
  if (!words.length) return null;
  return { text: words.map((w) => w.text).join(" "), conf: Math.min(...words.map((w) => w.conf)), box: l.box, words };
}

/** A number with the point the OCR dropped put back: the ink has a low mark between two of its digits. Where the marks
 * can't be matched to the characters one to one, the word is left as read and marked unsure. */
export function withPoints(w: OcrWord, l: Pick<InkLine, "letters" | "low">): OcrWord {
  if (!/\d.*\d/.test(w.text)) return w;
  const inside = (m: Mark) => m.x + m.w / 2 >= w.box.x - 1 && m.x + m.w / 2 <= w.box.x + w.box.w + 1;
  const letters = l.letters.filter(inside);
  if (!letters.length) return w;
  const tall = Math.max(...letters.map((m) => m.h)), foot = Math.max(...letters.map((m) => m.y + m.h));
  // (a point or a comma: on the foot of the line, no wider than it is tall or so; not a dash, not an i's dot)
  const points = l.low.filter((m) => inside(m) && m.y + m.h / 2 > foot - 0.3 * tall && m.w <= 0.4 * tall && m.x > letters[0]!.x && m.x < letters.at(-1)!.x);
  const read = [...w.text].filter((c) => c === "." || c === ",").length;
  if (points.length <= read) return w;
  // each point goes after as many characters as there are letters to its left, where those are figures one by one (two
  // that touch are one wide mark, and then the count says nothing)
  const chars = [...w.text].filter((c) => c !== "." && c !== ",");
  const after = points.map((p) => letters.filter((m) => m.x + m.w / 2 < p.x + p.w / 2));
  const clear = after.every((ms) => ms.every((m) => m.w <= 0.95 * tall) && /\d/.test(chars[ms.length - 1] ?? "") && /\d/.test(chars[ms.length] ?? ""));
  if (!clear) return { ...w, conf: Math.min(w.conf, 40) };
  const at = new Set(after.map((ms) => ms.length));
  return { ...w, text: chars.map((c, i) => (at.has(i) ? `.${c}` : c)).join(""), conf: Math.min(w.conf, 75) };
}

const MONEY = /[$€£¥₹]/;
/** The currency sign read as a figure put right, at a table that prints one before its amounts: "54.50" with as many
 * letters in the ink as that has figures is "$4.50" ("5", "8", "s" and "§" are what the OCR makes of "$"). Where the ink
 * can't be counted against the figures, the word is left as read and marked unsure. */
export function withSign(w: OcrWord, letters: readonly Mark[], sign: string): OcrWord {
  if (MONEY.test(w.text) || !/^[58sS§][oO]?\d[\d.,]*$/.test(w.text)) return w;
  const there = letters.filter((m) => m.x + m.w / 2 >= w.box.x - 1 && m.x + m.w / 2 <= w.box.x + w.box.w + 1).length;
  const chars = [...w.text].filter((c) => c !== "." && c !== ",").length;
  const text = sign + w.text.slice(1).replace(/^[oO]0?(?=[.,]|\d)/, "0");
  if (there === chars) return { ...w, text, conf: Math.min(w.conf, 75) };
  return /^[sS§]/.test(w.text) ? { ...w, text, conf: Math.min(w.conf, 45) } : there === chars + 1 ? w : { ...w, conf: Math.min(w.conf, 45) };
}

/** The unit misread after a figure put right, at a table that shows big blinds: "66 EB", "66 8B". */
export function withUnit(words: readonly OcrWord[]): OcrWord[] {
  return words.map((w, i) => (i > 0 && /^\d[\d.,]*$/.test(words[i - 1]!.text) && /^[BE8R]{2}$/i.test(w.text) && !/^bb$/i.test(w.text) ? { ...w, text: "BB", conf: Math.min(w.conf, 75) } : w));
}

/** Whether a table shows big blinds: on at least three amounts, and on most. */
function inBigBlinds(lines: readonly OcrLine[]): boolean {
  const all = lines.flatMap((l) => (l.text.includes("/") ? [] : amountsIn(l))).filter((a) => a.amount.unit === "bb" || a.amount.value >= 10);
  const bb = all.filter((a) => a.amount.unit === "bb").length;
  return bb >= 3 && bb >= 0.6 * all.length;
}

/** The sign a table prints before its amounts, or null: on at least three, and on most. */
function signOf(lines: readonly OcrLine[]): string | null {
  const all = lines.flatMap((l) => (l.text.includes("/") ? [] : amountsIn(l))).filter((a) => a.amount.unit === "money");
  const signed = all.flatMap((a) => a.amount.currency ?? []);
  return signed.length >= 3 && signed.length >= 0.6 * all.length ? signed[0]! : null;
}

const same = (a: OcrLine, b: OcrLine) => {
  const x = amountsIn(a), y = amountsIn(b);
  return x.length === y.length && x.every((v, i) => v.amount.value === y[i]!.amount.value && v.amount.unit === y[i]!.amount.unit);
};
const isNumber = (l: OcrLine) => /\d/.test(l.text);

/** The part of a line that lies in a box (the whole picture's reading takes words far apart as one line). */
function within(o: OcrLine, b: Box): OcrLine | null {
  const words = o.words.filter((w) => w.box.x + w.box.w / 2 >= b.x - 2 && w.box.x + w.box.w / 2 <= b.x + b.w + 2);
  return words.length === o.words.length ? o : words.length ? { ...o, words, text: words.map((w) => w.text).join(" "), conf: Math.min(...words.map((w) => w.conf)) } : null;
}

/** Every line of text the picture shows. */
export async function readLines(k: Ink, ocr: Ocr, step: (done: number) => void = () => undefined): Promise<OcrLine[]> {
  const s = sizeOf(k);
  const scale = Math.max(k.width, k.height) <= 1400 ? 2 : 1;
  const whole = linesOf(await ocr(inkPicture(k, scale), "sparse"), scale);
  const found = textLines(k, s);
  const out: OcrLine[] = [];
  const ink = new Map<Box, InkLine>(found.map((l) => [l.box, l]));
  const usedWhole = new Set<OcrLine>();
  for (const [i, l] of found.entries()) {
    step((i + 1) / (found.length + 1));
    let first = await readLine(k, l, TALL, ocr);
    // what the whole picture's reading has in the same place
    const there = whole.filter((o) => overlap(o.box, l.box) >= 0.5 * Math.min(o.box.w * o.box.h, l.box.w * l.box.h));
    there.forEach((o) => usedWhole.add(o));
    const other = there.length === 1 ? within(there[0]!, l.box) : null;
    first ??= (await readLine(k, l, TALLER, ocr)) ?? other;
    if (!first) continue;
    if (other && isNumber(first) && same(first, other) && amountsIn(first).length) {
      out.push({ ...first, conf: Math.max(first.conf, other.conf), words: first.words.map((w) => ({ ...w, conf: Math.max(w.conf, Math.min(95, other.conf)) })) });
      continue;
    }
    if (first.conf >= 88 && (!isNumber(first) || !other || other.conf < 60)) {
      out.push(first);
      continue;
    }
    // unsure, or the two disagree: a third reading, and the one two of them agree on, or else the surest
    const second = await readLine(k, l, TALLER, ocr);
    const reads = [first, second, other].filter((x): x is OcrLine => !!x);
    const agreed = isNumber(first) ? reads.find((a) => amountsIn(a).length > 0 && reads.some((b) => b !== a && same(a, b))) : undefined;
    if (agreed) out.push({ ...agreed, box: l.box, words: agreed.words.map((w) => ({ ...w, conf: Math.max(w.conf, 80) })), conf: Math.max(agreed.conf, 80) });
    else {
      // (a reading with an amount in it beats one without)
      const best = [...reads].sort((a, b) => Number(amountsIn(b).length > 0) - Number(amountsIn(a).length > 0) || b.conf - a.conf)[0]!;
      // (as many amounts in each and not the same ones: a figure read two ways)
      const split = amountsIn(best).length > 0 && reads.some((b) => b !== best && amountsIn(b).length === amountsIn(best).length && !same(b, best));
      out.push({ ...best, box: l.box, ...(split ? { conf: Math.min(best.conf, 45), words: best.words.map((w) => ({ ...w, conf: Math.min(w.conf, 45) })) } : {}) });
    }
  }
  // what no line of the ink holds
  // (a few letters in a box too narrow for them are a stroke misread)
  for (const o of whole) if (!usedWhole.has(o) && o.conf >= 30) out.push(o);
  const sign = signOf(out);
  const bigBlinds = !sign && inBigBlinds(out);
  return out
    .filter((o) => o.box.w >= 0.2 * o.box.h * o.text.length)
    .map((l) => {
      const letters = ink.get(l.box)?.letters;
      if (!(sign && letters) && !bigBlinds) return l;
      const words = sign && letters ? l.words.map((w) => withSign(w, letters, sign)) : withUnit(l.words);
      return words.some((w, i) => w !== l.words[i]) ? { ...l, words, text: words.map((w) => w.text).join(" "), conf: Math.min(l.conf, ...words.map((w) => w.conf)) } : l;
    })
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}
