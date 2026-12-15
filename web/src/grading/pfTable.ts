// The table a site's preflop decision is solved at (docs/ACCURACY.md section 50). At 6 players or fewer the seats that
// folded before anyone put chips in are out of the hand: what's left is the game of the seats behind them, with the same
// blinds, positions and sizes, so a 6-max hand folded to the cutoff is solved as a 4-max one. That tree is a tenth of the
// 6-max one and solves in seconds, where the whole table's takes a minute or two. What it leaves out is the little the folds
// say about the cards that are left (measured there). At 7 to 9 players it misses that section's bar, so those hands keep
// every seat. Nor, at the hand's own stacks, where five seats are left: at short and deep stacks together that game's solve
// can settle where the cutoff never 3bets an open, which costs every 3bet of his its grade.
//
// Not where every seat posts an ante, whose chips stay in the pot, nor where the first seat straddled. Three seats at
// least: heads-up the small blind has the button, so a hand folded to the small blind keeps the button's seat, folded.
//
// Lazy: loaded with Analyze's grading.
import { seatsOf } from "@/poker/seats";
import type { Move } from "@/poker/table";
import type { AdvisorState } from "@/solver/protocol";
import type { SizesTable } from "./pfLineSizes";

/** The most players a table may have for its first folds to be left out. Up to it a seat has one name at every table. */
export const PF_LEFT_PLAYERS = 6;
/** The most seats left in a game solved at a hand's own stacks with the first folds left out. */
export const PF_LEFT_OWN = 4;

export interface PfTable {
  table: SizesTable;
  line: readonly Move[];
  /** the seats left out */
  out: readonly string[];
}

/** The table left once the seats that folded before anyone put chips in are out, and the line on it; the whole table where
 * more than `most` are left. */
export function tableLeft(t: SizesTable, line: readonly Move[], most: number = PF_LEFT_PLAYERS): PfTable {
  const first = line.findIndex((m) => m.action !== "fold");
  const folds = first < 0 ? line.length : first;
  const k = t.ante || t.straddle || t.players > PF_LEFT_PLAYERS ? 0 : Math.max(0, Math.min(folds, t.players - 3));
  if (!k || t.players - k > most) return { table: t, line, out: [] };
  const seats = seatsOf(t.players);
  return { table: { ...t, players: t.players - k, stacks: Object.fromEntries(seats.slice(k).map((p) => [p, t.stacks[p] ?? 0])) }, line: line.slice(k), out: seats.slice(0, k) };
}

/** A decision's request, asked at that table. */
export function requestAt(state: AdvisorState, t: PfTable): AdvisorState {
  if (!t.out.length) return state;
  const stacks = state.stacks && Object.fromEntries(Object.entries(state.stacks).filter(([p]) => !t.out.includes(p)));
  return { ...state, players: t.table.players, preflop: (state.preflop ?? []).slice(t.out.length), ...(stacks ? { stacks } : {}) };
}

/** What a grade read at that table says with it; "" where no seat is left out. */
export function leftNote(t: PfTable): string {
  const n = t.out.length;
  if (!n) return "";
  const each = t.out.map((p) => `the ${p}`);
  const who = n > 1 ? `${each.slice(0, -1).join(", ")} and ${each[n - 1]}` : each[0];
  return `read at the ${t.table.players}-handed game left after ${who} folded first, without the little their folds say of the cards left`;
}
