// How a session puts its decisions to you, beyond the game it deals: all of it off unless the setup says, and none of it
// in the grade, which stays the answer's (grading/grade.ts). Pure: the setup's options and what they're read back as, and
// what each works out from a decision.
//
// The random number (`rng`): 1 to 100, a fresh one at each of your decisions, to play a mixed strategy by. The answer's
// actions are laid along 1 to 100 in the order your options are shown, each as long as it's played often, and the number
// falls on one. Which end is the more aggressive action is yours to set, so the rule can be said before the answer is.
//
// Frequency answers (`answer`), at one table: you say how often you'd take each action in place of taking one, and the mix
// is scored against the answer's: how much the two have in common, and the EV yours gives up where every action has one.
// The hand goes on with an action drawn from your mix by the decision's number. The move wasn't picked, so it has no grade
// and is in no total of grades: the scores have a tally of their own, kept by what answered.
//
// The time limit (`clock`): seconds for each decision, at the table in front. What runs out is checked or folded for you:
// a move you didn't choose, so it's in no total but the count of them, and Analyze's stats leave it out.
//
// Only close decisions (`close`): the session stops for you where the two best actions are nearly worth the same, and
// plays the answer's best at any other, again a move you didn't choose. A hand that had nothing close goes by uncounted.
import { seeded } from "@/poker/table";
import { TOL, whoOf, type Grade } from "@/grading/grade";
import type { ResultSource } from "@/solver/types";
import { shownOrder } from "./keys";

/** The end of 1 to 100 the more aggressive actions are at. */
export type RollEnd = "high" | "low";

/** The seconds a decision can be given. */
export const CLOCKS = [7, 15, 25, 40] as const;
export type ClockSeconds = (typeof CLOCKS)[number];

/** How close the two best actions' EVs are for a decision to be a close one, % of the pot. */
export const CLOSES = [1, 2, 5] as const;
export type ClosePct = (typeof CLOSES)[number];

/** The part of a session's setup that says how its decisions are put to you. Each is left out where it's off, so a setup
 * kept before there was one is the same setup. */
export interface PlayWays {
  rng?: RollEnd;
  /** you answer with how often you'd take each action, in place of taking one */
  answer?: "freq";
  /** seconds for each decision */
  clock?: ClockSeconds;
  /** only decisions whose two best actions are this close, % of the pot, are put to you */
  close?: ClosePct;
}

const ENDS: readonly unknown[] = ["high", "low"];

/** A kept or linked setup's ways, each as the form offers it: null where one isn't, so the setup isn't played as
 * something else. (Null stands for left out, as in every other option.) */
export function readWays(o: Record<string, unknown>): PlayWays | null {
  const rng = o.rng ?? undefined;
  if (rng !== undefined && !ENDS.includes(rng)) return null;
  const answer = o.answer ?? undefined;
  if (answer !== undefined && answer !== "freq") return null;
  const clock = o.clock ?? undefined;
  if (clock !== undefined && !(CLOCKS as readonly unknown[]).includes(clock)) return null;
  const close = o.close ?? undefined;
  if (close !== undefined && !(CLOSES as readonly unknown[]).includes(close)) return null;
  return { ...(rng ? { rng: rng as RollEnd } : {}), ...(answer ? { answer } : {}), ...(clock ? { clock: clock as ClockSeconds } : {}), ...(close ? { close: close as ClosePct } : {}) };
}

/** A link's params for them (setupLink.ts), and what's in one, to be read as a kept setup's is. */
export const WAY_PARAMS = ["rng", "answer", "clock", "close"] as const;
const NUMBERS: ReadonlySet<string> = new Set(["clock", "close"] satisfies (keyof PlayWays)[]);
export const linkedWays = (p: URLSearchParams): PlayWays => Object.fromEntries(WAY_PARAMS.flatMap((k) => (p.has(k) ? [[k, NUMBERS.has(k) ? Number(p.get(k)) : p.get(k)]] : [])));

