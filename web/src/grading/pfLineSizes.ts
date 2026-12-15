// The preflop game at a hand's own raise sizes (docs/ACCURACY.md section 46). A site's raises are seldom the charts': one
// more than PF_SIZE_TOL off the solve's left its decision, and every later one of the line, to the charts. The preflop
// solver takes each level of raise at a size of its own over the charts' (engine/pf_solve.py pf_tree "at"), so such a
// decision is read off a game solved in this browser with the line's raises in it (grading/pfDemand.ts). This module
// works out which game: it walks the hand's line on the solver's tree, raise by raise, and says what each level must be.
//
// A level whose raise is within PF_SIZE_TOL of the charts' size stays the charts', as the stored games are read; another
// takes the nearest point of a grid (PF_SIZE_GRID) whose points are so close that any size the solver takes is within
// PF_SIZE_TOL of one, so hands with slightly different raises ask one game and each is read at it as a stored game's
// sizes are. A decision needs only the levels on its own line; at the tables whose solves take long, lines whose levels
// don't contradict each other share a game (`mergeSizes`; pfPlan.ts SHARE_FROM, section 46.3).
//
// What the tree can't hold is said here in words, before a solve is spent on it: a raise past the sizes the solver takes
// (PF_SIZE_LIMITS), a fourth player in a single-raised or limped pot, a third in a 3bet one, a limp over a straddle, a
// 6bet that isn't all-in.
//
// Lazy: loaded with Analyze's grading, not the first script.
import { PF_SIZE_TOL } from "@/features/practice/pfGrade";
import type { Move } from "@/poker/table";
import { seatsOf } from "@/poker/seats";

/** The levels of raise the solver can size (engine/pf_engine.py AT_KEYS, in its order): the first raise (the small
 * blind's, or over limpers from a seat that posted or not), the 3bet (from a seat that posted, or the big blind's over
 * the small blind's raise), the 4bet, the 5bet. */
export const AT_KEYS = ["open", "sb_open", "iso", "blind_iso", "ip_3bet", "blind_3bet", "bvb_3bet", "four_x", "five_x"] as const;
export type AtKey = (typeof AT_KEYS)[number];
/** A level's size: the multiplier of the bet faced (the other callers' and limpers' chips on top), all-in, or the charts'. */
export type AtSize = number | "jam" | "chart";
export type AtSizes = Partial<Record<AtKey, AtSize>>;

/** The sizes the solver takes at each level (engine/pf_solve.py AT_LIMITS). */
export const PF_SIZE_LIMITS: Readonly<Record<AtKey, readonly [number, number]>> = {
  open: [2, 5],
  sb_open: [2, 5],
  iso: [2, 5],
  blind_iso: [2, 6],
  ip_3bet: [2, 5],
  blind_3bet: [2.5, 6],
  bvb_3bet: [2, 5],
  four_x: [1.8, 3.5],
  five_x: [1.8, 3.5],
};

const WIDE = [2.1, 2.5, 3, 3.5, 4.1, 5];
const BLIND = [2.5, 3, 3.5, 4, 4.8, 5.8];
const LATE = [1.9, 2.3, 2.75, 3.3];
/** The sizes asked at each level: steps of about a sixth, so every size within the limits is within PF_SIZE_TOL of one. */
export const PF_SIZE_GRID: Readonly<Record<AtKey, readonly number[]>> = {
  open: WIDE,
  sb_open: WIDE,
  iso: WIDE,
  blind_iso: [2.1, ...BLIND],
  ip_3bet: WIDE,
  blind_3bet: BLIND,
  bvb_3bet: WIDE,
  four_x: LATE,
  five_x: LATE,
};

/** The table a decision is solved at: its seats' stacks (before the ante), ante and straddle. */
export interface SizesTable {
  players: number;
  stacks: Readonly<Record<string, number>>;
  ante?: number;
  straddle?: boolean;
}

/** A raise read at another size than the hand's: whose, the hand's and the game's, bb. */
export type ReadAs = { who: string; want: number; to: number };

/** What a decision needs of its game. */
export interface LineSizes {
  /** each level of raise on the line, up to your own move: the charts' size, the grid's, or all-in */
  levels: AtSizes;
  /** the seats that limp in it (none: nobody may, but the small blind heads-up) */
  limpers: string[];
  /** a third player sees a flop at 7 to 9 players, where the solver's tree lets two unless asked */
  flop3: boolean;
  /** the line's all-ins whose stacks aren't the game's: the engine's walk says nothing of these */
  allins: ReadAs[];
  /** how far the raises before yours are from the game's, bb, of those the walk calls the same size (within SAME_SIZE) */
  slip: number;
  /** what each raise of the line is to on the game's tree, bb (the last is yours, where you raise) */
  tos: number[];
  /** the level your own raise (or all-in) is at; null where your move isn't one */
  mine: AtKey | null;
}

