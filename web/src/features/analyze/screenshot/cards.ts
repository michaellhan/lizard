// The cards in a screenshot, read without OCR (which reads card corners badly): a card is a region of one colour (a
// white face, or a coloured one in a four-colour deck) with a card's shape, and its corner index is a rank glyph with
// a suit glyph under it. Each glyph is matched against templates (templates.ts, glyph.ts); the suit also by colour,
// and the deck's colours are read once for the whole picture: blue or green anywhere means a four-colour deck, where
// colour alone names the suit. A card half covered by the next one still shows its corner, so it's read the same way,
// and one whose corner is cut off by it is matched by the part that shows (never surely). An index drawn in the card's
// middle reads like one in its corner, and so does a hand fanned by a few degrees.
// What can't be read this way (cards turned further, pips alone with no index, white cards on a white table) isn't
// found, and the form says so.
import { decodeGrid, similarity, toGrid, type Box } from "./glyph";
import { heightOf, hueOf, segment, widthOf, type Hue, type Img, type Region } from "./image";
import { TEMPLATES, type Template } from "./templates";

export interface FoundCard {
  /** "As", "Td" */
  code: string;
  /** the card's box (a half-covered card's: its visible part) */
  box: Box;
  /** the face's height, px */
  faceH: number;
  /** 0..1: how sure, the lower of the rank's and the suit's */
  conf: number;
  rankConf: number;
  suitConf: number;
  /** how the suit was read */
  suitBy: "colour" | "shape" | "colour and shape";
}

export interface CardScan {
  cards: FoundCard[];
  /** the dealer button's centre and radius, where one was found */
  dealer: { x: number; y: number; r: number; conf: number } | null;
  fourColour: boolean;
  /** the regions looked at and left out, for the record (counts) */
  looked: number;
}

interface Blob {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  count: number;
  /** mean colour of the blob's solid part */
  r: number;
  g: number;
  b: number;
}

const compiled = TEMPLATES.map((t) => ({ ...t, grid: decodeGrid(t.bits) }));
const RANK_T = compiled.filter((t) => t.kind === "rank");
const SUIT_T = compiled.filter((t) => t.kind === "suit");
const DEALER_T = compiled.filter((t) => t.kind === "dealer");

/** the least distance from the face's colour that counts as ink */
const INK = 70;

/** The best score for each label among templates, against a glyph's grid and width/height. */
function scores(grid: Float32Array, aspect: number, ts: readonly (Template & { grid: Float32Array })[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of ts) {
    const s = similarity(grid, t.grid) - 0.2 * Math.abs(Math.log(aspect / t.aspect));
    if (s > (out.get(t.label) ?? -Infinity)) out.set(t.label, s);
  }
  return out;
}

const ranked = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]);

/** What's inside a face region: its ink (distance from the face colour, inside the face's outline), in blobs. */
class Face {
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
  readonly dist: Float32Array;
  /** 1 inside the face's outline */
  readonly within: Uint8Array;
  readonly blobs: Blob[] = [];
  /** pixels inside the face's outline */
  inside = 0;
  constructor(
    readonly img: Img,
    labels: Int32Array,
    readonly reg: Region,
    /** its sides taken straight, so a glyph that touches one (cut off by the next card, or drawn to the edge) counts as
     * inside */
    straight = false,
  ) {
    this.x0 = reg.x0;
    this.y0 = reg.y0;
    this.w = widthOf(reg);
    this.h = heightOf(reg);
    const { w, h } = this;
    const W = img.width;
    // inside: between the face's first and last pixel on the row and on the column (so the felt showing past a rounded
    // corner, and the card's own border, are left out)
    const rowL = new Int32Array(h).fill(w), rowR = new Int32Array(h).fill(-1);
    const colT = new Int32Array(w).fill(h), colB = new Int32Array(w).fill(-1);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (labels[(this.y0 + y) * W + this.x0 + x] === reg.id) {
          if (x < rowL[y]!) rowL[y] = x;
          if (x > rowR[y]!) rowR[y] = x;
          if (y < colT[x]!) colT[x] = y;
          if (y > colB[x]!) colB[x] = y;
        }
    if (straight) {
      straighten(rowR);
      // (the left side the same, mirrored)
      const mirrored = rowL.map((x) => (x >= w ? -1 : w - 1 - x));
      straighten(mirrored);
      mirrored.forEach((x, y) => (rowL[y] = Math.max(0, w - 1 - x)));
    }
    this.dist = new Float32Array(w * h);
    this.within = new Uint8Array(w * h);
    const d = img.data;
    for (let y = 0; y < h; y++)
      for (let x = rowL[y]!; x <= rowR[y]!; x++) {
        if (!straight && (y < colT[x]! || y > colB[x]!)) continue;
        this.inside++;
        this.within[y * w + x] = 1;
        const o = ((this.y0 + y) * W + this.x0 + x) * 4;
        const dr = d[o]! - reg.r, dg = d[o + 1]! - reg.g, db = d[o + 2]! - reg.b;
        this.dist[y * w + x] = Math.sqrt(dr * dr + dg * dg + db * db);
      }
    this.findBlobs();
  }

