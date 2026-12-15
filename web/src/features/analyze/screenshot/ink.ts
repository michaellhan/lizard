// The picture's text, taken off whatever it stands on: every mark against its own background, whichever of the two is
// the lighter and however dimmed the seat is, drawn black on white for the OCR. Built from the one-colour regions the
// card scan cuts the picture into (image.ts): the big ones are grounds (the felt, a seat's plate, a chip's pill, a
// label's tag), what's left between them is ink, in connected marks. Marks too big or too round to be letters (chips,
// frames, card backs, the table's rim) are left out, as noise to the OCR. Also says what each line of text stands on and
// how strongly it shows, which tells a seat's stack from a bet on the felt, and a folded, dimmed seat from a live one.
import type { Box } from "./glyph";
import type { Img, Region } from "./image";

export interface Ink {
  width: number;
  height: number;
  /** 0 (none) to 255, row by row */
  ink: Uint8ClampedArray;
  /** the marks kept, each a letter or a piece of one */
  marks: Mark[];
  /** the mark each pixel belongs to: its place in marks, or -1 */
  markAt: Int32Array;
  /** the ground under a box of text: the region most of its edge lies on (null off the picture) */
  ground(box: Box): Region | null;
  /** how far the text in a box stands out from its ground, 0 to 255 */
  contrast(box: Box): number;
  /** solid shapes standing on the felt that hold no text: card backs, chips, avatars */
  shapes: Shape[];
}

export interface Mark extends Box {
  /** the most any of its pixels differs from the ground */
  strength: number;
}

export interface Shape extends Box {
  /** the share of its box it fills */
  fill: number;
}

/** How much bigger than a 1000-pixel-wide picture this one is, at least 1: sizes below are for that width. */
export const sizeOf = (img: { width: number; height: number }) => Math.max(1, Math.max(img.width, img.height) / 1100);

const GROUND = 220; // px a one-colour region needs to be something text stands on
const FAINT = 26; // a mark differing less than this from its ground is the ground's own texture

