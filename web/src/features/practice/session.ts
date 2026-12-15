// A Practice session: what was set up, the hands dealt, and the score across them, as History keeps it. Pure: each
// deal, graded decision and finished hand gives the next session, whichever table it came from, so one session scores
// them all. Decisions count as they're graded and a hand as it ends, so `score.n` runs ahead of the tallies mid-hand.
import type { SessionRecord } from "@/data/db";
import { versionOf } from "@/grading/version";
import { addCell, addHandToPot, addSource, dropCell, dropSource, handPot, regradePot, type GradeCell, type PotTally } from "@/features/history/history";
import { addScore, emptyScore, regradeScore, type Score } from "@/grading/grade";
import type { ResultSource } from "@/solver/types";
import { PRIZE_UNIT } from "@/solver/provenance";
import { playedByRead } from "./exploit";
import { carries, othersPlay, playsOn, simOf, type Decision, type GameOptions, type HandOptions, type HandResult, type PracticeHand, type SessionOptions } from "./practice";
import { reviewed, withReviewed, type Reviewed } from "./review";
import { mixTally, rollTally, waysOf, type MixTally, type RollTally } from "./ways";

export interface PracticeSession {
  id: string;
  startedAt: number;
  players: number;
  stack: number;
  /** your seat each hand ("moves", "random" or a seat) and whether hands stop as the preflop closes */
  opts: SessionOptions;
  /** hands dealt so far, the next hand's `n`: one count across tables, so a number is one hand */
  dealt: number;
  /** the most tables it has been played at (above one, its record leaves out the seat, pot and carry) */
  tables: number;
  hands: number;
  /** chips won less chips put in, over the session's hands, bb (not counted preflop only: no hand is played out) */
  net: number;
  score: Score;
  /** finished hands by pot type, and the decisions graded by what answered them (the History page) */
  byPot: Record<string, PotTally>;
  sources: Partial<Record<ResultSource, number>>;
  /** the decisions graded by street, source and basis (a doc written before they were kept has none) */
  cells?: Record<string, GradeCell>;
  /** your last graded decisions, with their spots (Review mistakes, review.ts) */
  review: Reviewed[];
  /** the decisions made after Reveal: none of them is in any total here */
  revealed?: number;
  /** an exploit session's chips over the hands where every move of the opponent's after the flop was the read's (`hands`,
   * `net` in bb), and the hands left out, where one wasn't (`off`): exploit.ts `playedByRead` */
  read?: ReadNet;
  /** this session's Quick grades re-checked at Fast (recheck.ts): how many, how many of them changed the verdict, and how
   * many Fast couldn't grade. Kept with the session, so a reload doesn't count only what's still in Review (none: nothing
   * re-checked yet) */
  rechecked?: Rechecked;
  /** with a random number (ways.ts): the decisions that had one, and how many went the way it pointed. No grade is in it */
  rolls?: RollTally;
  /** answered by frequency (ways.ts): the mixes scored, by what answered. None of them is in the score above */
  mixes?: MixTally;
  /** decisions you ran out of time at (ways.ts): checked or folded for you, and in nothing above */
  timeouts?: number;
  /** decisions played for you as not close (ways.ts), and the hands that had no other: neither is in anything above */
  auto?: number;
  passed?: number;
}

export interface Rechecked {
  done: number;
  changed: number;
  failed: number;
}

export const NONE_RECHECKED: Rechecked = { done: 0, changed: 0, failed: 0 };

export interface ReadNet {
  hands: number;
  net: number;
  off: number;
}

const DEFAULT_OPTS: Required<HandOptions> = { seat: "moves", preflopOnly: false, pot: null, ante: 0, straddle: false, carry: false, sizes: null, rake: 0, rakeCap: 0 };

/** The first session a room deals before one is chosen: 6-max 100bb, preflop graded by the preflop solve (stored there). */
export const FIRST_OPTS: SessionOptions = { ...DEFAULT_OPTS, pfSolve: true };