const EPS = 1e-9;
/** two sizes the engine's walk calls one, bb (pf_study.Solve.walk) */
const SAME_SIZE = 0.051;
const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Python's round: half to even. */
const round = (x: number) => {
  const f = Math.floor(x);
  return x - f === 0.5 ? (f % 2 ? f + 1 : f) : Math.round(x);
};

/** A level in words, for a refusal: "an open", "a 3bet from a blind". */
export const LEVEL_WORDS: Readonly<Record<AtKey, string>> = {
  open: "an open",
  sb_open: "the small blind's open",
  iso: "a raise over limpers",
  blind_iso: "a blind's raise over limpers",
  ip_3bet: "a 3bet",
  blind_3bet: "a 3bet from a blind",
  bvb_3bet: "the big blind's 3bet of the small blind",
  four_x: "a 4bet",
  five_x: "a 5bet",
};
const BY_BET: ReadonlySet<AtKey> = new Set(["ip_3bet", "blind_3bet", "bvb_3bet", "four_x", "five_x"]);

/** The game a decision needs, from the line before it and the move made, or why the solver's tree can't hold it.
 * `game`: the stacks it would be solved at; `hand`: the hand's own, for its all-ins. The walk is engine/pf_engine.py
 * build's with the charts' sizes (chart_to, and its all-in rule); pfLineSizes.test.ts holds it to the engine's trees. */