export function inkOf(img: Img, labels: Int32Array, regions: readonly Region[], cover: readonly Box[]): Ink {
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const s = sizeOf(img);
  const isGround = regions.map((r) => r.count >= GROUND * s * s && Math.min(r.x1 - r.x0, r.y1 - r.y0) >= 9 * s);
  // each pixel's ground: its own region where that is one, else the nearest one's (grown outwards from all at once)
  const owner = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++)
    if (isGround[labels[i]!]) {
      owner[i] = labels[i]!;
      const x = i % w;
      // (only the edge of a ground grows)
      if ((x > 0 && !isGround[labels[i - 1]!]) || (x < w - 1 && !isGround[labels[i + 1]!]) || (i >= w && !isGround[labels[i - w]!]) || (i < n - w && !isGround[labels[i + w]!])) queue[tail++] = i;
    }
  while (head < tail) {
    const p = queue[head++]!;
    const x = p % w;
    const grow = (q: number) => {
      if (owner[q] !== -1) return;
      owner[q] = owner[p]!;
      queue[tail++] = q;
    };
    if (x > 0) grow(p - 1);
    if (x < w - 1) grow(p + 1);
    if (p >= w) grow(p - w);
    if (p < n - w) grow(p + w);
  }
  const covered = new Uint8Array(n);
  for (const b of cover) {
    const x0 = Math.max(0, Math.floor(b.x) - 2), y0 = Math.max(0, Math.floor(b.y) - 2);
    const x1 = Math.min(w - 1, Math.ceil(b.x + b.w) + 2), y1 = Math.min(h - 1, Math.ceil(b.y + b.h) + 2);
    for (let y = y0; y <= y1; y++) covered.fill(1, y * w + x0, y * w + x1 + 1);
  }
  // how far each pixel between the grounds is from its ground's colour
  const dist = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    if (owner[i] === -1 || isGround[labels[i]!] || covered[i]) continue;
    const g = regions[owner[i]!]!, o = i * 4;
    dist[i] = Math.max(Math.abs(d[o]! - g.r), Math.abs(d[o + 1]! - g.g), Math.abs(d[o + 2]! - g.b));
  }
  // the marks: connected pixels that differ from their ground
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  const raw: { box: Box; count: number; strength: number; px: number[] }[] = [];
  for (let i = 0; i < n; i++) {
    if (seen[i] || dist[i]! < FAINT) continue;
    let x0 = w, y0 = h, x1 = -1, y1 = -1, strength = 0;
    const px: number[] = [];
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p - x) / w;
      px.push(p);
      if (dist[p]! > strength) strength = dist[p]!;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (!seen[q] && dist[q]! >= FAINT) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    raw.push({ box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, count: px.length, strength, px });
  }
  // letters are about as tall as each other: what is far taller isn't one
  const tall = raw.filter((m) => m.box.h >= 5 * s && m.box.h <= 40 * s && m.count >= 8).map((m) => m.box.h).sort((a, b) => a - b);
  const usual = tall[Math.floor(tall.length / 2)] ?? 10 * s;
  const ink = new Uint8ClampedArray(n);
  const markAt = new Int32Array(n).fill(-1);
  const marks: Mark[] = [];
  for (const m of raw) {
    const { box: b } = m;
    const fill = m.count / (b.w * b.h);
    // the rounded corner or the side of a plate's border: a thin stroke round an empty box
    if (b.w >= 7 * s && b.h >= 7 * s && fill < 0.17) continue;
    if (b.h >= 1.3 * usual && b.w <= 2.2 * s && b.h > 13 * s) continue;
    if (m.strength < FAINT * 1.3 || b.h > Math.max(3 * usual, 24 * s) || b.w > 14 * usual) continue;
    // a chip, a pip or an icon: as wide as it is tall, solid, taller than the letters, and no letter as tall beside it
    if (b.h >= 1.7 * usual && fill >= 0.58 && b.w / b.h > 0.75 && b.w / b.h < 1.35 && !raw.some((o) => o !== m && Math.abs(o.box.h - b.h) <= 0.2 * b.h && Math.abs(o.box.y - b.y) <= 0.2 * b.h && Math.max(o.box.x - (b.x + b.w), b.x - (o.box.x + o.box.w)) <= 0.5 * b.h)) continue;
    for (const p of m.px) {
      ink[p] = Math.min(255, (dist[p]! / m.strength) * 275);
      markAt[p] = marks.length;
    }
    marks.push({ ...b, strength: m.strength });
  }
  return { width: w, height: h, ink, marks, markAt, ground, contrast, shapes: shapesOf(img, labels, regions, covered, s) };

  function ground(box: Box): Region | null {
    const votes = new Map<number, number>();
    const x0 = Math.round(box.x) - 2, x1 = Math.round(box.x + box.w) + 1, y0 = Math.round(box.y) - 2, y1 = Math.round(box.y + box.h) + 1;
    const vote = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const g = owner[y * w + x]!;
      if (g >= 0) votes.set(g, (votes.get(g) ?? 0) + 1);
    };
    for (let x = x0; x <= x1; x++) {
      vote(x, y0);
      vote(x, y1);
    }
    for (let y = y0; y <= y1; y++) {
      vote(x0, y);
      vote(x1, y);
    }
    const best = [...votes].sort((a, b) => b[1] - a[1])[0];
    return best ? regions[best[0]]! : null;
  }
  function contrast(box: Box): number {
    const in_ = marks.filter((m) => m.x < box.x + box.w && box.x < m.x + m.w && m.y < box.y + box.h && box.y < m.y + m.h).map((m) => m.strength).sort((a, b) => a - b);
    return in_[Math.floor(in_.length / 2)] ?? 0;
  }
}

/** Solid shapes smaller than a seat's plate that stand on their own: pixels of regions far smaller than the felt,
 * joined, where they fill their box. */
