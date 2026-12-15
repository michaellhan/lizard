// Who is where at the table and what is in front of them, from the lines of text once the blinds, the pot and the cards
// are known: which amounts are stacks (on a seat's plate, with a name or an action above or below) and which are bets (on
// the felt, between a seat and the middle), what each player last did where the table prints it, whose buttons show, and
// who is still in the hand (a fold said, card backs at the other seats and none here, a dimmed plate). Each with how sure
// it is; where the picture doesn't say who is in, the seat says so.
import type { Box } from "./glyph";
import type { Shape } from "./ink";
import { centreOf } from "./layout";
import { amountsIn, parseAmount, readAction, readStacks, unionBox, type ActionRead, type Amount, type OcrLine, type StackRead } from "./numbers";

export interface BetRead {
  amount: Amount;
  conf: number;
  box: Box;
  from: string;
}

export interface SeatSpot {
  stack: StackRead;
  /** the seat's text as one box: the name, the stack and an action on the plate */
  plate: Box;
  bet: BetRead | null;
  label: ActionRead | null;
  /** still in the hand, folded, or the picture doesn't say (null) */
  in: boolean | null;
  inConf: number;
  /** what that was read from, in words */
  inWhy: string;
}

export interface Seating {
  seats: SeatSpot[];
  /** your own buttons show, so it's your turn: with what it costs to call, where one says */
  buttons: { call: Amount | null; check: boolean } | null;
  /** amounts on the felt that went to no seat */
  loose: BetRead[];
}

type Pt = { x: number; y: number };
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const alike = (a: OcrLine["ground"], b: OcrLine["ground"], by = 34) => !a || !b || Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) <= by;
const overlapX = (a: Box, b: Box) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
const gapY = (a: Box, b: Box) => Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
const boxGap = (a: Box, b: Box) => Math.hypot(Math.max(0, -overlapX(a, b)), Math.max(0, gapY(a, b)));

/** Whether a point is where a seat would be, going by the others: across the table's upright axis from one of them, or on
 * that axis. (Tables seat their players evenly on both sides.) */
function ringed(c: Pt, seats: readonly Pt[], pot: Box | null, tall: number, loosely = 1): boolean {
  const xs = seats.map((s) => s.x), ys = seats.map((s) => s.y);
  // (with a side seat missing the seats' own middle is off: then the lowest seat's, or the highest's)
  const axes = [(Math.min(...xs) + Math.max(...xs)) / 2, ...(pot ? [centreOf(pot).x] : []), xs[ys.indexOf(Math.max(...ys))]!, xs[ys.indexOf(Math.min(...ys))]!];
  return axes.some((x) => {
    if (Math.abs(c.x - x) <= 1.5 * tall * loosely) return c.y < Math.min(...ys) + tall || c.y > Math.max(...ys) - tall;
    return seats.some((s) => Math.abs(2 * x - c.x - s.x) <= 1.5 * tall * loosely && Math.abs(c.y - s.y) <= 1.5 * tall * loosely && Math.abs(s.x - x) > 1.5 * tall);
  });
}

/** How far a point is from the way between a seat and the middle. */
function aside(p: Pt, seat: Pt, middle: Pt): { off: number; along: number } {
  const dx = middle.x - seat.x, dy = middle.y - seat.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - seat.x) * dx + (p.y - seat.y) * dy) / len2));
  return { off: dist(p, { x: seat.x + t * dx, y: seat.y + t * dy }), along: t * Math.sqrt(len2) };
}
/** The same, plus a little for how far along that way it is: the nearer seat's, of two as good. */
export function offLine(p: Pt, seat: Pt, middle: Pt): number {
  const a = aside(p, seat, middle);
  return a.off + 0.35 * a.along;
}

/** The table's middle: the board's, the pot's, or the middle of the stacks' ring. */
export function middleOf(stacks: readonly Box[], board: Box | null, pot: Box | null): Pt {
  if (board) return centreOf(board);
  const cs = stacks.map(centreOf);
  const ring = cs.length ? { x: (Math.min(...cs.map((c) => c.x)) + Math.max(...cs.map((c) => c.x))) / 2, y: (Math.min(...cs.map((c) => c.y)) + Math.max(...cs.map((c) => c.y))) / 2 } : null;
  if (!ring) return pot ? centreOf(pot) : { x: 0, y: 0 };
  // (the pot is drawn on the table's axis, a little above or below its middle)
  return pot ? { x: (centreOf(pot).x + ring.x) / 2, y: ring.y } : ring;
}