export const freshSession = (players: number, stack: number, opts: SessionOptions = DEFAULT_OPTS): PracticeSession => ({
  id: `practice-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
  startedAt: Date.now(),
  players,
  stack,
  opts,
  dealt: 0,
  tables: 1,
  hands: 0,
  net: 0,
  score: emptyScore(),
  byPot: {},
  sources: {},
  cells: {},
  review: [],
});

/** The session once a hand is dealt (a drill's hand dealt again keeps its number, and isn't counted). */
export const afterDeal = (s: PracticeSession): PracticeSession => ({ ...s, dealt: s.dealt + 1 });

/** The session once it has been played at `n` tables: the most it has seen, so one that went 1, 4, 1 is still said to
 * have been played at four, its seat, pot and carry not what those hands were dealt by. */
export const atTables = (s: PracticeSession, n: number): PracticeSession => (n > s.tables ? { ...s, tables: n } : s);

/** The session after your decision `d` at the hand `h` as it stood when you decided; `table`, above one table (from 1).
 * One not graded isn't counted: one made after Reveal, out of time or for you is only noted as that, and one answered by
 * frequency has its own tally. */
export function afterDecision(s: PracticeSession, h: PracticeHand, d: Decision, table?: number): PracticeSession {
  if (!d.grade) {
    const mixes = mixTally(s.mixes, d);
    // (nothing to note: the same session, so nothing is written for it)
    if (!d.revealed && !d.timedOut && !d.auto && mixes === s.mixes) return s;
    return { ...s, ...(mixes ? { mixes } : {}), ...(d.revealed ? { revealed: (s.revealed ?? 0) + 1 } : {}), ...(d.timedOut ? { timeouts: (s.timeouts ?? 0) + 1 } : {}), ...(d.auto ? { auto: (s.auto ?? 0) + 1 } : {}) };
  }
  const rolls = rollTally(s.rolls, d);
  return {
    ...s,
    ...(rolls ? { rolls } : {}),
    score: addScore(s.score, d.grade),
    sources: addSource(s.sources, d.provenance?.source),
    cells: addCell(s.cells, d.street, d.provenance?.source, d.grade, versionOf(d.provenance), { seat: h.hero, pot: handPot(h.lines.preflop, simOf(h)) }),
    review: withReviewed(s.review, reviewed(h, d, h.n + 1, table)),
  };
}

/** One decision the same as another: the same object, or as it was written down (a session read back holds its hands and
 * its Review list apart, so a decision in both is two objects alike). */
export const sameDecision = (a: Decision | null | undefined, b: Decision | null | undefined): boolean => !!a && !!b && (a === b || JSON.stringify(a) === JSON.stringify(b));

/** The session after your decision `was`, graded at Quick at the hand `h` as it stood when you decided, was re-checked at
 * Fast as `now` (recheck.ts). Every total it went into moves from the one grade to the other, as though it had been graded
 * at Fast from the first: the score (`place`, its place among the decisions graded, from 1, puts it in the recent run and
 * the streak where it's still in them), what graded it, its cell, its entry in Review, and once its hand has ended
 * (`ended`), its pot's tally. A total it can't be found in is left as it is, so nothing is counted twice. */
export function afterRecheck(s: PracticeSession, h: PracticeHand, was: Decision, now: Decision, o: { place?: number; ended: boolean }): PracticeSession {
  if (!was.grade || !now.grade) return s;
  const at = { seat: h.hero, pot: handPot(h.lines.preflop, simOf(h)) };
  const less = dropSource(s.sources, was.provenance?.source);
  const cells = dropCell(s.cells, was.street, was.provenance?.source, was.grade, versionOf(was.provenance), at);
  const tally = s.byPot[at.pot];
  const r = s.rechecked ?? NONE_RECHECKED;
  // (Fast's mix lays the numbers out again, so the same number can point elsewhere)
  const [hit, hits] = [rollTally(undefined, was)?.hit ?? 0, rollTally(undefined, now)?.hit ?? 0];
  return {
    ...s,
    ...(s.rolls && hit !== hits ? { rolls: { ...s.rolls, hit: s.rolls.hit + hits - hit } } : {}),
    rechecked: { ...r, done: r.done + 1, changed: r.changed + (was.grade.verdict !== now.grade.verdict ? 1 : 0) },
    score: regradeScore(s.score, was.grade, now.grade, o.place),
    sources: less ? addSource(less, now.provenance?.source) : s.sources,
    cells: cells ? addCell(cells, now.street, now.provenance?.source, now.grade, versionOf(now.provenance), at) : s.cells,
    review: s.review.map((e) => (e.n === h.n + 1 && sameDecision(e.d, was) ? { ...e, d: now } : e)),
    byPot: o.ended && tally ? { ...s.byPot, [at.pot]: regradePot(tally, { ...was.grade, source: was.provenance?.source }, { ...now.grade, source: now.provenance?.source }) } : s.byPot,
  };
}

/** The session after your decision `was` at the hand `h` couldn't be re-checked at Fast: its entry in Review is `failed`
 * (Quick's grade, with why), and it's counted as one Fast couldn't grade. No total moves. */
export function afterRecheckFailed(s: PracticeSession, h: Pick<PracticeHand, "n">, was: Decision, failed: Decision): PracticeSession {
  const r = s.rechecked ?? NONE_RECHECKED;
  return { ...s, rechecked: { ...r, failed: r.failed + 1 }, review: s.review.map((e) => (e.n === h.n + 1 && sameDecision(e.d, was) ? { ...e, d: failed } : e)) };
}

/** A hand's grades, each with what answered it, for its pot's tally: the preflop solve's EV is kept apart from a postflop solve's. */
export const gradesOf = (h: Pick<PracticeHand, "decisions">) => h.decisions.map((d) => d.grade && { ...d.grade, source: d.provenance?.source });

/** The session after the hand `h` ended with `result`. */
export function afterHand(s: PracticeSession, h: PracticeHand, result: HandResult): PracticeSession {
  const pot = handPot(h.lines.preflop, simOf(h));
  return {
    ...s,
    hands: s.hands + 1,
    net: s.opts.preflopOnly ? s.net : Math.round((s.net + result.net) * 100) / 100,
    byPot: { ...s.byPot, [pot]: addHandToPot(s.byPot[pot], gradesOf(h), s.opts.preflopOnly ? null : result.net) },
    ...(s.opts.exploit ? { read: readAfter(s.read, h, result.net) } : {}),
  };
}

/** An exploit session's read net after a hand: counted where the hand's chips test the read, else left out. */
function readAfter(r: ReadNet = { hands: 0, net: 0, off: 0 }, h: PracticeHand, net: number): ReadNet {
  return playedByRead(h) ? { ...r, hands: r.hands + 1, net: Math.round((r.net + net) * 100) / 100 } : { ...r, off: r.off + 1 };
}

/** What the session's EVs are in. A prize-equity session's graded EVs all are (`gradable`), and they're never bb won. */
export const sessionUnit = (o: Pick<GameOptions, "tournament">) => (o.tournament?.model === "icm" ? PRIZE_UNIT : "bb");

/** The session as History keeps it. `tables`, above one, is said; each table then deals its own seat and spot with no
 * chips carried, so the session's seat, pot and carry aren't what was played and are left out. */
export const toRecord = (s: PracticeSession, tables = 1): SessionRecord => ({
  id: s.id,
  // (a tournament's EVs are kept under its own kind, so no total adds them to another's: `kindTotals`, `streetTotals`; and
  // so are a read's, best-response EVs being worth nothing beside an equilibrium's)
  kind: s.opts.tournament ? (s.opts.tournament.model === "icm" ? "tournament" : "tournament-chips") : s.opts.exploit ? "exploit" : "practice",
  startedAt: s.startedAt,
  endedAt: Date.now(),
  decisions: s.score.n,
  evLossBb: s.score.loss,
  meta: {
    hands: s.hands,
    net: s.net,
    ok: s.score.ok,
    graded: s.score.ne,
    lossPct: s.score.lossPct,
    players: s.players,
    stack: s.stack,
    ...(tables > 1 ? { tables } : { seat: s.opts.seat }),
    ...(s.opts.preflopOnly ? { preflopOnly: true } : {}),
    // (an exploit session deals its pot at every table)
    ...(s.opts.pot && (tables <= 1 || s.opts.exploit) ? { pot: s.opts.pot } : {}),
    ...(s.opts.pot && s.opts.board && tables <= 1 ? { board: s.opts.board } : {}),
    ...(s.opts.pot && s.opts.hand && tables <= 1 ? { hand: s.opts.hand } : {}),
    ...(s.opts.pushFold ? { pushFold: true } : {}),
    ...(s.opts.tournament ? { tournament: s.opts.tournament } : {}),
    ...(s.opts.exploit ? { exploit: s.opts.exploit, ...(s.read ? { read: s.read } : {}) } : {}),
    ...(s.opts.pfSolve ? { pfSolve: true, ...(s.opts.pfSizes ? { pfSizes: true } : {}) } : {}),
    ...(othersPlay(s.opts) ? { opponents: othersPlay(s.opts)! } : {}),
    ...(s.opts.ante ? { ante: s.opts.ante } : {}),
    ...(s.opts.straddle && s.players >= 3 ? { straddle: true } : {}),
    ...((carries(s.opts) || playsOn(s.opts)) && tables <= 1 ? { carry: true } : {}),
    ...(s.opts.sizes ? { sizes: s.opts.sizes } : {}),
    ...(s.opts.rake ? { rake: s.opts.rake, ...(s.opts.rakeCap ? { rakeCap: s.opts.rakeCap } : {}) } : {}),
    ...(s.revealed ? { revealed: s.revealed } : {}),
    ...waysOf(s.opts),
    ...(s.rolls ? { rolls: s.rolls } : {}),
    ...(s.mixes ? { mixes: s.mixes } : {}),
    ...(s.timeouts ? { timeouts: s.timeouts } : {}),
    ...(s.auto ? { auto: s.auto, ...(s.passed ? { passed: s.passed } : {}) } : {}),
    byPot: s.byPot,
    sources: s.sources,
    cells: s.cells ?? {},
  },
});

/** A finished hand kept in Analyze, or being kept: `key` is the session's and the hand's place in it. */
export type Kept = { key: string } & ({ st: "saving" } | { st: "kept"; id: string; had: boolean } | { st: "error"; message: string });
export const keyOf = (s: Pick<PracticeSession, "id">, h: Pick<PracticeHand, "n">) => `${s.id}|${h.n}`;

/** A setup as one string, the same for the same game however it was put together: keys in order, and an option left
 * unset (undefined or null) the same as one left out. */
export const setupKey = (players: number, stack: number, opts: SessionOptions): string => JSON.stringify(canon({ players, stack, opts }));

function canon(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canon);
  if (!x || typeof x !== "object") return x;
  return Object.fromEntries(
    Object.entries(x)
      .filter(([, v]) => v !== undefined && v !== null)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, canon(v)]),
  );
}