  private findBlobs() {
    const { w, h, dist } = this;
    const seen = new Uint8Array(w * h);
    const stack: number[] = [];
    const d = this.img.data, W = this.img.width;
    for (let s = 0; s < w * h; s++) {
      if (seen[s] || dist[s]! < INK) continue;
      let x0 = w, y0 = h, x1 = -1, y1 = -1, count = 0, max = 0;
      const members: number[] = [];
      stack.push(s);
      seen[s] = 1;
      while (stack.length) {
        const p = stack.pop()!;
        const x = p % w, y = (p - x) / w;
        members.push(p);
        count++;
        if (dist[p]! > max) max = dist[p]!;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const q = ny * w + nx;
            if (!seen[q] && dist[q]! >= INK) {
              seen[q] = 1;
              stack.push(q);
            }
          }
      }
      if (count < 4) continue;
      // its solid part's colour: the pixels at least 70% of the way to its ink
      let r = 0, g = 0, b = 0, k = 0;
      for (const p of members)
        if (dist[p]! >= 0.7 * max) {
          const o = ((this.y0 + (p - (p % w)) / w) * W + this.x0 + (p % w)) * 4;
          r += d[o]!;
          g += d[o + 1]!;
          b += d[o + 2]!;
          k++;
        }
      this.blobs.push({ x0, y0, x1, y1, count, r: r / k, g: g / k, b: b / k });
    }
  }

  /** A glyph's grid: the ink's coverage over the box, relative to the strongest ink in it. */
  glyph(box: Box): { grid: Float32Array; aspect: number } {
    const { w, dist } = this;
    let max = 0;
    for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) max = Math.max(max, dist[y * w + x]!);
    const full = max * 0.9;
    const cov = new Float32Array(box.w * box.h);
    for (let y = 0; y < box.h; y++)
      for (let x = 0; x < box.w; x++) cov[y * box.w + x] = Math.min(1, dist[(box.y + y) * w + box.x + x]! / full);
    // (cut to the coverage of 0.4 and over, as the templates were)
    let x0 = box.w, y0 = box.h, x1 = -1, y1 = -1;
    for (let y = 0; y < box.h; y++)
      for (let x = 0; x < box.w; x++)
        if (cov[y * box.w + x]! >= 0.4) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    if (x1 < 0) return { grid: new Float32Array(0), aspect: 1 };
    const cut = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    return { grid: toGrid(cov, box.w, cut), aspect: cut.w / cut.h };
  }

  /** The blobs with one that is a rank and its suit run together (a Q's tail in a heart) cut in two at its neck: the row
   * with the least ink between the two. The same list where there is none. */
  cutAtNeck(): Blob[] {
    return this.blobs.flatMap((b) => {
      const w = bw(b), h = bh(b);
      if (h < 0.3 * this.h || h > 0.9 * this.h || h < 1.35 * w || w > 0.75 * this.w) return [b];
      const row = (y: number) => {
        let n = 0;
        for (let x = b.x0; x <= b.x1; x++) if (this.dist[y * this.w + x]! >= INK) n++;
        return n;
      };
      let at = -1, least = Infinity;
      for (let y = b.y0 + Math.round(0.35 * h); y <= b.y0 + 0.7 * h; y++) if (row(y) < least) [at, least] = [y, row(y)];
      if (at < 0 || least > 0.45 * w) return [b];
      return [this.sub(b, b.y0, at - 1), this.sub(b, at + (least <= 2 ? 1 : 0), b.y1)].filter((x) => x.count >= 4);
    });
  }

  /** The ink's box inside a band of the face, its own blobs' where they lie mostly in it. */
  inkIn(y0: number, y1: number): Box | null {
    const bs = this.blobs.filter((b) => Math.min(b.y1, y1) - Math.max(b.y0, y0) >= 0.55 * bh(b) && bh(b) >= 0.25 * (y1 - y0));
    return bs.length ? boxOf(...bs) : null;
  }

  /** How well a template fits the ink in a box, by the part of it the face shows; null where that is too little. */
  fit(box: Box, grid: Float32Array): number | null {
    const { w, h, dist, within } = this;
    const cov = new Float32Array(box.w * box.h), seen = new Float32Array(box.w * box.h);
    let max = INK;
    for (let y = 0; y < box.h; y++)
      for (let x = 0; x < box.w; x++) {
        const fx = box.x + x, fy = box.y + y;
        if (fx < 0 || fy < 0 || fx >= w || fy >= h || !within[fy * w + fx]) continue;
        seen[y * box.w + x] = 1;
        max = Math.max(max, (cov[y * box.w + x] = dist[fy * w + fx]!));
      }
    for (let i = 0; i < cov.length; i++) cov[i] = Math.min(1, cov[i]! / (0.9 * max));
    const all = { x: 0, y: 0, w: box.w, h: box.h };
    const a = toGrid(cov, box.w, all), m = toGrid(seen, box.w, all);
    const cells: number[] = [];
    m.forEach((v, i) => {
      if (v >= 0.8) cells.push(i);
    });
    if (cells.length < 0.3 * m.length) return null;
    return similarity(Float32Array.from(cells, (i) => a[i]!), Float32Array.from(cells, (i) => grid[i]!));
  }

  /** The part of a blob between two rows, cut to its ink. */
  private sub(b: Blob, y0: number, y1: number): Blob {
    const o: Blob = { ...b, x0: b.x1, y0: y1, x1: b.x0, y1: y0, count: 0 };
    for (let y = y0; y <= y1; y++)
      for (let x = b.x0; x <= b.x1; x++)
        if (this.dist[y * this.w + x]! >= INK) {
          o.count++;
          o.x0 = Math.min(o.x0, x);
          o.x1 = Math.max(o.x1, x);
          o.y0 = Math.min(o.y0, y);
          o.y1 = Math.max(o.y1, y);
        }
    return o;
  }

  /** The solid ink's mean colour in a box (the pixels at least 70% of the way to its strongest). */
  inkColour(box: Box): [number, number, number] {
    const { w, dist } = this;
    const W = this.img.width, d = this.img.data;
    let max = 0;
    for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) max = Math.max(max, dist[y * w + x]!);
    let r = 0, g = 0, b = 0, k = 0;
    for (let y = box.y; y < box.y + box.h; y++)
      for (let x = box.x; x < box.x + box.w; x++)
        if (dist[y * w + x]! >= 0.7 * max && max >= INK) {
          const o = ((this.y0 + y) * W + this.x0 + x) * 4;
          r += d[o]!;
          g += d[o + 1]!;
          b += d[o + 2]!;
          k++;
        }
    return k ? [r / k, g / k, b / k] : [this.reg.r, this.reg.g, this.reg.b];
  }
}