export function lineSizes(game: SizesTable, hand: SizesTable, line: readonly Move[], own: Move): LineSizes | { why: string } {
  const seats = seatsOf(game.players);
  const n = seats.length;
  const [sb, bb] = [seats[n - 2]!, seats[n - 1]!];
  const straddler = game.straddle && n >= 3 ? seats[0]! : null;
  const ante = game.ante ?? 0;
  const stk = (p: string) => (game.stacks[p] ?? 0) - ante;
  const mine = (p: string) => (hand.stacks[p] ?? 0) - (hand.ante ?? 0);
  const posted: Record<string, number> = Object.fromEntries(seats.map((p) => [p, Math.min(stk(p), p === sb ? 0.5 : p === bb ? 1 : p === straddler ? 2 : 0)]));
  const bets = { ...posted }; // (the tree's chips in)
  const real = { ...posted }; // (the hand's)
  const live = new Set(seats);
  const vol = new Set<string>();
  const tos: number[] = [];
  const out: LineSizes = { levels: {}, limpers: [], flop3: false, allins: [], slip: 0, tos, mine: null };
  let raises = 0;
  let last = "";
  const top = (b: Record<string, number>) => Math.max(...Object.values(b));
  const allin = (p: string) => bets[p]! >= stk(p) - EPS;

  for (const m of [...line, own]) {
    const p = m.pos;
    const who = m === own ? "your" : `${p}'s`;
    const cur = top(bets);
    // (a spot facing a limp: an over-limp is yours to weigh too, where a third player can still see the flop)
    if (m === own && raises === 0 && out.limpers.length && p !== bb && out.limpers.length < (n > 6 && !out.flop3 ? 1 : 2) && m.action !== "call") out.limpers.push(p);
    if (m.action === "fold") {
      live.delete(p);
      continue;
    }
    if (m.action === "check") continue;
    const cold = n > 6 && raises >= 2 && !vol.has(p);
    if (m.action === "call") {
      if (raises === 0) {
        if (bets[p]! >= cur - EPS) continue;
        if (straddler) return { why: "its tree has no limp over a straddle" };
        const inPot = [...live].filter((q) => bets[q]! >= cur - EPS).length;
        if (inPot >= 3) return { why: "its tree lets at most three players see a limped flop" };
        if (n > 6 && inPot >= 2) out.flop3 = true;
        if (n > 2) out.limpers.push(p);
      } else {
        const inLevel = [...live].filter((q) => bets[q]! >= cur - EPS || allin(q)).length;
        const others = [...live].filter((q) => q !== last);
        const shove = cur >= Math.min(stk(last), Math.max(...others.map(stk))) - EPS || stk(p) <= cur + EPS;
        if (cold) return { why: "at 7 to 9 players its tree has nobody calling a 3bet cold" };
        if (inLevel >= (raises === 1 || shove ? 3 : 2)) return { why: raises === 1 || shove ? "its tree lets at most three players see a flop" : "its tree lets at most two players see a 3bet pot's flop" };
        if (n > 6 && raises === 1 && inLevel >= 2 && !shove) out.flop3 = true;
      }
      vol.add(p);
      bets[p] = Math.min(cur, stk(p));
      real[p] = Math.min(top(real), mine(p));
      continue;
    }
    // a raise, or all-in
    if (cold) return { why: "at 7 to 9 players its tree has nobody 4betting cold" };
    const rest = [...live].filter((q) => q !== p);
    const eff = Math.min(stk(p), Math.max(...rest.map(stk)));
    const jam = m.action === "all-in";
    const want = jam ? Math.min(mine(p), Math.max(...rest.map(mine))) : (m.to ?? NaN);
    const extra = rest.filter((q) => q !== last).reduce((x, q) => x + Math.max(0, bets[q]! - posted[q]!), 0);
    const blind = p === sb || p === bb || p === straddler;
    const key: AtKey =
      raises === 0 ? (extra > 0 ? (blind ? "blind_iso" : "iso") : p === sb ? "sb_open" : "open") : raises === 1 ? (p === bb && last === sb && extra === 0 ? "bvb_3bet" : blind ? "blind_3bet" : "ip_3bet") : raises === 2 ? "four_x" : "five_x";
    const steps = [1, ...tos];
    const minRaise = Math.max(1, ...tos.map((t, i) => t - steps[i]!));
    // the charts' raise there (pf_engine.py chart_to, and the charts' all-in)
    const x = raises === 0 ? (extra > 0 ? (blind ? 4 : 3) : p === sb ? 3 : 2.5) : raises === 1 ? (key === "bvb_3bet" ? 10 / 3 : blind ? 4 : 3) : 2.3;
    let chart = Math.max(round((cur * x + extra) * 2) / 2, Math.ceil((cur + minRaise) * 2 - EPS) / 2);
    const pot = Object.values(bets).reduce((a, b) => a + b, 0) + ante * n + 2 * chart - bets[p]! - cur;
    if (chart >= 0.4 * stk(p) || stk(p) - chart < (stk(p) + ante >= 80 - EPS ? 1.25 : 1.5) * pot || (raises === 0 && stk(p) + ante <= 12 + EPS) || chart >= eff - EPS) chart = eff;
    const chartJams = chart >= eff - EPS;

    if (m === own) out.mine = raises < 4 ? key : null;
    if (raises >= 4) {
      if (!jam) return { why: raises > 4 ? "its tree stops at a 6bet" : `its tree's 6bet is all-in, and ${who} raise to ${r2(want)}bb isn't` };
      chart = eff;
    }
    let to = chart;
    if (jam) {
      if (raises < 4) out.levels[key] = chartJams ? "chart" : "jam";
      to = eff;
      if (Math.abs(want / eff - 1) > PF_SIZE_TOL + EPS) return { why: `${who} all-in is ${r2(want)}bb here and ${r2(eff)}bb in it, past the ${pct(PF_SIZE_TOL)} a raise is read within` };
      if (Math.abs(want - eff) > 0.005) out.allins.push({ who: m === own ? "you" : p, want: r2(want), to: r2(eff) });
    } else if (!chartJams && Math.abs(want / chart - 1) <= PF_SIZE_TOL + EPS) {
      out.levels[key] = "chart";
    } else {
      const at = (g: number) => Math.max(r2(cur * g + extra), cur + minRaise);
      const near = PF_SIZE_GRID[key].filter((g) => at(g) < eff - EPS).sort((a, b) => Math.abs(at(a) / want - 1) - Math.abs(at(b) / want - 1))[0];
      if (near === undefined || Math.abs(want / at(near) - 1) > PF_SIZE_TOL + EPS) {
        const [lo, hi] = PF_SIZE_LIMITS[key];
        const span = BY_BET.has(key) ? `${lo} to ${hi} times the raise${extra > 0 ? " plus the callers' chips" : ""}` : `${r2(lo * cur + extra)} to ${r2(hi * cur + extra)}bb`;
        return { why: near === undefined || (want > at(near) && want >= 0.8 * eff) ? `${who} raise to ${r2(want)}bb leaves too little of ${r2(eff)}bb behind for a size of its own` : `${who} raise to ${r2(want)}bb is past the sizes it takes for ${LEVEL_WORDS[key]} (${span})` };
      }
      out.levels[key] = near;
      to = at(near);
    }
    const apart = Math.abs(want - to);
    if (m !== own && !jam && apart <= SAME_SIZE) out.slip = Math.max(out.slip, apart);
    bets[p] = to;
    real[p] = want;
    tos.push(to);
    vol.add(p);
    last = p;
    raises++;
  }
  out.limpers.sort((a, b) => seats.indexOf(a) - seats.indexOf(b));
  return out;
}

