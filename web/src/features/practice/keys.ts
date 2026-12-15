// Practice's keys, one scheme for a full hand at one table or several and for the drills, so a session can be played
// from the keyboard alone. Options go by what they are (F, C/X, R/B, A) so a key stays put when the order changes, or by
// place (1–9). KEY_HELP is what the page's key list (?) shows.
import { kindOf } from "@/components/actions";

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

/** The key drawn on each of `actions` (in the order shown), read back from `optionFromKey` so the two can't differ: its
 * letter where one is its own (B on a bet, R on a raise, with ⇧ the largest), else its place, and none past the ninth. */
export function keyHints(actions: readonly string[]): string[] {
  return actions.map((a, i) => {
    const size = kindOf(a) === "bet" ? "B" : "R";
    const letters = [["f", "F"], ["c", "C"], ["a", "A"], [size.toLowerCase(), size], [size, `⇧${size}`]] as const;
    return letters.find(([key]) => optionFromKey(key, actions) === i)?.[1] ?? (i < 9 ? String(i + 1) : "");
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

export type KeyRow = { keys: string[]; what: string };
export type KeyGroup = { title: string; rows: KeyRow[] };

export const KEY_HELP: readonly KeyGroup[] = [
  {
    title: "Your move",
    rows: [
      { keys: ["1", "–", "9"], what: "Your options by place, left to right (Combos: your answer, 1–4)" },
      { keys: ["F"], what: "Fold (before your turn: check/fold ahead, on or off)" },
      { keys: ["C", "X"], what: "Check or call" },
      { keys: ["R", "B"], what: "The smallest bet or raise" },
      { keys: ["Shift+R"], what: "The largest bet or raise" },
      { keys: ["A"], what: "All-in" },
      { keys: ["H"], what: "Hint: what the spot is" },
      { keys: ["Shift+H"], what: "Reveal the answer (that decision isn't graded)" },
    ],
  },
  {
    title: "After you act",
    rows: [
      { keys: ["Enter", "Space", "N"], what: "Next hand (several tables: deal the finished ones; Combos: next question)" },
      { keys: ["O"], what: "Run it out or show hands" },
      { keys: ["K"], what: "Keep the finished hand in Analyze" },
      { keys: ["G"], what: "Your range: switch between hands and strategy (several tables: open or close the last decision's range)" },
    ],
  },
  {
    title: "The page",
    rows: [
      { keys: ["S"], what: "Several tables: go to the next one waiting for you" },
      { keys: ["E"], what: "Edit the game: open the setup and go to its first field" },
      { keys: ["D"], what: "Switch between Full hands and Drills (from Combos: Full hands)" },
      { keys: ["Esc"], what: "Leave a field, so these keys work again" },
      { keys: ["?"], what: "Show or hide this list" },
    ],
  },
];