export interface SeatingInput {
  lines: readonly OcrLine[];
  /** lines already read as something else: the blinds', the pots' */
  skip: readonly OcrLine[];
  board: Box | null;
  pot: Box | null;
  /** hands face up: yours first (or none), then any other */
  hero: Box | null;
  shown: readonly Box[];
  shapes: readonly Shape[];
  /** whether a shape is drawn again inside a box: a card back at another seat */
  again?: (s: Shape, within: Box) => boolean;
  /** the least an amount can be: half a small blind, where money was read and the blinds were */
  least?: number;
}

export function seating({ lines, skip, board, pot, hero, shown, shapes, again, least = 0 }: SeatingInput): Seating {
  const rest = lines.filter((l) => !skip.includes(l));
  const actions = new Map<OcrLine, ActionRead>();
  for (const l of rest) {
    const a = readAction(l);
    if (a) actions.set(l, a);
  }
  // an amount with the line to itself
  const alone = (l: OcrLine): StackRead | null => {
    const all = amountsIn(l);
    // (a lone digit beside a fuller amount is a plate's edge read as one: "7 $137.40")
    const full = all.filter((a) => a.amount.currency || a.amount.unit === "bb" || a.amount.value >= 10);
    const as = all.length > 1 && full.length === 1 ? full : all;
    if (as.length !== 1 || actions.has(l)) return null;
    const a = as[0]!;
    const others = l.words.filter((w) => /[a-z0-9]{2}/i.test(w.text) && overlapX(w.box, a.box) < 0.3 * Math.min(w.box.w, a.box.w));
    return others.length ? null : { amount: a.amount, allIn: false, conf: Math.min(1, a.conf / 85), box: a.box, from: l.text };
  };
  const amounts = rest.flatMap((l) => {
    const a = alone(l);
    return a ? [{ l, a }] : [];
  });
  const heights = amounts.map(({ a }) => a.box.h).sort((x, y) => x - y);
  const usual = heights[heights.length >> 1] ?? 0;
  // a figure on its own with no sign, where the table's amounts have one, or one far under a small blind: a plate's edge,
  // an avatar or a chip read as a digit
  // (the share is of the fuller ones: a busy picture gives single digits by the dozen)
  const marked = (a: StackRead) => !!a.amount.currency || a.amount.unit === "bb";
  const fuller = amounts.filter(({ a }) => marked(a) || a.amount.value >= 10);
  const signed = fuller.filter(({ a }) => marked(a)).length * 2 > fuller.length;
  // (or one far shorter or taller than the rest, though old-style figures can be all low ones)
  const stray = (a: StackRead) => a.box.h < 0.55 * usual || a.box.h > 1.7 * usual || (a.amount.value > 0 && (signed ? !marked(a) && a.amount.value < 10 : a.amount.value < least));
  // (an amount cut in two where what is behind a dimmed plate changes: "99." "5 BB")
  const cutAt = (a: Box, b: Box) => Math.abs(centreOf(a).y - centreOf(b).y) <= 0.5 * Math.max(a.h, b.h) && b.x - (a.x + a.w) >= -0.3 * a.h && b.x - (a.x + a.w) <= 0.9 * a.h;
  for (let i = amounts.length - 1; i >= 0; i--) {
    const left = amounts[i]!;
    const j = amounts.findIndex((x) => x !== left && !left.l.text.includes(" ") && /^[$€£¥₹]?\d[\d.,]*$/.test(left.l.text) && cutAt(left.l.box, x.l.box) && !x.a.amount.currency);
    const right = amounts[j];
    const whole = right && parseAmount(left.l.text + right.l.text);
    if (!right || !whole) continue;
    const box = unionBox([left.l.box, right.l.box]);
    const line: OcrLine = { ...left.l, text: left.l.text + right.l.text, box, words: [...left.l.words, ...right.l.words], conf: Math.min(left.l.conf, right.l.conf) };
    amounts.splice(Math.max(i, j), 1);
    amounts.splice(Math.min(i, j), 1, { l: line, a: { amount: whole, allIn: false, conf: 0.5 * Math.min(left.a.conf, right.a.conf), box, from: line.text } });
    i = Math.min(i, amounts.length);
  }
  for (let i = amounts.length - 1; i >= 0; i--) {
    const { a } = amounts[i]!;
    if (stray(a)) amounts.splice(i, 1);
    // (no sign where the table prints one: part of it wasn't read)
    else if (signed && !marked(a) && a.amount.value > 0) a.conf *= 0.6;
  }
  // (a chip or an avatar read as a letter or two is as wide as it is tall, and the reading isn't sure)
  const words = rest.filter((l) => !amounts.some((x) => x.l === l) && /[a-z0-9]{2}/i.test(l.text) && (l.conf >= 70 || (l.conf >= 30 && l.box.w >= 1.6 * l.box.h)) && (!usual || l.box.h <= 1.8 * usual));

  // plates: an amount (or "All-in") with a name or an action right above or below it, on the same ground
  // (a dimmed plate lets what is behind it through, so its two lines can stand on two colours: then only words squarely
  // above or below will do, and only ones no other amount has)
  const mates = (l: OcrLine, loosely = false) =>
    words.filter((w) => w !== l && (loosely ? !used().has(w) && Math.abs(centreOf(w.box).x - centreOf(l.box).x) <= 0.2 * Math.max(w.box.w, l.box.w, 3 * l.box.h) : alike(w.ground, l.ground)) && gapY(w.box, l.box) <= 1.4 * Math.max(w.box.h, l.box.h) && gapY(w.box, l.box) >= -0.3 * l.box.h && overlapX(w.box, l.box) >= 0.35 * Math.min(w.box.w, l.box.w));
  interface Plate {
    stack: StackRead;
    line: OcrLine;
    lines: OcrLine[];
  }
  let plates: Plate[] = [];
  const used = () => new Set(plates.flatMap((p) => p.lines));
  for (const { l, a } of amounts) {
    const ms = mates(l);
    if (ms.length) plates.push({ stack: a, line: l, lines: [l, ...ms] });
  }
  for (const { l, a } of amounts) {
    if (plates.some((p) => p.line === l)) continue;
    const ms = mates(l, true);
    if (ms.length) plates.push({ stack: a, line: l, lines: [l, ...ms] });
  }
  // (all-in in the stack's place: on a plate with no amount)
  for (const [l, act] of actions) {
    if (act.kind !== "all-in" || act.amount || used().has(l)) continue;
    const ms = mates(l).filter((m) => !used().has(m));
    const other = ms.find((m) => actions.get(m)?.kind === "all-in");
    if (ms.length && !plates.some((p) => p.lines.includes(other ?? l))) plates.push({ stack: { amount: { value: 0, unit: "money" }, allIn: true, conf: act.conf, box: l.box, from: l.text }, line: l, lines: [l, ...ms] });
  }

  const bets: BetRead[] = [];
  const loose: BetRead[] = [];
  // your buttons: action words level in a row, below every seat
  const buttonsAt = (foot: number, tall: number) => {
    const low = [...actions].filter(([l]) => l.box.y > foot - tall);
    return low.filter(([l]) => low.some(([o]) => o !== l && Math.abs(o.box.y - l.box.y) <= 0.8 * l.box.h));
  };
  // seats whose stack wasn't read: a name or an action where a seat would be, far from every seat found (left out, it
  // would shift everyone's position). Where another seat mirrors it, or on a plate like theirs, or an action on its own
  const unread = (): Plate[] => {
    const rings = plates.map((p) => centreOf(p.stack.box));
    const middle = middleOf(plates.map((p) => p.stack.box), board, pot);
    const tall = mean(plates.map((p) => p.stack.box.h));
    const reach = Math.min(...rings.map((c) => dist(c, middle)));
    const boxes = plates.map((p) => unionBox(p.lines.map((l) => l.box)));
    const foot = Math.max(...boxes.map((b) => b.y + b.h));
    const taken = used();
    const far = (b: Box) => boxes.every((o) => boxGap(o, b) > 2.8 * tall);
    const wide = (g: OcrLine["ground"]) => (g?.x1 ?? 0) - (g?.x0 ?? 0);
    const found: Plate[] = [];
    const all = [...words, ...[...actions.keys()].filter((l) => !words.includes(l))];
    const act = (l: OcrLine) => (actions.get(l)?.conf ?? 0) >= 0.7 && l.box.y + l.box.h < foot + 2.8 * tall;
    const yours = new Set(buttonsAt(foot, tall).map(([l]) => l));
    for (const l of all) {
      if (taken.has(l) || yours.has(l) || !/[a-z]{2}/i.test(l.text) || !far(l.box) || /\b(empty|open|sit|seat|join|available|table|hand|hold.?em|limit|level|blinds?|ante|pot)\b|#/i.test(l.text)) continue;
      const c = centreOf(l.box);
      if (dist(c, middle) < 0.75 * reach) continue;
      const plate = l.conf >= 60 && l.ground && plates.some((p) => p.line.ground && alike(p.line.ground, l.ground, 20) && wide(l.ground) >= 0.7 * wide(p.line.ground) && wide(l.ground) <= 1.5 * wide(p.line.ground));
      if (!(act(l) || ((plate || l.conf >= 60) && ringed(c, rings, pot, tall, 2)))) continue;
      const same = found.find((f) => boxGap(unionBox(f.lines.map((x) => x.box)), l.box) <= 2.8 * tall);
      if (same) same.lines.push(l);
      else found.push({ line: l, lines: [l], stack: { amount: { value: 0, unit: "money" }, allIn: false, unread: true, conf: 0, box: l.box, from: "" } });
    }
    return plates.length + found.length <= 9 ? found : [];
  };
  const asBet = (x: { a: StackRead }): BetRead => ({ amount: x.a.amount, conf: x.a.conf, box: x.a.box, from: x.a.from });
  const left = amounts.filter((x) => !plates.some((p) => p.line === x.l));
  if (plates.length >= 2) {
    const middle = middleOf(plates.map((p) => p.stack.box), board, pot);
    const reach = plates.map((p) => dist(centreOf(p.stack.box), middle));
    const tall = mean(plates.map((p) => p.stack.box.h));
    const named = [...plates];
    for (const x of left) {
      const c = centreOf(x.a.box);
      // a stack whose name wasn't read: on a plate's ground, as far out as the seats are, and not on the way in from one
      const near = Math.min(...plates.map((p) => aside(c, centreOf(p.stack.box), middle).off));
      // (a bet's pill can have the plates' colour, not their size)
      const wide = (g: OcrLine["ground"]) => (g?.x1 ?? 0) - (g?.x0 ?? 0);
      const onPlate = x.l.ground ? plates.some((p) => p.line.ground && alike(p.line.ground, x.l.ground, 20) && wide(x.l.ground) >= 0.7 * wide(p.line.ground) && wide(x.l.ground) <= 1.5 * wide(p.line.ground)) : false;
      if (onPlate && near > 4 * tall && dist(c, middle) >= 0.8 * Math.min(...reach) && ringed(c, named.map((p) => centreOf(p.stack.box)), pot, tall)) plates.push({ stack: { ...x.a, conf: x.a.conf * 0.7 }, line: x.l, lines: [x.l] });
      else if (c.y > Math.min(...plates.map((p) => p.stack.box.y)) - 6 * tall) bets.push(asBet(x));
    }
  } else {
    // no plates to go by: every amount a seat's, but one on the way from another to the middle
    const all = readStacks(rest);
    const middle = middleOf(all.map((s) => s.box), board, pot);
    const far = [...all].sort((a, b) => dist(centreOf(b.box), middle) - dist(centreOf(a.box), middle));
    const kept: StackRead[] = [];
    for (const s of far) {
      const c = centreOf(s.box);
      const seat = kept.find((k) => aside(c, centreOf(k.box), middle).off <= 2 * s.box.h && dist(c, centreOf(k.box)) < 0.75 * dist(centreOf(k.box), middle));
      if (seat) bets.push({ amount: s.amount, conf: s.conf, box: s.box, from: s.from });
      else kept.push(s);
    }
    plates = kept.map((stack) => {
      const line = rest.find((l) => l.text === stack.from && overlapX(l.box, stack.box) > 0 && gapY(l.box, stack.box) < 0)!;
      return { stack, line, lines: [line] };
    });
  }
  // (a table has nine seats at most here: the ones with a name, then the outer ones)
  if (plates.length > 9) {
    const middle = middleOf(plates.map((p) => p.stack.box), board, pot);
    plates = plates.sort((a, b) => Number(b.lines.length > 1) - Number(a.lines.length > 1) || dist(centreOf(b.stack.box), middle) - dist(centreOf(a.stack.box), middle)).slice(0, 9);
  }
  if (plates.length >= 3 && plates.length < 9) plates.push(...unread());
  const seats: SeatSpot[] = plates.map((p) => ({ stack: p.stack, plate: unionBox(p.lines.map((l) => l.box)), bet: null, label: null, in: null, inConf: 0, inWhy: "" }));
  if (!seats.length) return { seats, buttons: null, loose: bets };
  const middle = middleOf(seats.map((s) => s.stack.box), board, pot);
  const tall = mean(seats.map((s) => s.stack.box.h));

  const row = buttonsAt(Math.max(...seats.map((s) => s.plate.y + s.plate.h)), tall);
  const kinds = new Set(row.map(([, a]) => a.kind));
  const buttons = kinds.size >= 2 ? { call: row.find(([, a]) => a.kind === "call")?.[1].amount ?? null, check: kinds.has("check") } : null;
  const onButtons = new Set(buttons ? row.map(([l]) => l) : []);

  // labels: on the plate, or a tag at its edge
  for (const [l, act] of actions) {
    if (onButtons.has(l)) continue;
    const own = seats.findIndex((s, i) => plates[i]!.lines.includes(l) && (plates[i]!.line !== l || !!s.stack.unread));
    let at = own;
    if (at < 0 && !plates.some((p) => p.line === l)) {
      const by = seats.map((s, i) => [boxGap(s.plate, l.box), i] as const).sort((a, b) => a[0] - b[0])[0];
      if (by && by[0] <= 2.6 * tall) at = by[1];
    }
    if (at < 0) continue;
    const s = seats[at]!;
    // (two on one seat: the surer, an all-in over the bet that made it)
    if (!s.label || act.conf > s.label.conf || act.kind === "all-in") s.label = act;
  }

  // bets to seats: the cheapest way to give each seat at most one
  const cost = bets.map((b) => seats.map((s) => offLine(centreOf(b.box), centreOf(s.plate), middle)));
  const limit = 0.6 * Math.max(...seats.map((s) => dist(centreOf(s.plate), middle)));
  const best = assign(cost, limit);
  bets.forEach((b, i) => {
    const s = best[i]! >= 0 ? seats[best[i]!]! : null;
    if (s) s.bet = b;
    else loose.push(b);
  });

  // who is in. A fold said is a fold; card backs at some seats say who else is in, and a plate dimmed beside brighter ones
  // who isn't
  const light = plates.map((p) => p.line.contrast ?? 0);
  const top = Math.max(...light);
  const sorted = [...light].sort((a, b) => a - b);
  // (the widest step in how bright they are; of two about as wide, the upper one: dimmed plates over two grounds differ)
  const steps = sorted.slice(1).map((v, i) => ({ at: (v + sorted[i]!) / 2, by: sorted[i]! / Math.max(1, v) }));
  const jump = steps.filter((s) => s.by <= Math.min(...steps.map((x) => x.by)) + 0.1).at(-1);
  const dimBelow = top > 0 && jump && jump.by < 0.82 ? jump.at : 0;
  // (what looks like a back at a dimmed seat or two, and at none of the bright ones, is something else: a piece of the rim)
  const found = backsAt(seats, shapes, lines, tall, again);
  const heroSeat = hero ? nearest(seats, centreOf(hero)) : -1;
  const others = seats.flatMap((s, i) => (i !== heroSeat && s.label?.kind !== "fold" ? [i] : []));
  const against = dimBelow && found ? others.filter((i) => light[i]! >= dimBelow !== found.has(i)).length : 0;
  const backs = found && (against > found.size || against * 2 > others.length) ? null : found;
  seats.forEach((s, i) => {
    const say = (v: boolean, conf: number, why: string) => Object.assign(s, { in: v, inConf: conf, inWhy: why });
    const faceUp = shown.some((b) => nearest(seats, centreOf(b)) === i);
    if (s.label?.kind === "fold") say(false, 0.95 * s.label.conf, "a fold printed at the seat");
    else if (i === heroSeat) say(true, 0.95, "your cards");
    else if (faceUp) say(true, 0.95, "cards shown");
    else if (s.label && s.label.kind !== "straddle") say(true, 0.9 * s.label.conf, "an action printed at the seat");
    else if (backs?.has(i)) say(true, 0.9, "card backs at the seat");
    else if (dimBelow && light[i]! < dimBelow) say(false, 0.8, "the seat is dimmed");
    else if (s.stack.allIn) say(true, 0.8, "all-in");
    else if (backs) say(false, 0.75, "no cards at the seat");
    else if (dimBelow) say(true, 0.7, "the seat isn't dimmed");
    else if (shown.length) say(false, 0.5, "no cards shown at the seat");
  });
  return { seats, buttons, loose };
}

export function nearest(seats: readonly { plate: Box }[], p: Pt): number {
  let best = -1, bd = Infinity;
  seats.forEach((s, i) => {
    const b = s.plate;
    // (to the plate's box, its middle breaking a tie)
    const d = Math.hypot(Math.max(b.x - p.x, 0, p.x - (b.x + b.w)), Math.max(b.y - p.y, 0, p.y - (b.y + b.h))) + 0.05 * dist(centreOf(b), p);
    if (d < bd) [best, bd] = [i, d];
  });
  return best;
}

/** The seats with card backs by them: small solid shapes, no text on them, all about one size. Null where none show (a
 * table that draws no backs, or none could be told). */
function backsAt(seats: readonly SeatSpot[], shapes: readonly Shape[], lines: readonly OcrLine[], tall: number, again?: SeatingInput["again"]): Set<number> | null {
  const hit = (a: Box, b: Box) => overlapX(a, b) > 0 && gapY(a, b) < 0;
  // (a round one, an avatar or a chip, fills less of its box)
  const squarish = (s: Shape) => s.fill >= 0.84 || (s.fill >= 0.79 && Math.abs(s.w / s.h - 1) > 0.08);
  const like = shapes.filter((s) => squarish(s) && s.h >= 1.3 * tall && s.h <= 8 * tall && s.w / s.h >= 0.5 && s.w / s.h <= 2.6 && !lines.some((l) => /[a-z0-9]{2}/i.test(l.text) && l.conf >= 50 && l.box.h <= 1.8 * tall && hit(l.box, s)));
  const at = like.flatMap((s) => {
    const i = nearest(seats, centreOf(s));
    const p = seats[i]?.plate;
    if (!p) return [];
    const d = Math.hypot(Math.max(0, -overlapX(p, s)), Math.max(0, gapY(p, s)));
    return d <= 4 * tall ? [{ s, i }] : [];
  });
  if (!at.length) return null;
  // the size most of them have
  const groups = at.map((a) => at.filter((b) => Math.abs(b.s.h - a.s.h) <= 0.15 * a.s.h && Math.abs(b.s.w - a.s.w) <= 0.2 * a.s.w));
  const most = groups.sort((a, b) => b.length - a.length)[0]!;
  const out = new Set(most.map((m) => m.i));
  // (one that touches the rim or a plate is no shape of its own: looked for as the same drawing again)
  const one = [...most].sort((a, b) => b.s.fill - a.s.fill)[0]!.s;
  if (again)
    seats.forEach(({ plate: p }, i) => {
      const mx = one.w + 1.5 * tall, my = one.h + 1.5 * tall;
      if (!out.has(i) && again(one, { x: p.x - mx, y: p.y - my, w: p.w + 2 * mx, h: p.h + 2 * my })) out.add(i);
    });
  return out;
}

/** Each row (a bet) its own column (a seat) at the least total cost, a cost over `limit` left out: seats as bits, at most
 * nine of them. */
export function assign(cost: readonly (readonly number[])[], limit: number): number[] {
  const n = cost[0]?.length ?? 0;
  let best = new Map<number, { total: number; pick: number[] }>([[0, { total: 0, pick: [] }]]);
  for (const row of cost) {
    const next = new Map<number, { total: number; pick: number[] }>();
    const offer = (mask: number, total: number, pick: number[]) => {
      const old = next.get(mask);
      if (!old || total < old.total) next.set(mask, { total, pick });
    };
    for (const [mask, v] of best) {
      offer(mask, v.total + limit, [...v.pick, -1]);
      for (let j = 0; j < n; j++) if (!(mask & (1 << j)) && row[j]! <= limit) offer(mask | (1 << j), v.total + row[j]!, [...v.pick, j]);
    }
    best = next;
  }
  return [...best.values()].sort((a, b) => a.total - b.total)[0]?.pick ?? [];
}