/** A row-by-row right edge pushed out to the straight lines over its dents, and drawn in by the pixel the next card's
 * border blurs. The top and bottom of it, where the face shows past the next card's rounded corners, don't count. */
function straighten(edge: Int32Array) {
  const n = edge.length, y0 = Math.round(0.12 * n), y1 = n - 1 - y0;
  const hull: number[] = [];
  for (let y = y0; y <= y1; y++) {
    if (edge[y]! < 0) continue;
    while (hull.length >= 2) {
      const a = hull.at(-2)!, b = hull.at(-1)!;
      if ((edge[b]! - edge[a]!) * (y - a) <= (edge[y]! - edge[a]!) * (b - a)) hull.pop();
      else break;
    }
    hull.push(y);
  }
  if (hull.length < 2) return;
  const line = new Float64Array(n);
  for (let i = 1; i < hull.length; i++) {
    const a = hull[i - 1]!, b = hull[i]!;
    for (let y = i === 1 ? 0 : a; y < (i === hull.length - 1 ? n : b); y++) line[y] = edge[a]! + ((edge[b]! - edge[a]!) * (Math.max(y0, Math.min(y1, y)) - a)) / (b - a);
  }
  for (let y = 0; y < n; y++) edge[y] = Math.floor(line[y]!) - 1;
}