function shapesOf(img: Img, labels: Int32Array, regions: readonly Region[], covered: Uint8Array, s: number): Shape[] {
  const { width: w, height: h } = img;
  const n = w * h;
  // (the table, the page and the rim, even a short piece of it, are too big or too long to be part of one)
  const small = regions.map((r) => r.count < 0.004 * n && r.x1 - r.x0 < 70 * s && r.y1 - r.y0 < 70 * s);
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  const out: Shape[] = [];
  for (let i = 0; i < n; i++) {
    if (seen[i] || covered[i] || !small[labels[i]!]) continue;
    let x0 = w, y0 = h, x1 = -1, y1 = -1, count = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p - x) / w;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const go = (q: number) => {
        if (seen[q] || covered[q] || !small[labels[q]!]) return;
        seen[q] = 1;
        stack.push(q);
      };
      if (x > 0) go(p - 1);
      if (x < w - 1) go(p + 1);
      if (y > 0) go(p - w);
      if (y < h - 1) go(p + w);
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const fill = count / (bw * bh);
    if (bh >= 14 * s && bh <= 130 * s && bw >= 10 * s && bw <= 130 * s && fill >= 0.6) out.push({ x: x0, y: y0, w: bw, h: bh, fill });
  }
  return out;
}

/** The ink as a picture for the OCR, black on white, enlarged `scale` times (bilinear); `line`: that line's own marks
 * alone, with a white margin round them; `sharp`: the half-lit edges of the letters taken in, so ones that nearly touch
 * stand apart. */
export function inkPicture(k: Pick<Ink, "width" | "height" | "ink" | "marks" | "markAt">, scale: number, line?: InkLine, margin = 10, sharp = false): Img {
  const b = line?.box ?? { x: 0, y: 0, w: k.width, h: k.height };
  const m = line ? margin : 0;
  const own = line ? new Set([...line.letters, ...line.low]) : null;
  const W = Math.round(b.w * scale) + 2 * m, H = Math.round(b.h * scale) + 2 * m;
  const out = new Uint8ClampedArray(W * H * 4).fill(255);
  const at = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= k.width || y >= k.height) return 0;
    const p = y * k.width + x;
    return own && !own.has(k.marks[k.markAt[p]!]!) ? 0 : k.ink[p]!;
  };
  for (let y = m; y < H - m; y++) {
    const sy = b.y + (y - m + 0.5) / scale - 0.5, y0 = Math.floor(sy), fy = sy - y0;
    for (let x = m; x < W - m; x++) {
      const sx = b.x + (x - m + 0.5) / scale - 0.5, x0 = Math.floor(sx), fx = sx - x0;
      const v = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
      const o = (y * W + x) * 4;
      out[o] = out[o + 1] = out[o + 2] = 255 - (sharp ? Math.min(255, 280 * (v / 255) ** 1.6) : v);
    }
  }
  return { width: W, height: H, data: out };
}

/** A line of text as the ink shows it, before any letter is named. */
export interface InkLine {
  box: Box;
  /** its letters, left to right */
  letters: Mark[];
  /** its low marks (a decimal point, a comma), left to right */
  low: Mark[];
}

/** The marks put in lines: letters beside each other, level and about as tall, with less than a letter's height or so
 * between them (more only on the same ground). Left to right and top to bottom. */
