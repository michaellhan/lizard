// The betting a picture's chips fit. A screenshot shows one moment: the chips in front of each player, the pot, what is
// left behind, perhaps what each last did. Often more than one line of play leaves the table looking like that, so this
// works out every line it can that fits, each replayed through the table engine (poker/table.ts) and checked chip for
// chip, and puts the likeliest first. What makes one likelier is written here (common sizes, a raise before a limp, the
// raiser betting on): a rule of thumb, not a measured frequency, so no percentage is given. Every action says whether it
// was read off the picture, follows from the chips, or is assumed; nothing worked out is ever marked read.
import { orderPost, seatLabel, seatsOf } from "@/poker/seats";
import { NEED, noLines, simulate, STREETS, type Lines, type Move, type Street } from "@/poker/table";
import { positionsClockwise } from "./layout";
import { UNREAD_STACK, type ActionKind } from "./numbers";
import type { Reading } from "./read";

/** read: printed on the picture; worked: follows from its chips; assumed: fits, and so does something else */
export type Basis = "read" | "worked" | "assumed";
export interface LineMove extends Move {
  basis: Basis;
}
export type LineMoves = Record<Street, LineMove[]>;

export interface ChipSeat {
  pos: string;
  /** in front of it on this street, bb */
  bet: number;
  /** left behind, bb */
  behind: number;
  /** still in the hand; null: the picture doesn't say */
  in: boolean | null;
  label: ActionKind | null;
  /** whether each was read surely */
  sure: { bet: boolean; in: boolean; label: boolean };
}

/** What the picture shows of the chips, in big blinds. */
export interface Chips {
  players: number;
  /** board cards out */
  cards: number;
  /** the cards are face up at the end: nobody is to act */
  over: boolean;
  sb: number;
  /** each seat's ante, and one the big blind pays for the table */
  ante: number;
  bbAnte: number;
  /** the first seat posted a 2bb straddle */
  straddle: boolean;
  /** pots shown: with this street's bets in, without them, or one the picture doesn't say which */
  pot: { all?: number; before?: number; either?: number };
  seats: ChipSeat[];
  hero: string | null;
  /** your own buttons show: it's your turn, with what it costs to call */
  turn: { call: number | null; check: boolean } | null;
  /** how far two amounts read may be apart and still be the same (a room showing big blinds rounds them) */
  near: number;
}

export interface Candidate {
  lines: LineMoves;
  street: Street;
  /** whose turn it is, or null: the hand is over */
  toAct: string | null;
  /** how many of the last street's actions Study opens after: all of them while someone is to act */
  at: number;
  /** each seat's chips at the start of the hand, bb, ante included */
  stacks: Record<string, number>;
  sb: number;
  ante: number;
  bbAnte: number;
  straddle: boolean;
  /** lower is likelier: only for the order */
  cost: number;
  /** what had to be put right or assumed for it to fit, in words */
  notes: string[];
}