/** The ways of a setup alone. */
export const waysOf = (o: PlayWays): PlayWays => ({ ...(o.rng ? { rng: o.rng } : {}), ...(o.answer ? { answer: o.answer } : {}), ...(o.clock ? { clock: o.clock } : {}), ...(o.close ? { close: o.close } : {}) });

/** A setup's ways in words, each on its own. */
export const waysWords = (o: PlayWays): string[] =>
  [o.rng ? `random number (${o.rng} is aggressive)` : "", o.answer ? "answering by frequency" : "", o.clock ? `${o.clock} s a decision` : "", o.close ? `close decisions only (within ${o.close}% of the pot)` : ""].filter(Boolean);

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

export const isSolve = (source: ResultSource | undefined) => !NO_SOLVE.has(source ?? "unknown");

/** Whose mix it is, "The chart (not a solve)" where it's no solve. */
export const whoseMix = (source: ResultSource | undefined) => `${whoOf(source)}${isSolve(source) ? "" : " (not a solve)"}`;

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

// ---- frequency answers

/** Whether your decisions are answered by frequency: at one table, as above one a mix would hold the others up. */
export const asksMix = (o: PlayWays, tables: number) => o.answer === "freq" && tables === 1;

/** A decision answered by frequency. */
export interface MixAnswer {
  /** how often you'd take each of the answer's actions, shares of 1 in the order of its mix */
  f: number[];
  /** the number your move was drawn from them by */
  n: number;
  /** what your mix has in common with the answer's, 0 to 100. None where it isn't scored: you'd seen the answer first */
  score?: number;
  /** the EV your mix gives up on average against the best action, bb, where every action has an EV */
  loss?: number;
  /** the gap the answer's EVs can't tell from none here, bb */
  noise?: number;
  /** you gave part of it to an action whose EV is rough */
  rough?: true;
}

/** Your frequencies as they're kept: a share for each action, none negative, adding to 1 (as near as percentages come);
 * null where they aren't that. */
export function readShares(f: readonly number[], n: number): number[] | null {
  if (f.length !== n || !n || !f.every((x) => Number.isFinite(x) && x >= 0)) return null;
  const sum = f.reduce((x, y) => x + y, 0);
  return Math.abs(sum - 1) < 0.005 ? f.map((x) => x / sum) : null;
}

type EvMix = readonly { action: string; freq: number; ev: number | null; amount?: number; rough?: true }[];

/** Your mix `f` against the answer's: the overlap (each action's lower share of the two, added up), and the EV it gives up
 * (each action's gap to the best, by how often you'd take it; a gap under TOL is none, as in a grade). `noise`: the
 * answer's own (grade.ts answerNoise). Empty where the answer has no frequencies. */
export function scoreMix(f: readonly number[], mix: EvMix, noise: number): Pick<MixAnswer, "score" | "loss" | "noise" | "rough"> {
  const total = mix.reduce((x, a) => x + Math.max(0, a.freq || 0), 0);
  if (!(total > 0)) return {};
  const score = Math.round(mix.reduce((x, a, i) => x + Math.min(f[i] ?? 0, Math.max(0, a.freq || 0) / total), 0) * 1000) / 10;
  if (!mix.every((a) => a.ev !== null)) return { score };
  const top = Math.max(...mix.map((a) => a.ev!));
  const gap = (ev: number) => (top - ev <= TOL ? 0 : top - ev);
  const loss = mix.reduce((x, a, i) => x + (f[i] ?? 0) * gap(a.ev!), 0);
  return { score, loss, noise, ...(mix.some((a, i) => a.rough && (f[i] ?? 0) > 0) ? { rough: true as const } : {}) };
}

/** The action a number draws from your own mix, as an index into it. */
export const drawnAt = (f: readonly number[], mix: Mix, r: Roll): number => pointedAt(mix.map((a, i) => ({ ...a, freq: f[i] ?? 0 })), r);