const boxOf = (...bs: Blob[]): Box => {
  const x0 = Math.min(...bs.map((b) => b.x0)), y0 = Math.min(...bs.map((b) => b.y0));
  return { x: x0, y: y0, w: Math.max(...bs.map((b) => b.x1)) - x0 + 1, h: Math.max(...bs.map((b) => b.y1)) - y0 + 1 };
};
const bh = (b: Blob) => b.y1 - b.y0 + 1;
const bw = (b: Blob) => b.x1 - b.x0 + 1;

interface Index {
  rank: string;
  rankConf: number;
  rankBox: Box;
  /** the suit by shape, each suit's score */
  shape: Map<string, number>;
  /** the suit's colour: the ink's, or the face's where the ink is white on a coloured face */
  hue: Hue;
  /** the suit's box in the face */
  suitBox: Box;
  /** x of the index in the image */
  x: number;
  /** the suit was cut from where it should be, not found as a glyph of its own */
  suitCut: boolean;
}

/** The box, cut to the face (none if nothing is left). */
function clip(b: Box, face: { w: number; h: number }): Box | null {
  const x = Math.max(0, b.x), y = Math.max(0, b.y);
  const w = Math.min(face.w, b.x + b.w) - x, h = Math.min(face.h, b.y + b.h) - y;
  return w >= 3 && h >= 3 ? { x, y, w, h } : null;
}

/** Every corner index in a face. Where there is none, or an unsure one, the face is looked at again: with its sides taken
 * straight (a wide 10 drawn to the edge), and with a rank and suit that touch cut apart. The surest is kept. */
function indexesOf(face: Face, again: () => Face): Index[] {
  let out = indexesIn(face);
  const sure = (ixs: readonly Index[]) => Math.max(-1, ...ixs.map((x) => x.rankConf));
  // (two unsure ones side by side are no two cards: a 10 whose halves were each taken for a rank)
  const ten = out.length === 2 && Math.abs(out[0]!.rankBox.y - out[1]!.rankBox.y) <= 0.2 * out[0]!.rankBox.h && Math.abs(out[0]!.x - out[1]!.x) <= 0.9 * out[0]!.rankBox.h;
  if ((out.length > 1 && !ten) || sure(out) >= 0.5) return out;
  const other = again();
  for (const f of [face, other])
    for (const blobs of [f.blobs, f.cutAtNeck()]) {
      const ixs = indexesIn(f, blobs);
      if (ixs.length === 1 && sure(ixs) > sure(out)) out = ixs;
    }
  return out;
}