export interface LineResult {
  /** likeliest first */
  candidates: Candidate[];
  /** more lines fit than are listed */
  more: number;
  notes: string[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const total = (xs: Iterable<number>) => [...xs].reduce((a, b) => a + b, 0);
const MOST = 6;

// ---- this street: every order of actions that leaves these chips in front

interface Ctx {
  c: Chips;
  street: Street;
  order: readonly string[];
  /** who started the street */
  from: ReadonlySet<string>;
  /** chips in the middle before it */
  before: number;
  bet: Record<string, number>;
  seat: Record<string, ChipSeat>;
  labelled: boolean;
  /** a fold printed at a seat is this street's: some seats that left say it and others don't */
  foldsHere: boolean;
}

interface Node {
  moves: LineMove[];
  bets: Record<string, number>;
  level: number;
  inc: number;
  raises: number;
  limps: number;
  hidden: number;
  acted: ReadonlySet<string>;
  out: ReadonlySet<string>;
  last: Readonly<Record<string, ActionKind>>;
  next: number;
  cost: number;
  bettor: string | null;
}

interface Played {
  moves: LineMove[];
  toAct: string | null;
  cost: number;
  bettor: string | null;
  out: ReadonlySet<string>;
}

/** What a raise to `to` costs in likelihood, by how usual its size is. */
function sizeCost(x: Ctx, n: Node, to: number, allIn: boolean): number {
  if (allIn) return 0.8;
  if (x.street === "preflop") {
    const u = x.c.straddle ? 2 : 1;
    if (n.raises === 0) {
      const a = (to - n.limps * u) / u;
      return a <= 3.6 ? 0 : a <= 5 ? 0.6 : 2;
    }
    const k = to / n.level;
    return k >= 2.4 && k <= 4.6 ? 0 : k <= 6 ? 0.6 : 1.6;
  }
  const pot = x.before + total(Object.values(n.bets));
  if (n.raises === 0) return to <= 1.3 * pot ? 0 : 1;
  const k = to / n.level;
  return k >= 2 && k <= 4.5 ? 0 : 0.8;
}

/** A raise nobody's chips show any more (the same seat put more in after it): a usual size that leaves the next one legal. */
function assumedRaise(x: Ctx, n: Node, top: number): number | null {
  const u = x.c.straddle ? 2 : 1;
  const usual = x.street === "preflop" ? (n.raises === 0 ? 2.5 * u + n.limps * u : 3.2 * n.level) : n.raises === 0 ? Math.max(1, 0.5 * x.before) : 3 * n.level;
  const most = (top + n.level) / 2; // (the next raise is at least as big as this one)
  const to = usual <= most ? Math.round(usual * 2) / 2 : Math.floor(most * 2) / 2;
  return to >= n.level + n.inc - 1e-9 && to < top - x.c.near ? to : null;
}

function playStreet(x: Ctx): Played[] {
  const { c, order, from, bet, seat, street } = x;
  const pre = street === "preflop";
  const near = c.near;
  const found: Played[] = [];
  const top = Math.max(0, ...Object.values(bet));
  const levels = [...new Set(Object.values(bet))].filter((v) => v > near).sort((a, b) => a - b).filter((v, i, a) => i === 0 || v - a[i - 1]! > near);
  const bets: Record<string, number> = Object.fromEntries(order.map((p) => [p, 0]));
  if (pre) {
    const posts: [string, number][] = [["SB", c.sb], ["BB", 1], ...(c.straddle ? [[seatsOf(c.players)[0]!, 2] as [string, number]] : [])];
    for (const [p, v] of posts) bets[p] = Math.min(v, bet[p]! + seat[p]!.behind);
    // (less in front than was posted: not read, or not these blinds)
    for (const [p] of posts) if (bet[p]! < bets[p]! - near) return [];
  }
  const chips = (p: string) => bet[p]! + seat[p]!.behind;
  const isIn = (p: string) => from.has(p);
  let nodes = 0;
  const pending = (n: Node, p: string) => isIn(p) && !n.out.has(p) && n.bets[p]! < chips(p) - 1e-9 && (!n.acted.has(p) || n.bets[p]! < n.level - near);
  const nextOf = (n: Node): number => {
    const live = order.filter((p) => isIn(p) && !n.out.has(p));
    if (live.length <= 1) return -1;
    const movers = live.filter((p) => n.bets[p]! < chips(p) - 1e-9);
    if (movers.length === 1 && n.bets[movers[0]!]! >= n.level - near && (n.raises > 0 || !pre)) return -1;
    for (let k = 0; k < order.length; k++) if (pending(n, order[(n.next + k) % order.length]!)) return (n.next + k) % order.length;
    return -1;
  };
  const fits = (n: Node, toAct: string | null): number | null => {
    let cost = 0;
    for (const p of order) {
      if (Math.abs(n.bets[p]! - bet[p]!) > near) return null;
      if (!isIn(p)) continue;
      const s = seat[p]!;
      if (s.in === false && !n.out.has(p)) return null;
      if (s.in === true && n.out.has(p)) return null;
      const did = n.last[p];
      if (s.label && s.label !== "straddle") {
        if (s.label === "all-in") {
          if (s.behind > near) return null;
        } else if (did === undefined) return null;
        else if (s.label !== did && !(s.label === "bet" && did === "raise") && !(s.label === "raise" && did === "bet")) return null;
      } else if (x.labelled && did !== undefined && did !== "fold") cost += 1.3;
    }
    if (c.turn) {
      if (!toAct || toAct !== c.hero) return null;
      const owe = Math.min(n.level, chips(toAct)) - n.bets[toAct]!;
      if (c.turn.check && owe > near) return null;
      if (c.turn.call !== null && Math.abs(c.turn.call - owe) > 2 * near) cost += 2.5;
    } else if (toAct !== c.hero) cost += 1.8;
    if (toAct === null) cost += 2;
    return cost;
  };
  const go = (n: Node) => {
    if (nodes++ > 30_000 || n.cost > 24) return;
    const i = nextOf(n);
    const p = i < 0 ? null : order[i]!;
    if (Math.max(...Object.values(n.bets)) >= top - near) {
      const c2 = fits(n, p);
      if (c2 !== null && (p !== null || n.moves.length)) found.push({ moves: n.moves, toAct: p, cost: n.cost + c2, bettor: n.bettor, out: n.out });
    }
    if (p === null) return;
    const s = seat[p]!;
    const had = n.bets[p]!;
    const owe = n.level - had;
    const step = (m: LineMove, more: Partial<Node>, cost: number) => go({ ...n, moves: [...n.moves, m], acted: new Set([...n.acted, p]), last: { ...n.last, [p]: m.action }, next: (i + 1) % order.length, ...more, cost: n.cost + cost });
    const done = (action: ActionKind) => s.label === action && s.sure.label;
    const isLast = Math.abs(had - bet[p]!) <= near;
    // fold: nothing more went in, and the picture doesn't show it in
    if (owe > near && isLast && s.in !== true) {
      const read = pre ? done("fold") || (s.in === false && s.sure.in) : x.foldsHere && done("fold");
      step({ pos: p, action: "fold", basis: read ? "read" : "worked" }, { out: new Set([...n.out, p]) }, pre && n.raises === 0 ? 0.4 : had > near && n.raises > 1 ? 0.7 : 0.4);
    }
    // check or call
    const to = Math.min(n.level, chips(p));
    if (to <= bet[p]! + near) {
      const free = owe <= near;
      const last = Math.abs(to - bet[p]!) <= near;
      const action = free ? "check" : "call";
      const read = last && done(action) && (free || s.sure.bet);
      const cost = free ? (pre ? 0.2 : 0.3) : pre ? (n.raises === 0 ? (p === "SB" ? 1.2 : 1.8) : n.raises === 1 ? (p === "BB" ? 0.7 : 1.2) : 1.1) : 0.8;
      step({ pos: p, action, basis: read ? "read" : "worked" }, { bets: { ...n.bets, [p]: to }, limps: n.limps + (pre && !free && n.raises === 0 ? 1 : 0) }, cost);
    }
    // bet or raise, to a size that shows somewhere, or to one that no longer does
    const others = order.some((q) => q !== p && isIn(q) && !n.out.has(q) && n.bets[q]! < chips(q) - 1e-9);
    if (!others) return;
    const raise = (v: number, shown: boolean) => {
      const allIn = v >= chips(p) - near;
      if (v < n.level + n.inc - near && !allIn) return;
      const action: Move["action"] = n.level <= 1e-9 ? "bet" : "raise";
      const last = Math.abs(v - bet[p]!) <= near;
      const read = last && s.sure.bet && s.sure.label && (s.label === action || (s.label === "all-in" && allIn));
      step(
        { pos: p, action, to: r2(v), basis: read ? "read" : shown ? "worked" : "assumed" },
        { bets: { ...n.bets, [p]: v }, level: v, inc: Math.max(n.inc, v - n.level), raises: n.raises + 1, hidden: n.hidden + (shown ? 0 : 1), acted: new Set([p]), bettor: p },
        (pre ? (n.raises === 0 ? 0.9 : 1.9) : n.raises === 0 ? 1 : 1.8) + sizeCost(x, n, v, allIn) + (shown ? 0 : 0.5),
      );
    };
    for (const v of levels) if (v > n.level + 1e-9 && v <= bet[p]! + near) raise(Math.abs(v - bet[p]!) <= near ? bet[p]! : v, true);
    if (n.hidden < 2 && bet[p]! > n.level + near) {
      const v = assumedRaise(x, n, Math.max(...levels));
      if (v !== null && v < bet[p]! - near && !levels.some((l) => Math.abs(l - v) <= near)) raise(v, false);
    }
  };
  go({ moves: [], bets, level: pre ? (c.straddle ? 2 : 1) : 0, inc: pre ? (c.straddle ? 2 : 1) : 1, raises: 0, limps: 0, hidden: 0, acted: new Set(), out: new Set(), last: {}, next: 0, cost: 0, bettor: null });
  return found;
}

// ---- the streets before: what made the pot

interface Before {
  lines: Partial<LineMoves>;
  cost: number;
  /** chips in by seat, antes aside */
  put: Record<string, number>;
  aggressor: string | null;
}

const SRP = [2, 2.2, 2.25, 2.5, 3, 3.5];
const THREE = [7.5, 8, 9, 10, 11, 12];
const FOUR = [20, 22, 24];
const FRACTIONS = [0.25, 0.33, 0.5, 0.66, 0.75, 1];

/** How unusual a preflop price is, in top blinds. */
function priceCost(kind: PreKind, v: number): number {
  if (kind === "srp") return v < 2 - 0.03 ? Infinity : v <= 3.6 ? (SRP.some((s) => Math.abs(s - v) < 0.03) ? 0 : 0.35) : v <= 5 ? 1 : v <= 7 ? 2.2 : 4;
  if (kind === "3bet") return v < 4 ? Infinity : v >= 6.5 && v <= 12.5 ? (THREE.some((s) => Math.abs(s - v) < 0.06) ? 0 : 0.2) : v >= 5 && v <= 16 ? 0.9 : v <= 20 ? 1.9 : 3.5;
  if (kind === "4bet") return v < 9 ? Infinity : v >= 17 && v <= 28 ? 0 : v >= 13 && v <= 36 ? 0.8 : 2.5;
  return 0;
}

type PreKind = "limp" | "srp" | "3bet" | "4bet";
interface Pre {
  kind: PreKind;
  moves: (price: number, assumed: boolean) => LineMove[] | null;
  aggressor: string | null;
  cost: number;
  /** limpers ahead of the raise, whose chips a usual raise adds to */
  limpers: number;
}

/** The preflops that send exactly these seats on, all in for the same price. */
function preflops(c: Chips, went: readonly string[]): Pre[] {
  const seats = seatsOf(c.players);
  const order = c.straddle ? [...seats.slice(1), seats[0]!] : seats;
  const on = new Set(went);
  const u = c.straddle ? 2 : 1;
  const last = order.at(-1)!; // (the big blind, or the straddle: in for the price already)
  const out: Pre[] = [];
  const fold = (pos: string): LineMove => ({ pos, action: "fold", basis: "worked" });
  if (on.has(last))
    out.push({
      kind: "limp",
      aggressor: null,
      limpers: 0,
      cost: 0.9 + 0.3 * Math.max(0, went.length - 2),
      moves: () => order.map((p) => (!on.has(p) ? fold(p) : { pos: p, action: p === last ? "check" : "call", basis: "worked" })),
    });
  went.forEach((r) => {
    const i = order.indexOf(r);
    const limpers = order.slice(0, i).filter((p) => on.has(p));
    const callers = order.slice(i + 1).filter((p) => on.has(p));
    out.push({
      kind: "srp",
      aggressor: r,
      limpers: limpers.length,
      cost: 1.4 * limpers.length + 0.5 * Math.max(0, callers.length - 1),
      moves: (price, assumed) => {
        const basis: Basis = assumed ? "assumed" : "worked";
        return [
          ...order.map((p): LineMove => (p === r ? { pos: p, action: "raise", to: price, basis } : !on.has(p) ? fold(p) : { pos: p, action: "call", basis: "worked" })),
          ...limpers.map((p): LineMove => ({ pos: p, action: "call", basis: "worked" })),
        ];
      },
    });
    // a raise before this one: the opener's, who called
    order.slice(0, i).forEach((o, k) => {
      if (!on.has(o) || order.slice(0, k).some((p) => on.has(p))) return;
      const between = order.slice(k + 1, i).filter((p) => on.has(p));
      const opened = (price: number) => (price >= 2 * 2.5 * u - u ? 2.5 * u : 2 * u);
      const cost = 1.1 + 0.9 * (went.length - 2);
      out.push({
        kind: "3bet",
        aggressor: r,
        limpers: 0,
        cost,
        moves: (price, assumed) => [
          ...order.map((p): LineMove => (p === o ? { pos: p, action: "raise", to: opened(price), basis: "assumed" } : p === r ? { pos: p, action: "raise", to: price, basis: assumed ? "assumed" : "worked" } : !on.has(p) ? fold(p) : { pos: p, action: "call", basis: "worked" })),
          { pos: o, action: "call", basis: "worked" },
          ...between.map((p): LineMove => ({ pos: p, action: "call", basis: "worked" })),
        ],
      });
      if (went.length === 2)
        out.push({
          kind: "4bet",
          aggressor: o,
          limpers: 0,
          cost: 2.4,
          moves: (price, assumed) => {
            const open = 2.5 * u;
            const three = Math.max(2 * open - u, Math.min(Math.round((price / 2.3) * 2) / 2, (price + open) / 2));
            if (price < 2 * three - open - 1e-9) return null;
            return [
              ...order.map((p): LineMove => (p === o ? { pos: p, action: "raise", to: open, basis: "assumed" } : p === r ? { pos: p, action: "raise", to: r2(three), basis: "assumed" } : fold(p))),
              { pos: o, action: "raise", to: price, basis: assumed ? "assumed" : "worked" },
              { pos: r, action: "call", basis: "worked" },
            ];
          },
        });
    });
  });
  return out;
}

/** A street everyone in `on` came through: checked, or one bet that all called but the seats that left. */
function through(players: number, on: readonly string[], leave: readonly string[], bettor: string | null, to: number, basis: Basis): LineMove[] {
  const order = orderPost(players).filter((p) => on.includes(p));
  if (!bettor) return order.map((pos) => ({ pos, action: "check", basis }));
  const i = order.indexOf(bettor);
  const reply = (pos: string): LineMove => ({ pos, action: leave.includes(pos) ? "fold" : "call", basis });
  return [...order.slice(0, i).map((pos): LineMove => ({ pos, action: "check", basis })), { pos: bettor, action: "bet", to, basis }, ...order.slice(i + 1).map(reply), ...order.slice(0, i).map(reply)];
}

const fractionCost = (f: number) => (f < 0.15 ? 3 : f > 1.6 ? 4 : f > 1.1 ? 1 : 4 * Math.min(...FRACTIONS.map((x) => Math.abs(x - f))));

/** Every way the streets before can have put `pot` in the middle and left `went` in, with `left` seats gone on the flop. */
function streetsBefore(c: Chips, streets: readonly Street[], went: readonly string[], pot: number | null): Before[] {
  const out: Before[] = [];
  const seats = seatsOf(c.players);
  const u = c.straddle ? 2 : 1;
  const antes = c.players * c.ante + c.bbAnte;
  const blinds: Record<string, number> = Object.fromEntries(seats.map((p) => [p, p === "SB" ? c.sb : p === "BB" ? 1 : 0]));
  if (c.straddle) blinds[seats[0]!] = 2;
  const slack = c.near;
  const gone = seats.filter((p) => !went.includes(p));
  const post = streets.filter((s) => s !== "preflop");
  // (who else saw the flop and left to a bet there: only a street that is over can hide it)
  const extras: string[][] = [[], ...(post.length && pot !== null ? gone.map((p) => [p]) : [])];
  for (const extra of extras) {
    const saw = [...went, ...extra];
    const dead = total(seats.filter((p) => !saw.includes(p)).map((p) => blinds[p]!));
    for (const pre of preflops(c, saw)) {
      const usual = (pre.kind === "limp" ? [1] : pre.kind === "srp" ? SRP.map((x) => x + pre.limpers) : pre.kind === "3bet" ? THREE : FOUR).map((x) => x * u);
      const price$ = (v: number) => (pre.kind === "limp" ? (Math.abs(v - u) <= Math.max(0.011, slack) ? 0 : Infinity) : priceCost(pre.kind, (v - pre.limpers * u) / u));
      // which of the streets were bet, as bits
      for (let bits = 0; bits < 1 << post.length; bits++) {
        const bet = post.filter((_, i) => bits & (1 << i));
        if (extra.length && bet[0] !== "flop") continue;
        const base = pre.cost + 1.5 * extra.length + total(post.map((s) => (bet.includes(s) ? 0.8 : 0.7)));
        const options: { price: number; sizes: number[]; cost: number; assumed: boolean }[] = [];
        if (pot === null) {
          if (!bet.length) options.push({ price: pre.kind === "srp" ? 2.5 * u + pre.limpers * u : usual[Math.floor(usual.length / 2)]!, sizes: [], cost: 0, assumed: true });
        } else {
          const rest = pot - antes - dead;
          if (!bet.length) {
            let price = rest / saw.length;
            const exact = usual.find((v) => Math.abs(v - price) <= Math.max(0.011, (1.5 * slack) / saw.length + 0.011));
            if (exact !== undefined) price = exact;
            options.push({ price: r2(price), sizes: [], cost: price$(r2(price)), assumed: false });
          } else
            for (const price of usual) {
              const each = (rest - saw.length * price) / went.length; // what each one still in put in after the flop
              if (each < 1 - slack) continue;
              const p0 = antes + dead + saw.length * price;
              if (bet.length === 1) options.push({ price, sizes: [r2(each)], cost: price$(price) + fractionCost(each / p0), assumed: true });
              else
                for (const f of FRACTIONS) {
                  const one = Math.max(1, Math.round(f * p0 * 2) / 2);
                  const p1 = p0 + went.length * one;
                  if (bet.length === 2) {
                    const two = each - one;
                    if (two >= 1 - 1e-9) options.push({ price, sizes: [one, r2(two)], cost: price$(price) + fractionCost(one / p0) + fractionCost(two / p1), assumed: true });
                  } else {
                    // (three bets: the last two the same part of the pot)
                    let best: { two: number; three: number; cost: number } | null = null;
                    for (const g of FRACTIONS) {
                      const two = Math.max(1, Math.round(g * p1 * 2) / 2);
                      const three = each - one - two;
                      const k = fractionCost(two / p1) + fractionCost(three / (p1 + went.length * two));
                      if (three >= 1 - 1e-9 && (!best || k < best.cost)) best = { two, three: r2(three), cost: k };
                    }
                    if (best) options.push({ price, sizes: [one, best.two, best.three], cost: price$(price) + fractionCost(one / p0) + best.cost, assumed: true });
                  }
                }
            }
        }
        const o = options.filter((x) => Number.isFinite(x.cost)).sort((a, b) => a.cost - b.cost)[0];
        if (!o) continue;
        const moves = pre.moves(o.price, o.assumed);
        if (!moves) continue;
        const first = orderPost(c.players).find((p) => went.includes(p))!;
        // (who bet: the last raiser, or else the first to act)
        const bettors = !bet.length ? [null] : pre.aggressor && went.includes(pre.aggressor) ? (first !== pre.aggressor ? [pre.aggressor, first] : [first]) : [first, orderPost(c.players).filter((p) => went.includes(p)).at(-1)!];
        for (const [k, bettor] of bettors.entries()) {
          const lines: Partial<LineMoves> = { preflop: moves };
          const put: Record<string, number> = { ...blinds };
          for (const m of moves) if (m.action === "raise") put[m.pos] = m.to!;
          for (const p of saw) put[p] = o.price;
          let j = 0;
          let here = saw;
          for (const s of post) {
            const isBet = bet.includes(s);
            const size = isBet ? o.sizes[j++]! : 0;
            // (with two streets or a price to share the pot between, how it was shared is assumed)
            const basis: Basis = o.assumed && (isBet || bet.length > 0) ? "assumed" : pot === null ? "assumed" : "worked";
            lines[s] = through(c.players, here, isBet ? extra : [], isBet ? bettor : null, size, basis);
            if (isBet) {
              here = [...went];
              for (const p of went) put[p]! += size;
            }
          }
          out.push({ lines, put, cost: base + o.cost + 1.1 * k, aggressor: bettor ?? pre.aggressor });
        }
      }
    }
  }
  return out.sort((a, b) => a.cost - b.cost).slice(0, 12);
}

// ---- both together

const keyOf = (l: LineMoves) => STREETS.map((s) => l[s].map((m) => `${m.pos}${m.action}${m.to !== undefined ? Math.round(m.to * 10) : ""}`).join(",")).join("|");
const subsets = (xs: readonly string[], most: number): string[][] => {
  const out: string[][] = [[]];
  for (const x of xs) for (const s of [...out]) if (s.length < most) out.push([...s, x]);
  return out;
};

interface Case {
  c: Chips;
  before: number | null;
  cost: number;
  notes: string[];
}

/** What the pots shown leave in the middle before this street, and the bets they ask for that weren't read. */
function cases(c: Chips): Case[] {
  const { near } = c;
  const inFront = total(c.seats.map((s) => s.bet));
  const antes = c.players * c.ante + c.bbAnte;
  const pre = c.cards === 0;
  const words = (x: number) => `${r2(x)}bb`;
  const name = (p: string) => seatLabel(p, c.players);
  const pots: { all?: number | undefined; before?: number | undefined; cost: number; says?: string }[] = [];
  const { all, before, either } = c.pot;
  if (all !== undefined || before !== undefined) pots.push({ all, before, cost: 0 });
  else if (either !== undefined) pots.push({ all: either, cost: 0, says: inFront > near && !pre ? "with the bets in front counted in it" : "" }, ...(inFront > near ? [{ before: either, cost: 0.4, says: pre ? "" : "as without the bets in front" }] : []));
  else pots.push({ cost: 0 });
  const out: Case[] = [];
  const wide = near * Math.max(2, Math.sqrt(c.seats.filter((s) => s.bet > 0).length + 1) + 1);
  for (const p of pots) {
    const start = pre ? antes : p.before;
    const bets = p.all !== undefined && start !== undefined ? p.all - start : undefined;
    // the pot before the street, where the picture only shows it with the bets
    const mid = start ?? (p.all !== undefined ? p.all - inFront : undefined);
    const agree = (bets === undefined || Math.abs(bets - inFront) <= wide) && (!pre || p.before === undefined || Math.abs(p.before - antes) <= wide);
    if (agree) {
      out.push({ c, before: mid ?? null, cost: p.cost, notes: p.says ? [`Pot taken ${p.says}: the picture doesn't say.`] : [] });
      continue;
    }
    // an ante nobody printed
    const over = pre ? (p.all !== undefined ? p.all - inFront : (p.before ?? 0)) - antes : 0;
    if (pre && !antes && over > near) {
      const each = over / c.players;
      if (Math.abs(over - 1) <= wide) out.push({ c: { ...c, bbAnte: 1 }, before: 1, cost: p.cost + 1, notes: [`The pot holds ${words(over)} more than the chips in front of the players: taken as a big blind ante.`] });
      else if (each >= 0.07 && each <= 0.35) out.push({ c: { ...c, ante: r2(each) }, before: over, cost: p.cost + 1.2, notes: [`The pot holds ${words(over)} more than the chips in front of the players: taken as an ante of ${words(each)} each.`] });
    }
    // one bet not read, or read wrong: the one that makes the pot right
    if (bets !== undefined)
      for (const s of c.seats) {
        const should = bets - (inFront - s.bet);
        if (should < -near || s.in === false || Math.abs(should - s.bet) <= near) continue;
        const was = s.bet;
        const v = Math.max(0, r2(should));
        out.push({
          c: { ...c, seats: c.seats.map((q) => (q === s ? { ...q, bet: v, sure: { ...q.sure, bet: false } } : q)) },
          before: start ?? null,
          cost: p.cost + (was > 0 && s.sure.bet ? 3.5 : 2.2),
          notes: [`The pot and the bets read don't add up: ${name(s.pos)}'s bet was taken as ${words(v)}${was > 0 ? `, not the ${words(was)} read` : ", which wasn't read"}.`],
        });
      }
    // (nothing puts it right: the bets as read, the pot left aside)
    out.push({ c, before: pre ? antes : (mid ?? null), cost: p.cost + 4, notes: ["The pot and the bets read don't add up: check them."] });
  }
  return out;
}

function solve(k: Case, wanted: { labels: boolean; seats: boolean }): Candidate[] {
  const c: Chips = {
    ...k.c,
    seats: k.c.seats.map((s) => ({ ...s, label: wanted.labels ? s.label : null, in: wanted.seats || s.in === null ? s.in : null })),
  };
  const seats = seatsOf(c.players);
  const seat = Object.fromEntries(c.seats.map((s) => [s.pos, s]));
  if (c.seats.length !== c.players || seats.some((p) => !seat[p])) return [];
  const bet = Object.fromEntries(c.seats.map((s) => [s.pos, s.bet]));
  const street: Street = c.cards === 0 ? "preflop" : c.cards === 3 ? "flop" : c.cards === 4 ? "turn" : "river";
  const pre = street === "preflop";
  const order = pre ? (c.straddle ? [...seats.slice(1), seats[0]!] : seats) : orderPost(c.players);
  const labelled = c.seats.some((s) => s.label && s.label !== "straddle" && s.label !== "fold" && s.label !== "all-in");
  const antes = c.players * c.ante + c.bbAnte;
  const inv0 = Object.fromEntries(seats.map((p) => [p, c.ante + (p === "BB" ? c.bbAnte : 0)]));
  const found: { played: Played; past: Before; cost: number }[] = [];
  const unknown = new Set<string>(); // (seats the picture doesn't show as in or out)
  const none: Before = { lines: {}, cost: 0, put: Object.fromEntries(seats.map((p) => [p, 0])), aggressor: null };
  if (pre) {
    for (const played of playStreet({ c, street, order, from: new Set(seats), before: antes, bet, seat, labelled, foldsHere: true })) found.push({ played, past: none, cost: played.cost });
  } else {
    // who saw this street: those still in, those with chips in front, and perhaps some who left on it with none
    const sure = seats.filter((p) => seat[p]!.in === true || bet[p]! > 0 || p === c.hero || (seat[p]!.label && seat[p]!.label !== "fold" && seat[p]!.label !== "straddle"));
    const unsaid = seats.filter((p) => !sure.includes(p) && seat[p]!.in === null);
    const gone = seats.filter((p) => !sure.includes(p) && seat[p]!.in === false);
    const saidFold = gone.filter((p) => seat[p]!.label === "fold");
    const telling = saidFold.length > 0 && saidFold.length < gone.length; // (some folds printed, others not: those are this street's)
    unsaid.forEach((p) => unknown.add(p));
    const groups: { on: string[]; cost: number }[] = [];
    const more = subsets(unsaid, unsaid.length <= 3 ? unsaid.length : 2).map((x) => ({ x, cost: sure.length + x.length < 2 ? Infinity : (sure.length < 2 ? 0.8 * (x.length - 1) : 1.2 * x.length) }));
    for (const m of more) {
      if (!Number.isFinite(m.cost)) continue;
      for (const g of c.over ? [[]] : subsets(gone, 2)) {
        const cost = telling ? total(gone.map((p) => (saidFold.includes(p) === g.includes(p) ? 0 : 2.5))) : 1.3 * g.length;
        if (cost < 6) groups.push({ on: [...sure, ...m.x, ...g], cost: m.cost + cost });
      }
    }
    groups.sort((a, b) => a.cost - b.cost);
    for (const g of groups.slice(0, 40)) {
      const on = seats.filter((p) => g.on.includes(p));
      const streets = STREETS.slice(0, STREETS.indexOf(street) + (c.over ? 1 : 0));
      const played: Played[] = c.over ? [{ moves: [], toAct: null, cost: 0, bettor: null, out: new Set() }] : playStreet({ c, street, order, from: new Set(on), before: k.before ?? 6, bet, seat, labelled, foldsHere: telling });
      if (!played.length) continue;
      const best = [...played].sort((a, b) => a.cost - b.cost).slice(0, 6);
      for (const past of streetsBefore(c, streets, on, k.before === null ? null : k.before))
        for (const p of best) found.push({ played: p, past, cost: g.cost + past.cost + p.cost + (p.bettor && past.aggressor && p.bettor !== past.aggressor && on.includes(past.aggressor) ? 0.6 : 0) });
    }
  }
  found.sort((a, b) => a.cost - b.cost);
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const f of found.slice(0, 400)) {
    const lines: LineMoves = { ...noLines(), ...f.past.lines } as LineMoves;
    // (who left before this street is only assumed where the picture doesn't show who is in)
    if (unknown.size) lines.preflop = lines.preflop.map((m) => (m.action === "fold" && unknown.has(m.pos) ? { ...m, basis: "assumed" } : m));
    if (!c.over) lines[street] = f.played.moves;
    const key = keyOf(lines);
    if (seen.has(key)) continue;
    seen.add(key);
    const stacks = Object.fromEntries(seats.map((p) => [p, r2(seat[p]!.behind + bet[p]! + f.past.put[p]! + inv0[p]!)]));
    if (!holds(c, lines, stacks, street, f.played.toAct, k.before)) continue;
    let cost = f.cost + k.cost;
    if (seats.some((p) => seat[p]!.in !== false && Math.abs(stacks[p]! - 100) <= 0.1)) cost -= 0.8;
    out.push({ lines, street, toAct: f.played.toAct, at: c.over ? 0 : f.played.toAct ? lines[street].length : lines[street].length - 1, stacks, sb: c.sb, ante: c.ante, bbAnte: c.bbAnte, straddle: c.straddle, cost, notes: unknown.size ? [...k.notes, "The picture doesn't show who is still in the hand: who folded before the flop is assumed."] : k.notes });
  }
  return out;
}

/** The line replayed through the table engine leaves the picture: the same chips in front, the same seat to act, the same
 * pot. (The big blind's ante isn't the engine's: its chips are taken off the stacks and the pot here.) */
function holds(c: Chips, lines: LineMoves, stacks: Record<string, number>, street: Street, toAct: string | null, before: number | null): boolean {
  const own = Object.fromEntries(Object.entries(stacks).map(([p, v]) => [p, p === "BB" ? v - c.bbAnte : v]));
  const bare: Lines = { preflop: lines.preflop, flop: lines.flop, turn: lines.turn, river: lines.river };
  const sim = simulate({ players: c.players, stacks: own, ante: c.ante, straddle: c.straddle, smallBlind: c.sb }, bare, NEED[street]);
  const loose = 3 * c.near + 0.02;
  if (c.over) return sim.handOver && (before === null || Math.abs(sim.pot + c.bbAnte - before) <= loose * 2);
  if (sim.toAct !== toAct) return false;
  const info = sim.streets[street];
  if (!info) return false;
  if (toAct && c.seats.some((s) => Math.abs(info.bets[s.pos]! - s.bet) > loose)) return false;
  const inFront = total(c.seats.map((s) => s.bet));
  return !toAct || before === null || Math.abs(sim.pot + c.bbAnte - inFront - before) <= loose * 2;
}

/** Chips that must be in front of a seat and weren't read there: a blind before the flop (it posted all the same), and
 * the bet a seat is said to have called. */
function filled(c: Chips, notes: string[]): Chips {
  const post: Record<string, number> = c.cards ? {} : { SB: c.sb, BB: 1, ...(c.straddle ? { [seatsOf(c.players)[0]!]: 2 } : {}) };
  const name = (s: ChipSeat) => seatLabel(s.pos, c.players);
  const top = Math.max(0, ...Object.values(post), ...c.seats.map((s) => s.bet));
  const seats = c.seats.map((s) => {
    if (s.bet > 0 || s.behind <= 0) return s;
    const called = s.label === "call" && s.sure.label && top > 0;
    const v = called ? top : post[s.pos];
    if (!v) return s;
    notes.push(called ? `${name(s)} is said to have called and no chips were read in front: taken as ${r2(v)}bb.` : `No blind was read in front of ${name(s)}: taken as posted.`);
    return { ...s, bet: v, sure: { ...s.sure, bet: false } };
  });
  return { ...c, seats };
}

/** The lines that fit the chips, likeliest first. Where nothing fits everything read, what was read least surely gives
 * way: first what the table prints each player did, then who it shows in the hand. */
export function linesFor(read: Chips): LineResult {
  const notes: string[] = [];
  const c = filled(read, notes);
  const all = cases(c);
  let found: Candidate[] = [];
  for (const wanted of [
    { labels: true, seats: true },
    { labels: false, seats: true },
    { labels: true, seats: false },
    { labels: false, seats: false },
  ]) {
    found = all.flatMap((k) => solve(k, wanted));
    if (!found.length) continue;
    if (!wanted.labels) notes.push("No line fits the actions the table prints together with its chips: the chips were gone by.");
    if (!wanted.seats) notes.push("No line fits the chips with who was read as folded: who is in was worked out again.");
    break;
  }
  found.sort((a, b) => a.cost - b.cost);
  const seen = new Set<string>();
  const unique = found.filter((f) => {
    const k = keyOf(f.lines);
    return seen.has(k) ? false : (seen.add(k), true);
  });
  // (only what is near the likeliest is worth offering)
  const worth = unique.filter((f) => f.cost <= (unique[0]?.cost ?? 0) + 5);
  return { candidates: worth.slice(0, MOST), more: Math.max(0, worth.length - MOST), notes };
}

// ---- from a reading

/** What the form says over the reading: your seat (the others' follow from it round the table) and how many board cards
 * are out. */
export interface Told {
  heroPos?: string;
  cards?: number;
}

/** The chips of a picture as read, or what is missing, in words. */
export function chipsOf(r: Reading, told: Told = {}): Chips | string {
  const seats = r.layout?.seats ?? [];
  const n = seats.length;
  if (n < 2 || n > 9) return "the seats' stacks weren't read";
  let pos: readonly (string | null)[] = seats.map((s) => s.pos);
  const me = seats.findIndex((s) => s.hero);
  if (told.heroPos && me >= 0 && pos[me] !== told.heroPos) {
    const dealer = seats.findIndex((_, d) => positionsClockwise(n, d)[me] === told.heroPos);
    if (dealer >= 0) pos = positionsClockwise(n, dealer);
  }
  if (pos.some((p) => !p)) return "the dealer button wasn't found, so nobody's position is known: choose your seat";
  if (!r.blinds && r.unit !== "bb") return "the blinds weren't read, so the chips aren't known in big blinds";
  if (told.cards === undefined && !r.cards.length) return "no cards were read, so the street isn't known: type the board";
  const cards = told.cards ?? (r.groups.boardGap ? -1 : r.groups.board.length);
  if (![0, 3, 4, 5].includes(cards)) return "the board wasn't read whole, so the street isn't known: put the board right";
  const b = r.blinds?.value;
  const bb = b?.bb ?? 1;
  const unitBB = r.unit === "bb";
  const inBB = (v: number) => (unitBB ? v : v / bb);
  const pot: Chips["pot"] = {};
  for (const p of r.pots) {
    const v = p.value.unit === "bb" || unitBB ? p.value.value : p.value.value / bb;
    if (p.kind === "total") pot.all ??= v;
    else if (p.kind === "main") pot.before ??= v;
    else pot.either ??= v;
  }
  // (a plain pot beside a main one is the whole pot)
  if (pot.before !== undefined && pot.all === undefined && pot.either !== undefined && pot.either >= pot.before) pot.all = pot.either;
  const hero = pos[me] ?? null;
  const doubt = seats.some((s) => s.stack.unread);
  const over = r.groups.hands.length > 1 && cards === 5 && !r.buttons && seats.every((s) => !s.bet);
  return {
    players: n,
    cards,
    over,
    sb: b ? b.sb / bb : 0.5,
    ante: b?.ante ? b.ante / bb : 0,
    bbAnte: b?.bbAnte ? b.bbAnte / bb : 0,
    straddle: n >= 3 && (!!b?.straddle || seats.some((s) => s.label?.kind === "straddle")),
    pot,
    seats: seats.map((s, i) => ({
      pos: pos[i]!,
      bet: s.bet ? inBB(s.bet.amount.value) : s.label?.amount && s.label.kind !== "straddle" ? inBB(s.label.amount.value) : 0,
      behind: s.stack.allIn ? 0 : s.stack.unread ? UNREAD_STACK : inBB(s.stack.amount.value),
      in: s.hero && r.hero ? true : s.in,
      label: s.label?.kind ?? null,
      // (a seat found without its stack: who is at which seat rests on it, so nothing is as sure as it was read)
      sure: { bet: !doubt && (s.bet ? s.bet.conf >= 0.6 : !s.label?.amount), in: !doubt && s.inConf >= 0.6, label: !doubt && !!s.label && s.label.conf >= 0.6 },
    })),
    hero,
    turn: r.buttons ? { call: r.buttons.call ? inBB(r.buttons.call.value) : null, check: r.buttons.check } : null,
    near: unitBB ? 0.06 : Math.max(0.002, 0.006 / bb),
  };
}

// ---- in words

/** The least sure of a line's actions: the line as a whole is no surer. (With none, where the hand stands was worked out.) */
export function basisOf(c: Pick<Candidate, "lines">): Basis {
  const all = STREETS.flatMap((s) => c.lines[s].map((m) => m.basis));
  return all.includes("assumed") ? "assumed" : all.length && all.every((b) => b === "read") ? "read" : "worked";
}

export interface Said {
  text: string;
  basis: Basis;
}

const list = (xs: readonly string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** Each street's actions in words, each with what it rests on; folds and checks in a row said once. */
export function sayLine(lines: LineMoves, players: number): { street: Street; said: Said[] }[] {
  const VERB = { fold: ["folds", "fold"], check: ["checks", "check"], call: ["calls", "call"], bet: ["bets", "bet"], raise: ["raises to", "raise to"], "all-in": ["goes all-in", "go all-in"] } as const;
  return STREETS.flatMap((street) => {
    const said: Said[] = [];
    const moves = lines[street];
    for (let i = 0; i < moves.length; ) {
      const m = moves[i]!;
      let k = i + 1;
      if (m.to === undefined) while (k < moves.length && moves[k]!.action === m.action && moves[k]!.basis === m.basis) k++;
      const who = moves.slice(i, k).map((x) => seatLabel(x.pos, players));
      said.push({ text: `${list(who)} ${VERB[m.action][who.length > 1 ? 1 : 0]}${m.to !== undefined ? ` ${r2(m.to)}` : ""}`, basis: m.basis });
      i = k;
    }
    return said.length ? [{ street, said }] : [];
  });
}

/** Whose turn it is in a line, in words. */
export const sayTurn = (c: Pick<Candidate, "toAct">, players: number): string => (c.toAct ? `${seatLabel(c.toAct, players)} to act` : "the betting is over");