/** Whether a decision needs a game besides the charts' sizes at all: a size of its own, a limp, a third player to the
 * flop at 7 to 9 players. */
export const needsOwn = (s: Pick<LineSizes, "levels" | "limpers" | "flop3">) => s.limpers.length > 0 || s.flop3 || Object.values(s.levels).some((v) => v !== "chart");

/** The sizes a decision's game has of its own line, in words: "an open to 3.5bb, a 4bet to 24bb, limps by the CO"; what
 * the size of a raise of yours costs is said to be left out, as its tree holds no other raise there. */
export function ownSizesWords(s: LineSizes): string {
  // (the levels are in the order of the raises: each is one raise up from the last)
  const at = AT_KEYS.filter((k) => s.levels[k] !== undefined);
  const raises = at.flatMap((k, i) => (s.levels[k] === "chart" ? [] : [s.levels[k] === "jam" ? `${LEVEL_WORDS[k]} all-in` : `${LEVEL_WORDS[k]} to ${r2(s.tos[i]!)}bb`]));
  const limps = s.limpers.length ? [`limps by the ${s.limpers.join(" and the ")}`] : [];
  const flop = s.flop3 ? ["three players to a flop"] : [];
  const yours = s.mine && s.levels[s.mine] !== undefined && s.levels[s.mine] !== "chart";
  return `solved in this browser at this hand's own sizes: ${[...raises, ...limps, ...flop].join(", ")}${yours ? " (your only raise there, so what its size costs isn't graded)" : ""}`;
}

/** A game's sizes as it's asked (pf_tree): the levels that aren't the charts', its limpers, its 3-way flops. */
export interface OwnTree {
  sizing: "chart";
  at?: Partial<Record<AtKey, number | "jam">>;
  limpers?: string[];
  flop3?: true;
}
export function treeOf(s: Pick<LineSizes, "levels" | "limpers" | "flop3">): OwnTree {
  const at = Object.fromEntries(AT_KEYS.flatMap((k) => (s.levels[k] !== undefined && s.levels[k] !== "chart" ? [[k, s.levels[k]!]] : []))) as Partial<Record<AtKey, number | "jam">>;
  return { sizing: "chart", ...(Object.keys(at).length ? { at } : {}), ...(s.limpers.length ? { limpers: [...s.limpers] } : {}), ...(s.flop3 ? { flop3: true as const } : {}) };
}

/** One game for two decisions' sizes, or null where they contradict each other: no level at two sizes, and the seats that
 * limp in one among the other's (neither's a game without limps). */
export function mergeSizes<T extends Pick<LineSizes, "levels" | "limpers" | "flop3">>(a: T, b: T): Pick<LineSizes, "levels" | "limpers" | "flop3"> | null {
  if (a.flop3 !== b.flop3 || (a.limpers.length > 0) !== (b.limpers.length > 0)) return null;
  const [few, many] = a.limpers.length <= b.limpers.length ? [a.limpers, b.limpers] : [b.limpers, a.limpers];
  if (few.some((p) => !many.includes(p))) return null;
  for (const k of AT_KEYS) if (a.levels[k] !== undefined && b.levels[k] !== undefined && a.levels[k] !== b.levels[k]) return null;
  return { levels: { ...a.levels, ...b.levels }, limpers: [...many], flop3: a.flop3 };
}

/** Whether a game at these sizes answers a decision that needs `need`: each level of its line at the size it needs (one
 * the game leaves out is the charts'), its limpers among the game's. */
export function sizesHold(tree: Pick<OwnTree, "at" | "limpers" | "flop3">, need: Pick<LineSizes, "levels" | "limpers" | "flop3">): boolean {
  if (!!tree.flop3 !== need.flop3 || (tree.limpers?.length ?? 0) > 0 !== need.limpers.length > 0) return false;
  if (need.limpers.some((p) => !tree.limpers!.includes(p))) return false;
  return AT_KEYS.every((k) => need.levels[k] === undefined || (tree.at?.[k] ?? "chart") === need.levels[k]);
}

/** Whether a game at these sizes has no size or limper past what `need` asks: past its line it's the charts'. */
export function sizesOnly(tree: Pick<OwnTree, "at" | "limpers">, need: Pick<LineSizes, "levels" | "limpers">): boolean {
  return AT_KEYS.every((k) => tree.at?.[k] === undefined || need.levels[k] !== undefined) && (tree.limpers ?? []).every((p) => need.limpers.includes(p));
}