/** A rank (one glyph, or two side by side for 10) with a suit glyph right under it. */
function indexesIn(face: Face, blobs: readonly Blob[] = face.blobs): Index[] {
  // a face's height: its own, but a strip (a card half covered) is as tall as a card
  const H = face.h;
  const faceHue = hueOf(face.reg.r, face.reg.g, face.reg.b);
  const used = new Set<Blob>();
  const out: Index[] = [];
  const ranks = blobs
    .filter((b) => b.y0 <= 0.4 * H && bh(b) >= 0.1 * H && bh(b) <= 0.5 * H && bw(b) <= 0.66 * H)
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  for (const rb of ranks) {
    if (used.has(rb)) continue;
    // 10: a second glyph beside it (either side: a round 0 can stand taller than its 1), as tall and level with it
    const level = (o: Blob) => Math.abs((o.y0 + o.y1) / 2 - (rb.y0 + rb.y1) / 2) <= 0.2 * bh(rb) && Math.abs(bh(o) - bh(rb)) <= 0.25 * bh(rb);
    const gap = (a: Blob, b: Blob) => b.x0 - a.x1;
    const pair = blobs.find((o) => o !== rb && !used.has(o) && level(o) && (o.x0 > rb.x0 ? gap(rb, o) : gap(o, rb)) <= 0.45 * bh(rb) && (o.x0 > rb.x0 ? gap(rb, o) : gap(o, rb)) >= -0.2 * bh(rb));
    let best: { blobs: Blob[]; label: string; score: number; second: number } | null = null;
    const judge = (t: Blob[]) => {
      const { grid, aspect } = face.glyph(boxOf(...t));
      if (!grid.length) return null;
      const [first, next] = ranked(scores(grid, aspect, RANK_T));
      return first ? { blobs: t, label: first[0], score: first[1], second: next?.[1] ?? 0, t: scores(grid, aspect, RANK_T).get("T") ?? -1 } : null;
    };
    // two glyphs level and side by side are only ever a 10: taken as one where they look like one at all
    const two = pair ? judge([rb, pair]) : null;
    if (two && two.t >= 0.4) best = { ...two, label: "T", score: Math.max(two.t, 0.5), second: two.label === "T" ? two.second : two.score };
    else best = judge([rb]);
    if (!best || best.score < 0.45) continue;
    const rbox = boxOf(...best.blobs);
    const rcx = rbox.x + rbox.w / 2;
    // the suit: the nearest glyph under the rank, about level with it
    const suit = blobs
      .filter((o) => !best.blobs.includes(o) && !used.has(o) && o.y0 >= rbox.y + rbox.h - 0.08 * H && o.y0 <= rbox.y + rbox.h + 0.22 * H)
      .filter((o) => Math.abs((o.x0 + o.x1) / 2 - rcx) <= 0.6 * Math.max(rbox.w, bw(o)) && bh(o) >= 0.05 * H && bh(o) <= 0.45 * H)
      .sort((a, b) => a.y0 - b.y0)[0];
    // none on its own (it touches the big pip): the ink in the place under the rank where it would be
    const sbox: Box | null = suit ? boxOf(suit) : suitUnder(face, rbox);
    if (!sbox) continue;
    const sg = face.glyph(sbox);
    if (!sg.grid.length) continue;
    const shape = scores(sg.grid, sg.aspect, SUIT_T);
    if (!suit && (ranked(shape)[0]?.[1] ?? 0) < 0.5) continue;
    // (a small suit's shape says little; the big one in the card's middle or corner, whole and of the same colour, says more)
    const pip = suit && blobs.filter((o) => o !== suit && !best.blobs.includes(o) && bh(o) >= 1.25 * bh(suit) && bh(o) <= 0.7 * H && bw(o) / bh(o) > 0.6 && bw(o) / bh(o) < 1.4 && o.x1 < face.w - 2 && o.y0 > rbox.y && Math.max(Math.abs(o.r - suit.r), Math.abs(o.g - suit.g), Math.abs(o.b - suit.b)) < 70).sort((a, b) => bh(b) - bh(a))[0];
    if (pip) {
      const g = face.glyph(boxOf(pip));
      const of = g.grid.length ? scores(g.grid, g.aspect, SUIT_T) : new Map<string, number>();
      if ((ranked(of)[0]?.[1] ?? 0) >= 0.6) for (const [k, v] of of) shape.set(k, (v * bh(pip) + (shape.get(k) ?? 0) * bh(suit)) / (bh(pip) + bh(suit)));
    }
    const [ir, ig, ib] = suit ? [suit.r, suit.g, suit.b] : face.inkColour(sbox);
    const inkHue = hueOf(ir, ig, ib);
    // white ink on a coloured (or dark) face: the face is the suit's colour
    const hue: Hue = inkHue === "light" ? faceHue : inkHue;
    for (const b of best.blobs) used.add(b);
    if (suit) used.add(suit);
    out.push({ rank: best.label, rankConf: conf(best.score, best.second), rankBox: rbox, shape, hue, suitBox: sbox, x: face.x0 + rbox.x, suitCut: !suit });
  }
  return out;
}

/** Where the suit under a rank is when it is no glyph of its own (a small heart that touches the big one): of the boxes
 * it could have there, the one whose ink looks most like a suit. */