/** The score, as it's defined on the form and beside each one. */
export const MIX_RULE = "The score is what your mix has in common with the answer's, out of 100: each action counts the lower of your share and its share, so 100 is the same mix and 0 shares nothing with it.";
export const MIX_EV_RULE = "Where every action has an EV, it also says what your mix gives up on average against the best action.";

const share = (x: number) => `${Math.round(x * 1000) / 10}%`;
const cents = (x: number) => (Math.round(x * 100) / 100).toFixed(2);

export interface MixRead {
  /** "Your mix: fold 20%, call 80%." */
  yours: string;
  /** what it scored, and against what */
  score: string;
  /** what it gives up, where the answer has EVs */
  ev?: string;
  /** what the hand went on with */
  drawn: string;
}

/** A decision answered by frequency, in words; null where it wasn't. `unit`: what its EVs are in. */
export function mixRead(d: { answered?: MixAnswer; mix: EvMix; chose: string; pot: number; provenance?: { source: ResultSource } | null }, labelOf: (a: EvMix[number]) => string, unit = "bb"): MixRead | null {
  const a = d.answered;
  if (!a) return null;
  const gave = d.mix.flatMap((x, i) => ((a.f[i] ?? 0) > 0 ? [`${labelOf(x)} ${share(a.f[i]!)}`] : []));
  const who = whoseMix(d.provenance?.source);
  const of = who.replace(/^The /, "the ");
  const loss = a.loss;
  const ev =
    loss === undefined
      ? a.score === undefined
        ? undefined
        : "No EV for this mix: the answer has none here."
      : loss === 0
        ? "Your mix gives up no EV."
        : `Your mix gives up ${a.rough ? "≈" : ""}${cents(loss)}${unit} on average (${((100 * loss) / Math.max(d.pot, 1e-9)).toFixed(1)}% of the pot) against the best action${a.noise !== undefined && loss <= a.noise ? `, within what this answer can tell apart (${cents(a.noise)}${unit})` : ""}.`;
  return {
    yours: `Your mix: ${gave.join(", ")}.`,
    score: a.score === undefined ? "Not scored." : `It scores ${a.score} of 100 against the mix of ${of}.`,
    ...(ev ? { ev } : {}),
    drawn: `The hand went on with ${d.chose}, drawn from your mix by the number ${a.n}.`,
  };
}

/** Mixes scored: how many, their scores added up, and of those with EVs how many and what they gave up, in bb and in % of
 * the pot. */
export interface MixCount {
  n: number;
  score: number;
  ne: number;
  loss: number;
  lossPct: number;
}
/** The session's, by what answered, so a chart's is never added to a solve's. */
export type MixTally = Partial<Record<ResultSource, MixCount>>;

const NO_MIXES: MixCount = { n: 0, score: 0, ne: 0, loss: 0, lossPct: 0 };

export function mixTally(t: MixTally | undefined, d: { answered?: MixAnswer; pot: number; provenance?: { source: ResultSource } | null }): MixTally | undefined {
  const a = d.answered;
  if (a?.score === undefined) return t;
  const source = d.provenance?.source ?? "unknown";
  const had = t?.[source] ?? NO_MIXES;
  const ev = a.loss !== undefined ? { ne: had.ne + 1, loss: had.loss + a.loss, lossPct: had.lossPct + (d.pot > 0 ? (100 * a.loss) / d.pot : 0) } : {};
  return { ...t, [source]: { ...had, n: had.n + 1, score: had.score + a.score, ...ev } };
}

/** The tally in two: against solves, and against charts and other answers that are none. Null where there's nothing. */
export function mixSums(t: MixTally | undefined): { solved: MixCount | null; unsolved: MixCount | null } {
  const sum = (solve: boolean) =>
    Object.entries(t ?? {}).reduce<MixCount | null>((x, [k, c]) => {
      if (isSolve(k as ResultSource) !== solve || !c.n) return x;
      const y = x ?? NO_MIXES;
      return { n: y.n + c.n, score: y.score + c.score, ne: y.ne + c.ne, loss: y.loss + c.loss, lossPct: y.lossPct + c.lossPct };
    }, null);
  return { solved: sum(true), unsolved: sum(false) };
}