export function textLines(k: Pick<Ink, "marks" | "ground">, s: number): InkLine[] {
  const letters = k.marks.filter((m) => m.h >= 5 * s).sort((a, b) => a.x - b.x);
  const low = k.marks.filter((m) => m.h < 5 * s);
  const ground = new Map<Mark, Region | null>(letters.map((m) => [m, k.ground(m)]));
  // (a felt lit from the middle is cut into bands: grounds of about one colour count as one)
  const alike = (a: Mark, b: Mark) => {
    const g = ground.get(a), q = ground.get(b);
    return !!g && !!q && (g === q || Math.max(Math.abs(g.r - q.r), Math.abs(g.g - q.g), Math.abs(g.b - q.b)) <= 45);
  };
  const up = letters.map((_, i) => i);
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i]!)));
  for (let i = 0; i < letters.length; i++)
    for (let j = i + 1; j < letters.length; j++) {
      const a = letters[i]!, b = letters[j]!;
      const h = Math.max(a.h, b.h), least = Math.min(a.h, b.h);
      const gap = b.x - (a.x + a.w);
      if (gap > 40 * s) break;
      if (least < 0.45 * h || gap > 1.15 * h) continue;
      const over = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (over < 0.6 * least) continue;
      if (gap <= 0.62 * h || alike(a, b)) up[find(i)] = find(j);
    }
  const sets = new Map<number, Mark[]>();
  letters.forEach((m, i) => sets.set(find(i), [...(sets.get(find(i)) ?? []), m]));
  const lines: InkLine[] = [...sets.values()].map((ms) => ({ box: around(ms), letters: ms, low: [] }));
  // a dot, a comma, a dash is a mark far lower than the letters: it joins the line it sits in, by place
  // (one far fainter than the letters is a JPEG's dust)
  const tall = (l: InkLine) => Math.max(...l.letters.map((m) => m.h));
  const strong = (l: InkLine) => l.letters.map((m) => m.strength).sort((a, b) => a - b)[l.letters.length >> 1]!;
  const home = (m: Mark, among: readonly InkLine[]) =>
    among.find((l) => {
      const h = tall(l), y = m.y + m.h / 2;
      return m.h < 0.5 * h && m.strength >= 0.5 * strong(l) && y >= l.box.y - 0.1 * h && y <= l.box.y + l.box.h + 0.3 * h && m.x >= l.box.x - 0.5 * h && m.x + m.w <= l.box.x + l.box.w + 0.5 * h;
    });
  const kept: InkLine[] = [];
  const small = lines.filter((l) => l.letters.length === 1);
  const rest = lines.filter((l) => l.letters.length > 1);
  for (const l of small) {
    const at = home(l.letters[0]!, rest);
    if (at) at.low.push(l.letters[0]!);
    else if (l.box.h >= 7 * s) kept.push(l);
  }
  kept.push(...rest);
  for (const m of low) home(m, kept)?.low.push(m);
  for (const l of kept) {
    l.low.sort((a, b) => a.x - b.x);
    l.box = around([...l.letters, ...l.low]);
  }
  return kept.filter((l) => l.box.h >= 6 * s).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

function around(ms: readonly Box[]): Box {
  const x0 = Math.min(...ms.map((m) => m.x)), y0 = Math.min(...ms.map((m) => m.y));
  return { x: x0, y: y0, w: Math.max(...ms.map((m) => m.x + m.w)) - x0, h: Math.max(...ms.map((m) => m.y + m.h)) - y0 };
}

/** Whether the picture shows what is in `shape` again somewhere in `within`: the same drawing, pixel for pixel but for
 * a little noise (a card back drawn at one seat is drawn alike at the others, whatever it stands on there). */
export function showsAgain(img: Img, shape: Box, within: Box): boolean {
  const { width: w, height: h, data: d } = img;
  // (its middle, off whatever is round it; every second or third pixel is plenty)
  const ix = Math.round(shape.w * 0.12), iy = Math.round(shape.h * 0.12);
  const pw = shape.w - 2 * ix, ph = shape.h - 2 * iy;
  const by = Math.max(1, Math.round(Math.min(pw, ph) / 14));
  const at: { o: number; dx: number; dy: number }[] = [];
  for (let dy = 0; dy < ph; dy += by) for (let dx = 0; dx < pw; dx += by) at.push({ o: ((shape.y + iy + dy) * w + shape.x + ix + dx) * 4, dx, dy });
  const far = 34 * 3 * at.length;
  for (let y = Math.max(0, Math.round(within.y)); y + ph <= Math.min(h, within.y + within.h); y++)
    for (let x = Math.max(0, Math.round(within.x)); x + pw <= Math.min(w, within.x + within.w); x++) {
      let sum = 0;
      for (let i = 0; i < at.length && sum <= far; i++) {
        const a = at[i]!, o = ((y + a.dy) * w + x + a.dx) * 4;
        sum += Math.abs(d[o]! - d[a.o]!) + Math.abs(d[o + 1]! - d[a.o + 1]!) + Math.abs(d[o + 2]! - d[a.o + 2]!);
      }
      if (sum <= far) return true;
    }
  return false;
}