function suitUnder(face: Face, rank: Box): Box | null {
  let best: Box | null = null, top = -1;
  for (const h of [0.24 * face.h, 0.65 * rank.h, 0.8 * rank.h, 0.95 * rank.h])
    for (const w of [1.3, 1.1, 0.95, 0.8]) {
      const b = clip({ x: Math.round(rank.x - 0.15 * rank.w), y: Math.round(rank.y + rank.h + 1), w: Math.round((w + 0.15) * Math.max(rank.w, 0.7 * rank.h)), h: Math.round(h) }, face);
      const g = b && face.glyph(b);
      if (!b || !g?.grid.length) continue;
      const s = ranked(scores(g.grid, g.aspect, SUIT_T))[0]?.[1] ?? 0;
      if (s > top) [best, top] = [b, s];
    }
  return best;
}

/** The index of a card the next one half hides, rank and suit both cut off at its edge: matched by the part that shows,
 * in the places the covering card has its own (`by`, the same deck's). */
function halfHidden(face: Face, cover: Face, by: Index): Index | null {
  const middle = by.rankBox.x + by.rankBox.w / 2 > 0.4 * cover.w;
  const read = (place: Box, ts: typeof compiled): { scores: Map<string, number>; box: Box } | null => {
    const ink = face.inkIn(place.y, place.y + place.h - 1);
    if (!ink) return null;
    const out = new Map<string, number>();
    let box = ink;
    // (how tall it is whole: as its ink shows it, or as the covering card's is, where part of its height is hidden)
    const tops = [...new Set([ink.y, place.y])], feet = [...new Set([ink.y + ink.h, place.y + place.h])];
    for (const t of ts)
      for (const top of tops)
        for (const foot of feet) {
          const h = foot - top, w = Math.round(t.aspect * h);
          if (h < 6 || w < 3 || ink.x + ink.w > ink.x + w + 0.15 * h) continue;
          const fit = face.fit({ x: ink.x, y: top, w, h }, t.grid);
          if (fit === null) continue;
          // (drawn in the card's middle, a glyph starts half its width left of it)
          const off = middle ? Math.abs(ink.x - (cover.w / 2 - w / 2)) / h : 0;
          const s = fit - 0.6 * Math.max(0, off - 0.04);
          if (s > (out.get(t.label) ?? -Infinity)) {
            out.set(t.label, s);
            if (s >= Math.max(...out.values())) box = ink;
          }
        }
    return out.size ? { scores: out, box } : null;
  };
  const rank = read(by.rankBox, RANK_T);
  // (too little of a suit to tell its shape still has its colour)
  const place = face.inkIn(by.suitBox.y, by.suitBox.y + by.suitBox.h - 1);
  const suit = read(by.suitBox, SUIT_T) ?? (place && { scores: new Map(["s", "h", "d", "c"].map((k) => [k, 0])), box: place });
  if (!rank || !suit) return null;
  const [first, next] = ranked(rank.scores);
  if (!first || first[1] < 0.5) return null;
  const [r, g, b] = face.inkColour(suit.box);
  const inkHue = hueOf(r, g, b);
  return {
    rank: first[0],
    // (never sure: half a figure is always one to check)
    rankConf: 0.55 * conf(first[1], next?.[1] ?? 0),
    rankBox: rank.box,
    shape: suit.scores,
    hue: inkHue === "light" ? hueOf(face.reg.r, face.reg.g, face.reg.b) : inkHue,
    suitBox: suit.box,
    x: face.x0 + rank.box.x,
    suitCut: true,
  };
}

/** 0..1 from a template score and the next label's: high where it matched well and nothing else came close. */
const conf = (score: number, second: number) => Math.max(0, Math.min(1, (score - 0.45) * 2)) * Math.max(0, Math.min(1, (score - second) * 6));

/** A region shaped like a card face (or a run of overlapping ones), not too small or large for this picture. */
function faceLike(r: Region, img: Img): boolean {
  const w = widthOf(r), h = heightOf(r);
  if (h < 20 || w < 6 || h > 0.45 * img.height || w > 0.45 * img.width) return false;
  const aspect = w / h;
  if (aspect < 0.15 || aspect > 1.6) return false;
  return r.count / (w * h) >= 0.45;
}