/** A tally's average score, "84 of 100 over 3". */
export const mixScoreText = (c: MixCount) => `${Math.round(c.score / c.n)} of 100 over ${c.n}`;
export const mixLossText = (c: MixCount, unit: string) => `${cents(c.loss / c.ne)}${unit} · ${(c.lossPct / c.ne).toFixed(1)}% pot`;

// ---- the time limit

/** The decisions in a row that run out before the clock stops: past it nobody's there, and it would play on without them. */
export const CLOCK_HALT = 2;

/** What the clock does, as the form says it. */
export const CLOCK_RULE = `The clock starts as your options show, at the table in front. Out of time, the hand checks where it's free and folds to a bet. That move has no grade and counts only as out of time: no score, leak or stat has it. The clock waits while the page is hidden, stops once you Reveal, and after ${CLOCK_HALT} in a row it waits for you to act.`;
export const CLOCK_HALTED = `${CLOCK_HALT} decisions in a row ran out of time, so the clock has stopped. It starts again when you act.`;

/** The seconds left at which the count is said aloud, once. */
export const clockWarns = (limit: number) => (limit >= 15 ? 5 : 3);

/** "3 decisions ran out of time", for a session's totals. */
export const timeoutWords = (n: number) => `${n} decision${n === 1 ? "" : "s"} ran out of time`;

// ---- only close decisions

/** Where the answer has no EV for every action, as the charts haven't: how often the second most played action is played
 * at least, for the decision to be a close one. */
export const CLOSE_FREQ = 0.2;

/** Whether a decision is a close one: the two best actions' EVs within `pct`% of the pot of each other, or, with no EV for
 * every action, the second most played at CLOSE_FREQ or more. One with a single action isn't. */
export function isClose(mix: EvMix, pot: number, pct: ClosePct): boolean {
  if (mix.length < 2) return false;
  const second = (xs: number[]) => xs.sort((a, b) => b - a)[1]!;
  if (mix.every((a) => a.ev !== null)) {
    const evs = mix.map((a) => a.ev!);
    return Math.max(...evs) - second(evs) <= (pct / 100) * pot + 1e-9;
  }
  const total = mix.reduce((x, a) => x + Math.max(0, a.freq || 0), 0);
  return total > 0 && second(mix.map((a) => Math.max(0, a.freq || 0))) / total >= CLOSE_FREQ - 1e-9;
}

/** The hands in a row with nothing close that go by before the session waits for you, and ms each stays. */
export const HUNT_MAX = 40;
export const HUNT_PAUSE = 250;

/** The rule, as the form says it. */
export const closeRule = (pct: ClosePct) =>
  `A decision is close when the EVs of its two best actions are within ${pct}% of the pot of each other, or, where the answer has no EVs (the charts), when its second most played action is played ${CLOSE_FREQ * 100}% of the time or more. Any other decision is played for you, by the answer's best action: no grade or stat has it. A hand with nothing close goes by uncounted, and after ${HUNT_MAX} such hands in a row the session waits for you.`;
export const HUNT_STOPPED = `${HUNT_MAX} hands in a row had no close decision. Next hand looks on.`;

/** "12 decisions played for you as not close, 3 whole hands among them": for a session's totals. */
export const autoWords = (n: number, hands: number) => `${n} decision${n === 1 ? "" : "s"} played for you as not close${hands ? `, ${hands} whole hand${hands === 1 ? "" : "s"} among them` : ""}`;

/** Whether you've had a decision in the hand: one played for you as not close isn't one (one that ran out of time was). */
export const acted = (h: { decisions: readonly { auto?: true }[] }) => h.decisions.some((d) => !d.auto);
