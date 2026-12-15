// Practice's keys, one scheme for a full hand at one table or several and for the drills, so a session can be played
// from the keyboard alone. Options go by what they are (F, C/X, R/B, A) so a key stays put when the order changes, or by
// place (1–9). These are the default keys, which every handler goes by: features/shortcuts has the ones you've changed, turns
// what you press into these, and makes the page's key list (?).
import { kindOf } from "@/components/actions";
import { capLabel, keysOf, type Bindings } from "@/features/shortcuts/shortcuts";

/** The option a key takes among `actions` (each option's action name, in the order shown), or -1. 1–9 by place; F fold;
 * C or X check or call; R or B the smallest bet or raise, Shift with it the largest; A all-in. */
export function optionFromKey(key: string, actions: readonly string[]): number {
  if (/^[1-9]$/.test(key)) {
    const i = Number(key) - 1;
    return i < actions.length ? i : -1;
  }
  const kinds = actions.map(kindOf);
  const k = key.toLowerCase();
  if (k === "f") return kinds.indexOf("fold");
  if (k === "c" || k === "x") return kinds.findIndex((a) => a === "check" || a === "call");
  if (k === "a") return kinds.indexOf("all-in");
  if (k === "r" || k === "b") {
    // (in the order shown, the sizes go up; an all-in counts as the largest only where there's no other bet or raise)
    const agg = kinds.flatMap((a, i) => (a === "bet" || a === "raise" ? [i] : []));
    const pool = agg.length ? agg : kinds.flatMap((a, i) => (a === "all-in" ? [i] : []));
    if (!pool.length) return -1;
    return key === "R" || key === "B" ? pool[pool.length - 1]! : pool[0]!;
  }
  return -1;
}

const TAKES = [["fold", "f"], ["call", "c"], ["allin", "a"], ["raise", "r"], ["raiseMax", "R"]] as const;

/** The key drawn on each of `actions` (in the order shown), read back from `optionFromKey` so the two can't differ: its
 * own where it has one, as bound now (by default B on a bet, R on a raise, with ⇧ the largest), else its place, and none
 * past the ninth. */
export function keyHints(actions: readonly string[], mine: Bindings): string[] {
  return actions.map((a, i) => {
    const size = kindOf(a) === "bet" ? "B" : "R";
    const key = TAKES.flatMap(([id, k]) => (optionFromKey(k, actions) === i ? [...keysOf(id, mine)].sort((x, y) => Number(y.endsWith(size)) - Number(x.endsWith(size))).slice(0, 1) : []))[0];
    return key ? capLabel(key) : i < 9 ? String(i + 1) : "";
  });
}

const RANK: Record<string, number> = { fold: 0, check: 1, call: 1, bet: 2, raise: 2, "all-in": 3 };

/** The order options are shown in, as indices into the answer's own list: fold, check or call, the bets and raises from
 * the smallest, all-in last, whatever order the answer lists them in (the preflop charts list a raise first, the flop's
 * solve a fold first), so 1 is always the most passive option and the last the most aggressive, on every street. */
export function shownOrder(options: readonly { action: string; amount_bb?: number | null }[]): number[] {
  const rank = (i: number) => RANK[kindOf(options[i]!.action)] ?? 2;
  const size = (i: number) => (typeof options[i]!.amount_bb === "number" ? options[i]!.amount_bb! : 0);
  return options.map((_, i) => i).sort((a, b) => rank(a) - rank(b) || size(a) - size(b) || a - b);
}

/** Check/fold set ahead, at your turn: the check where it's free, else the fold; -1 with neither. */
export function aheadOption(actions: readonly string[]): number {
  const kinds = actions.map(kindOf);
  const check = kinds.indexOf("check");
  return check >= 0 ? check : kinds.indexOf("fold");
}

/** A key that belongs to what's focused, not to the page: typed in a field or on a select (type-ahead there), or Space or
 * Enter on a tick box or a radio, or on a slider anything but a character (its arrows, and the Enter that sends its form).
 * One you've just used takes no other key, or a click there would leave the rest dead. */
export function takenByField(e: KeyboardEvent): boolean {
  const at = e.target as HTMLElement | null;
  const tag = at?.tagName ?? "";
  if (tag === "INPUT" && /^(checkbox|radio)$/.test((at as HTMLInputElement).type)) return e.key === " " || e.key === "Enter";
  if (tag === "INPUT" && (at as HTMLInputElement).type === "range") return e.key === " " || [...e.key].length !== 1;
  return /^(INPUT|SELECT|TEXTAREA)$/.test(tag);
}

/** "Next hand": Enter, Space or N. */
export const isNextKey = (key: string) => key === "Enter" || key === " " || key.toLowerCase() === "n";