const FOUR: Partial<Record<Hue, string>> = { dark: "s", red: "h", blue: "d", green: "c" };
const TWO: Partial<Record<Hue, string[]>> = { dark: ["s", "c"], red: ["h", "d"] };

function suitOf(ix: Index, fourColour: boolean): { suit: string; conf: number; by: FoundCard["suitBy"] } {
  const byShape = ranked(ix.shape);
  const shapeBest = byShape[0]!;
  if (fourColour && FOUR[ix.hue]) {
    const s = FOUR[ix.hue]!;
    const agrees = shapeBest[0] === s;
    // (a shape that is clearly another suit's: perhaps not a four-colour deck)
    return { suit: s, conf: agrees ? 1 : shapeBest[1] - (ix.shape.get(s) ?? 0) < 0.15 ? 0.75 : 0.45, by: agrees ? "colour and shape" : "colour" };
  }
  const among = TWO[ix.hue];
  if (among) {
    const [a, b] = among.map((s) => [s, ix.shape.get(s) ?? -1] as const).sort((x, y) => y[1] - x[1]);
    return { suit: a![0], conf: conf(a![1], b![1]), by: "colour and shape" };
  }
  return { suit: shapeBest[0], conf: conf(shapeBest[1], byShape[1]?.[1] ?? 0) * 0.8, by: "shape" };
}

/** The dealer button: a small round region (any colour) holding one glyph that reads as D. */
function dealerOf(face: Face): CardScan["dealer"] {
  const { w, h } = face;
  if (h < 10 || h > 80 || w / h < 0.8 || w / h > 1.25) return null;
  const round = face.inside / (w * h);
  if (round < 0.6 || round > 0.9) return null;
  const big = face.blobs.filter((b) => bh(b) >= 0.3 * h);
  if (big.length !== 1) return null;
  const g = face.glyph(boxOf(big[0]!));
  if (!g.grid.length) return null;
  const s = ranked(scores(g.grid, g.aspect, DEALER_T))[0]?.[1] ?? 0;
  const vsRank = ranked(scores(g.grid, g.aspect, RANK_T))[0]?.[1] ?? 0;
  if (s < 0.6 || s < vsRank) return null;
  return { x: face.x0 + w / 2, y: face.y0 + h / 2, r: Math.max(w, h) / 2, conf: Math.min(1, (s - 0.5) * 2) };
}

/** The dealer button's box, for the OCR to leave out. */
export const dealerBox = (d: NonNullable<CardScan["dealer"]>) => ({ x: d.x - d.r - 2, y: d.y - d.r - 2, w: 2 * d.r + 4, h: 2 * d.r + 4 });

/** The surest dealer button among the regions. */
function dealerIn(img: Img, { labels, regions }: ReturnType<typeof segment>): CardScan["dealer"] {
  let dealer: CardScan["dealer"] = null;
  for (const r of regions) {
    const w = widthOf(r), h = heightOf(r);
    if (h < 10 || h > 80 || w / h < 0.8 || w / h > 1.25 || r.count < 40) continue;
    const d = dealerOf(new Face(img, labels, r));
    if (d && (!dealer || d.conf > dealer.conf)) dealer = d;
  }
  return dealer;
}

