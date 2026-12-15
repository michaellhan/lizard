// How a session puts its decisions to you, beyond the game it deals: all of it off unless the setup says, and none of it
// in the grade, which stays the answer's (grading/grade.ts). Pure: the setup's options and what they're read back as, and
// what each works out from a decision.
//
// The random number (`rng`): 1 to 100, a fresh one at each of your decisions, to play a mixed strategy by. The answer's
// actions are laid along 1 to 100 in the order your options are shown, each as long as it's played often, and the number
// falls on one. Which end is the more aggressive action is yours to set, so the rule can be said before the answer is.
import { seeded } from "@/poker/table";
import { whoOf, type Grade } from "@/grading/grade";
import type { ResultSource } from "@/solver/types";
import { shownOrder } from "./keys";

/** The end of 1 to 100 the more aggressive actions are at. */
export type RollEnd = "high" | "low";

/** The part of a session's setup that says how its decisions are put to you. Each is left out where it's off, so a setup
 * kept before there was one is the same setup. */
export interface PlayWays {
  rng?: RollEnd;
}

const ENDS: readonly unknown[] = ["high", "low"];

/** A kept or linked setup's ways, each as the form offers it: null where one isn't, so the setup isn't played as
 * something else. (Null stands for left out, as in every other option.) */
export function readWays(o: Record<string, unknown>): PlayWays | null {
  const rng = o.rng ?? undefined;
  if (rng !== undefined && !ENDS.includes(rng)) return null;
  return { ...(rng ? { rng: rng as RollEnd } : {}) };
}

/** A link's params for them (setupLink.ts), and what's in one, to be read as a kept setup's is. */
export const WAY_PARAMS = ["rng"] as const;
export const linkedWays = (p: URLSearchParams): PlayWays => Object.fromEntries(WAY_PARAMS.flatMap((k) => (p.has(k) ? [[k, p.get(k)]] : [])));

/** The ways of a setup alone. */
export const waysOf = (o: PlayWays): PlayWays => ({ ...(o.rng ? { rng: o.rng } : {}) });

/** A setup's ways in words, each on its own. */
export const waysWords = (o: PlayWays): string[] => [o.rng ? `random number (${o.rng} is aggressive)` : ""].filter(Boolean);

// ---- the random number

/** A decision's number, 1 to 100, and the end that was the aggressive one. */
export interface Roll {
  n: number;
  to: RollEnd;
}

/** The number at the decision a hand has come to: drawn from the hand's seed and which of your decisions it is, so it's
 * the same one however often the page is drawn and after a reload. Its own stream: it says nothing of the cards. */
export function rollAt(h: { seed: number; decisions: readonly unknown[] }): number {
  const draw = seeded(Math.imul(h.seed | 0, 0x9e3779b1) ^ Math.imul(h.decisions.length + 1, 0x85ebca6b));
  return 1 + Math.floor(draw() * 100);
}

type Mix = readonly { action: string; freq: number; amount?: number }[];

/** The numbers each of the mix's actions takes, in the order the options are shown; one played too rarely for a whole
 * number takes none. Empty where the mix has no frequency. */
export function rollRanges(mix: Mix, to: RollEnd): { i: number; from: number; to: number }[] {
  const order = shownOrder(mix.map((a) => ({ action: a.action, amount_bb: a.amount ?? null })));
  const f = order.map((i) => Math.max(0, mix[i]!.freq || 0));
  const total = f.reduce((x, y) => x + y, 0);
  if (!(total > 0)) return [];
  const at = (n: number) => {
    // (the middle of the number's own hundredth, counted from the passive end)
    const q = (((to === "high" ? n : 101 - n) - 0.5) / 100) * total;
    let sum = 0;
    for (let k = 0; k < f.length; k++) {
      sum += f[k]!;
      if (q < sum) return order[k]!;
    }
    return order.at(-1)!;
  };
  const out: { i: number; from: number; to: number }[] = [];
  for (let n = 1; n <= 100; n++) {
    const i = at(n);
    const last = out.at(-1);
    if (last?.i === i) last.to = n;
    else out.push({ i, from: n, to: n });
  }
  return out;
}

/** The action the number falls on in this mix, as an index into it; -1 where the mix has no frequency. */
export const pointedAt = (mix: Mix, r: Roll): number => rollRanges(mix, r.to).find((x) => r.n >= x.from && r.n <= x.to)?.i ?? -1;

/** The rule, as it's said beside the number before you act. */
export const rollRule = (to: RollEnd) =>
  `${to === "high" ? "High" : "Low"} numbers are the more aggressive actions: ${
    to === "high" ? "count up from 1" : "count down from 100"
  } through your options in order, giving each as many numbers as the times in 100 you'd play it, and take the one yours falls on.`;

/** The rule in short, beside the number at the table. */
export const rollHint = (to: RollEnd) => `of 100. ${to === "high" ? "High" : "Low"} is the more aggressive: count ${to === "high" ? "up from 1" : "down from 100"} through your options, each as often as you'd play it.`;

/** Sources that are no solve of the spot: their frequencies are said as that. */
const NO_SOLVE: ReadonlySet<ResultSource> = new Set(["charts", "push-fold", "rules", "equity", "unknown"]);

/** Whose mix it is, "The chart (not a solve)" where it's no solve. */
export const whoseMix = (source: ResultSource | undefined) => `${whoOf(source)}${NO_SOLVE.has(source ?? "unknown") ? " (not a solve)" : ""}`;

export interface RollRead {
  /** the action it pointed to, in the mix; -1 for none */
  i: number;
  /** you took it */
  hit: boolean;
  says: string;
}

/** What a decision's number pointed to in the answer it was made on, and whether you took that, in words; null where the
 * decision had no number. */
export function rollRead(d: { roll?: Roll; mix: Mix; chose: string; provenance?: { source: ResultSource } | null }, labelOf: (a: Mix[number]) => string): RollRead | null {
  if (!d.roll) return null;
  const { n, to } = d.roll;
  const lead = `Your number was ${n} (${to} is the more aggressive).`;
  const ranges = rollRanges(d.mix, to);
  const i = pointedAt(d.mix, d.roll);
  if (i < 0) return { i, hit: false, says: `${lead} There's no mix here for it to point into.` };
  const name = (k: number) => labelOf(d.mix[k]!);
  const spans = ranges.map((r) => `${name(r.i)} ${r.from === r.to ? r.from : `${r.from}–${r.to}`}`).join(", ");
  const hit = d.mix[i]!.action === d.chose;
  return { i, hit, says: `${lead} ${whoseMix(d.provenance?.source)} gives ${spans}, so it pointed to ${name(i)}${hit ? ", which you took" : `; you took ${d.chose}`}.` };
}

/** What a verdict beside a random number went by. */
export const gradedByWords = (g: Pick<Grade, "byEv">) =>
  g.byEv ? "The verdict is by EV, not by the number." : "The verdict is by the mix (how often the answer plays your action), not by the number.";

/** The session's numbers: how many decisions had one, and at how many you took the action it pointed to. */
export interface RollTally {
  n: number;
  hit: number;
}

export function rollTally(t: RollTally | undefined, d: Parameters<typeof rollRead>[0]): RollTally | undefined {
  const r = d.roll && pointedAt(d.mix, d.roll);
  if (r === undefined || r < 0) return t;
  const had = t ?? { n: 0, hit: 0 };
  return { n: had.n + 1, hit: had.hit + (d.mix[r]!.action === d.chose ? 1 : 0) };
}
