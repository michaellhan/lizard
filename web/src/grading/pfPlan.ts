// Which preflop games a run solves, and in what order (docs/ACCURACY.md section 46): the decisions waiting for a game of
// their own (features/analyze/grading.ts gradeHands) put together into as few games as their sizes allow, the ones this
// browser already solved first, then those that answer the most decisions for their solve's time. A decision says what its
// own line needs (pfLineSizes.ts LineSizes); those of one table whose needs don't contradict each other share a game, at
// the tables whose solves take long (SHARE_FROM): at a small one each line has its own, the charts' sizes past it.
//
// Lazy: loaded with Analyze's grading.
import type { AdvisorState } from "@/solver/protocol";
import { AT_KEYS, mergeSizes, sizesHold, sizesOnly, treeOf, type LineSizes, type OwnTree } from "./pfLineSizes";

/** What a decision needs of its game's tree. */
export type PfNeed = Pick<LineSizes, "levels" | "limpers" | "flop3">;

/** What of a request is the decision's, not its game's. */
const OF_DECISION: ReadonlySet<string> = new Set([
  "hero", "hole", "board", "preflop", "flop", "turn", "river", "study", "preflop_solve", "pf_tree", "triage", "library_only", "speed", "quick", "budget", "prior_budget", "max_cells", "bunching", "single_size", "cache_mb", "breakdown",
]);

/** The table a request's game is played at (its seats' stacks, forced bets, rake, prizes), as a key: two requests alike in
 * it differ only in their tree. */
export function tableKey(state: AdvisorState): string {
  const seats = Object.keys(state.stacks ?? {}).length > 0;
  const part = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, part(x)])) : v);
  // (with a stack a seat, the request's `stack` is the player's own, the same game whoever asks)
  return JSON.stringify(part(Object.fromEntries(Object.entries(state).filter(([k, v]) => !OF_DECISION.has(k) && v !== undefined && !(seats && k === "stack")))));
}

/** A game this browser solved and kept (features/study/pfStore.ts): its table and its tree. */
export interface KeptGame {
  table: string;
  tree: OwnTree;
}

/** A decision waiting for a game: the request for its node, and what its line needs (none: the request's own tree). */
export interface Waiting {
  state: AdvisorState;
  need?: PfNeed;
}

export interface PlannedGame<T> {
  /** the request's tree for every decision of the game */
  tree: unknown;
  /** solved before in this browser */
  kept: boolean;
  items: T[];
  /** about how long its solve takes, seconds in a browser (a guess to order by: the engine's own estimate decides) */
  guess: number;
}

/** A solve's time in a browser, roughly, s: measured at 100bb by table size (docs/ACCURACY.md sections 41.6 and 46.2),
 * growing with the depth, and with limpers in the tree. Only the order of the games goes by it. */
const AT_100: Readonly<Record<number, number>> = { 2: 2, 3: 4, 4: 10, 5: 32, 6: 85, 7: 30, 8: 50, 9: 85 };
/** ...and by the open's size, against the charts' 2.5bb: a small one leaves more raises under it, and takes about twice the
 * iterations to settle. */
const BY_OPEN: Readonly<Record<string, number>> = { 2.1: 2.75, 3: 0.9, 3.5: 0.75, 4.1: 0.6, 5: 0.5 };
export function guessSeconds(state: AdvisorState, need?: Pick<PfNeed, "levels" | "limpers">): number {
  const stacks = Object.values(state.stacks ?? {});
  const depth = stacks.length ? stacks.reduce((a, b) => a + b, 0) / stacks.length : (state.stack ?? 100);
  return (AT_100[state.players ?? 6] ?? 85) * Math.pow(depth / 100, 1.2) * (1 + 0.5 * (need?.limpers.length ?? 0)) * (BY_OPEN[String(need?.levels.open)] ?? 1);
}

/** Players from which lines at different sizes share a game. A level a line leaves open is then at another hand's size
 * and not the charts', which moves a verdict about as often as a size read within the 10% (docs/ACCURACY.md 46.3); a game
 * of fewer players solves in seconds, so there a line's own sizes are all its game has. */
export const SHARE_FROM = 5;

/** The games the waiting decisions need, in the order to solve them. */
export function planGames<T extends Waiting>(waiting: readonly T[], kept: readonly KeptGame[] = []): PlannedGame<T>[] {
  const tables = new Map<string, T[]>();
  for (const w of waiting) {
    const k = tableKey(w.state);
    const at = tables.get(k);
    if (at) at.push(w);
    else tables.set(k, [w]);
  }
  const out: PlannedGame<T>[] = [];
  for (const [table, all] of tables) {
    const share = (all[0]!.state.players ?? 6) >= SHARE_FROM;
    const old = kept.filter((g) => g.table === table).map((g) => ({ tree: g.tree, items: [] as T[] }));
    const own: { need: PfNeed; items: T[] }[] = [];
    const asIs = new Map<string, T[]>(); // (requests with a tree of their own: a Practice hand's)
    const alike = new Map<string, { need: PfNeed; items: T[] }>();
    for (const w of all) {
      if (!w.need) {
        const k = JSON.stringify(w.state.pf_tree ?? null);
        asIs.set(k, [...(asIs.get(k) ?? []), w]);
        continue;
      }
      const need = w.need;
      const held = old.find((g) => sizesHold(g.tree, need) && (share || sizesOnly(g.tree, need)));
      if (held) {
        held.items.push(w);
        continue;
      }
      const k = JSON.stringify([AT_KEYS.map((x) => need.levels[x] ?? null), need.limpers, need.flop3]);
      const b = alike.get(k);
      if (b) b.items.push(w);
      else alike.set(k, { need, items: [w] });
    }
    // (the longest lines first, each into the fullest game that can hold it, so a line's game takes the shorter ones too)
    const levels = (x: PfNeed) => Object.keys(x.levels).length;
    for (const b of [...alike.values()].sort((x, y) => levels(y.need) - levels(x.need) || y.items.length - x.items.length)) {
      const fits = own.flatMap((g) => {
        const m = share ? mergeSizes(g.need, b.need) : null;
        return m ? [{ g, m }] : [];
      });
      const best = fits.sort((x, y) => y.g.items.length - x.g.items.length)[0];
      if (best) {
        best.g.need = best.m;
        best.g.items.push(...b.items);
      } else own.push({ need: b.need, items: [...b.items] });
    }
    for (const g of old) if (g.items.length) out.push({ tree: g.tree, kept: true, items: g.items, guess: 0 });
    for (const [k, items] of asIs) out.push({ tree: JSON.parse(k) ?? undefined, kept: false, items, guess: guessSeconds(items[0]!.state) });
    for (const g of own) out.push({ tree: treeOf(g.need), kept: false, items: g.items, guess: guessSeconds(g.items[0]!.state, g.need) });
  }
  // (a stable sort: among equals, the order the hands came in)
  const worth = (g: PlannedGame<T>) => (g.kept ? Infinity : g.items.length / Math.max(1, g.guess));
  return out.map((g, i) => ({ g, i, w: worth(g) })).sort((a, b) => (a.w === b.w ? a.i - b.i : b.w - a.w)).map(({ g }) => g);
}