/** Every card the picture shows face up, and the dealer button. */
export function scanCards(img: Img, cut: ReturnType<typeof segment> = segment(img)): CardScan {
  const { labels, regions } = cut;
  const faces: Face[] = [];
  // (a JPEG's noise cuts a small button to pieces: looked for again with colours held less strictly apart)
  const dealer = dealerIn(img, cut) ?? dealerIn(img, segment(img, 40)) ?? dealerIn(img, segment(img, 55));
  let looked = 0;
  for (const r of regions) {
    if (!faceLike(r, img)) continue;
    looked++;
    const face = new Face(img, labels, r);
    // (the dealer button's own face: its D would pass for a Q)
    if (dealer && face.x0 >= dealer.x - 1.3 * dealer.r && face.x0 + face.w <= dealer.x + 1.3 * dealer.r && face.y0 >= dealer.y - 1.3 * dealer.r && face.y0 + face.h <= dealer.y + 1.3 * dealer.r) continue;
    faces.push(face);
  }
  const found: { face: Face; ix: Index }[] = [];
  for (const face of faces) {
    // a dark face (a seat's box, a dark four-colour spade) only as a single card's shape, or as the strip of one that
    // the next card covers (its right edge against another face as tall)
    const hue = hueOf(face.reg.r, face.reg.g, face.reg.b);
    const aspect = face.w / face.h;
    const covered = () => faces.some((o) => o !== face && Math.abs(o.x0 - (face.x0 + face.w)) <= 4 && Math.abs(o.h - face.h) <= 0.12 * face.h && Math.abs(o.y0 - face.y0) <= 0.12 * face.h);
    if (hue === "dark" && aspect > 0.9) continue;
    if (hue === "dark" && aspect < 0.5 && !covered()) continue;
    for (const ix of indexesOf(face, () => new Face(img, labels, face.reg, true))) found.push({ face, ix });
  }
  // (a figure's strokes, an 8's, can look like a tiny card with a glyph on it: a card is far bigger than the text, and
  // about as big as the surest card found)
  const least = 0.4 * Math.max(0, ...found.filter(({ ix }) => ix.rankConf >= 0.3).map(({ face }) => face.h));
  found.splice(0, found.length, ...found.filter(({ face }) => face.h >= Math.max(least, 0.022 * Math.max(img.width, img.height))));
  // a card the next one half hides: its own glyphs cut off, read by what shows of them
  for (const face of faces) {
    const own = found.filter((f) => f.face === face);
    if (own.length > 1 || (own[0] && own[0].ix.rankConf >= 0.5)) continue;
    const over = found.find(({ face: o }) => o !== face && o.x0 > face.x0 + 0.25 * o.w && o.x0 <= face.x0 + face.w + 4 && face.x0 + face.w - o.x0 <= 0.4 * o.w && Math.abs(o.h - face.h) <= 0.15 * o.h && Math.abs(o.y0 - face.y0) <= 0.15 * o.h);
    const ix = over ? halfHidden(new Face(img, labels, face.reg, true), over.face, over.ix) : null;
    if (!ix || (own[0] && ix.rankConf <= own[0].ix.rankConf)) continue;
    if (own[0]) found.splice(found.indexOf(own[0]), 1);
    found.push({ face, ix });
  }
  // (a scrap of felt or of an avatar that passes for a card is green or blue too: only a card well read, or as tall as
  // another, says so)
  const fourColour = found.some(({ face, ix }) => (ix.hue === "blue" || ix.hue === "green") && (ix.rankConf >= 0.5 || found.some((o) => o.face !== face && Math.abs(o.face.h - face.h) <= 0.1 * face.h)));
  const cards: FoundCard[] = found.map(({ face, ix }) => {
    const s = suitOf(ix, fourColour);
    // the card's box: from its index to the face's right edge, or to the next index in the same face
    const next = found.filter((o) => o.face === face && o.ix.x > ix.x).map((o) => o.ix.x).sort((a, b) => a - b)[0];
    const x = Math.max(face.x0, ix.x - Math.round(ix.rankBox.x === 0 ? 0 : face.h * 0.05));
    const right = next ?? face.x0 + face.w;
    return {
      code: ix.rank + s.suit,
      box: { x, y: face.y0, w: right - x, h: face.h },
      faceH: face.h,
      conf: Math.min(ix.rankConf, s.conf),
      rankConf: ix.rankConf,
      suitConf: s.conf,
      suitBy: s.by,
    };
  });
  // no card is there twice: the less sure of two alike is the other suit of its colour
  for (const c of cards) {
    const twin = cards.find((o) => o !== c && o.code === c.code && o.suitConf >= c.suitConf);
    const other = twin && !fourColour ? c.code[0]! + { h: "d", d: "h", s: "c", c: "s" }[c.code[1] as "h"]! : "";
    if (other && !cards.some((o) => o.code === other)) Object.assign(c, { code: other, suitConf: Math.min(c.suitConf, 0.4), conf: Math.min(c.conf, 0.4) });
  }
  return { cards, dealer, fourColour, looked };
}
