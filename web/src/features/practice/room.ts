// A Room runs Practice's tables, one to four: it deals, asks the solver what each hand needs next, takes the answers and
// keeps the one session, so a view only draws its snapshot and calls its actions. It alone owns the clock, the timers
// and the promises. Answers go into caches by key (flow.ts builds a key with its request) and a table pulls from them, so
// a late answer can't land on a hand that has moved on: at worst it waits in a cache for a spot nobody reaches. The
// solver answers one request at a time, so one is in flight, whatever scheduler.ts says goes next: `flight` is set before
// the first await, or two pumps would launch twice, and held until the request settles, a stopped one too (about 0.1 s
// on an isolated worker), as the next would queue behind it anyway. A stop the worker never answers ends the worker
// (worker-transport.ts): `restarts` counts those, and a job still wanted is simply asked again. A failure is held by key
// as well, so it only ever shows on the spot it was for, in the session it came from.
//
// Above one table each hand is dealt by the tables' Spots and Seat with no chips carried, nothing waits on `pace` and a
// finished hand deals again by itself after `pause`. The table that needs you comes to the front, and a press meant for
// the last spot can't land on the next: a click waits `guard` ms (a key `keyGuard`, as several tables are all in view and a
// fast hand has read the next before it comes up) from when the front changed by itself or its answer came
// in, and a dock's button carries its spot's key. Fewer tables set the others aside with their hands and results.
//
// Instant flops is what's dealt above one table unless you choose otherwise: each hand is played for you from the flop
// library's index (flops.ts) until it reaches a heads-up flop the library holds, so a table deals nothing until the index
// has settled, which INDEX_WAIT bounds, and where it can't be read, or holds no spot of this game, the tables play Any hand
// and say why. Hands being dealt to a pot, a drill's too, draw their seats' moves from one chart a node (`charts`) in the
// game the charts are:
// a chart that can't be drawn from is held as null and its seats are asked one by one, and a chart nobody got an answer to
// holds nothing, so it's asked again. At one table nothing is drawn, as there every move is asked in order.
//
// `start`, `stop`, `start` works, as StrictMode runs it. `start` reads the kept doc first, raced against KEPT_WAIT
// because `kvGet` waits for ever while an older tab blocks an upgrade, and sends nothing until that settles: a New
// session meanwhile wins. A read that times out starts fresh and the page says so (`keptRead`), and no tables are written
// until it has answered, as they'd go over a doc nobody has seen: if you haven't moved or gone to the setup by then the
// session comes back all the same, and if you have, the doc is known and can be replaced, which the page says, and says
// again once it has been. The page draws the hand all the while. Two tables or more in the doc come back (keep.ts) once Settings have loaded, as the mode and each deal read
// them, or at KEPT_WAIT. Answers aren't kept, so that's where a restored session's requests begin: each table asks what it
// needs from where its hand stands, as any table does, your spot again, an opponent's move drawn afresh, a next hand after
// `pause`. The doc is written at once after a decision, a hand's end or a change of tables and otherwise at most twice a
// second, and `stop` flushes, as a write the browser refused is tried again at the next save. At one table nothing is
// kept: a reload starts fresh, and only going down to one table or a New session clears the doc.
//
// Asking ahead, where it's on, you can see the page and a wrong guess can be stopped: while a table waits for you, what
// your likeliest moves will need is asked (ahead.ts). Each is the request the table would send, into the same caches, so
// there's nothing to hand over: a table finds the answer, or finds the flight as a job of its own and it stays in the air
// (`plan`), and only the Flight remembers what it went out as, for the meter. Your move can leave a table held by the pace
// over a card or a move already in hand: it still wants what comes after that (`onward`), so the flight for the line you
// took isn't stopped and the solver isn't left idle. What a look-ahead failed on goes in `aheadBad`, which only a walk
// reads, so no table shows it. A real job always goes by its group, ahead of a look-ahead's unless it's a long solve at
// the table in front, where a look-ahead gives way only once it has run past SHORT, and what's looked ahead for and gone
// dead is stopped like any flight. A stop that ends a worker has cost the wait and every solve it held, so after one nothing
// is asked ahead for the Room's life, whatever the box says, and the page says why.
//
// Last of all, where re-checking is on (Settings, unless the options say), the mode isn't Accurate and asking ahead could
// run, the session's decisions graded at Quick are asked again at Fast (recheck.ts) while the solver has nothing else to
// do: no table wants a request or has one coming on its timer, no look-ahead is left, and every table's hand is over or
// has been waiting for you RECHECK_IDLE s (a move of yours stops a re-check, and what it asks waits for the stop). Only
// hands that have ended are asked: one still played would have its own street solves run on by Fast's and read them on
// later streets. One goes out at a time, as group 6 (scheduler.ts), and anything else wanted stops it, as a stop costs
// little here: what's stopped waits and goes again later; what fails for its spot, or is cancelled twice by nobody here,
// is marked on the decision and never asked again; a solver that can't be reached pauses them all, untouched, until a
// table's request has an answer. Fast's grade then goes everywhere Quick's was (`recheckApply`): the hand at its table,
// the table's last decision and tallies, the session's totals and Review, and the kept mistake. The backlog is this
// session's only, in memory, at most RECHECK_KEEP; a session read back rebuilds it from the hands on its tables, and its
// counts are the session's.
import { kvGet, kvSet, putSession } from "@/data/db";
import { readSetup, type ScenarioSetup } from "@/data/scenarios";
import { addHands } from "@/data/hands";
import { keepMistake, takeBackMiss } from "@/data/mistakes";
import { addHandToPot, addSource, dropSource, emptyTally, regradePot, type PotTally } from "@/features/history/history";
import { answerNoise } from "@/grading/grade";
import { handMistake, missedAgain, recheckedMiss, spotKey } from "@/features/review/mistakes";
import { candsFor, flopIndex, gamesHeld, gameWords, heldSpots, instantSpots, isChart, libFlop, type FlopSpot } from "@/library/flops";
import { seatsOf } from "@/poker/seats";
import type { Sim, Street } from "@/poker/table";
import type { SolverClient } from "@/solver/client";
import type { AdvisorResponse, AdvisorState, PlayMove } from "@/solver/protocol";
import { chartLike } from "@/solver/provenance";
import { useRuntime } from "@/solver/runtime";
import { SolverError, type Provenance, type SolveMode, type SolverTransport, type SolveResult, type StopCost } from "@/solver/types";
import { useSettings } from "@/state/settings";
import { aheadJobs, ASK_AHEAD, habit, NO_METER, noteBad, onward, readHabits, saveHabits, type AheadMeter, type Habits, type Waiting } from "./ahead";
import { tallyRead } from "./exploit";
import { adviceKey, chartDraw, moveOf, needOf, type Need } from "./flow";
import { aheadOption, shownOrder } from "./keys";
import { gradedOn, type HeldAnswer, type PfAsked } from "./pfGrade";
import type { PfDemand, PfDemandStatus } from "@/grading/pfDemand";
import { practiceRecord } from "./history";
import { KEPT_KEY, keptTables, MAX_TABLES, sameKept, type KeptTable, type KeptTables, type LastHand } from "./keep";
import {
  checkOrCall,
  dealNext,
  decide,
  decideUngraded,
  dealsLeft,
  dealsOut,
  facingBet,
  finish,
  anyHandOnly,
  following,
  gradable,
  gradeMix,
  isPotDrill,
  mixOf,
  needsIndex,
  newHand,
  noted,
  offDrill,
  optionsOf,
  pfByDefault,
  phaseOf,
  practiceBasis,
  rangeAt,
  redeal,
  runKind,
  seeking,
  simOf,
  stateFor,
  unpicked,
  withVillain,
  type Decision,
  type SessionOptions,
  type HandPot,
  type PracticeHand,
  type RangeAt,
  type SeatChoice,
} from "./practice";
import { activeAt, bounded, flagged, handAt, RECHECK_IDLE, recheckable, recheckAsk, recheckQueue, regraded, type RecheckStatus, type Waiting as RecheckWaiting } from "./recheck";
import { estimate, plan, queue, refocus, SHORT, streetKey, type Asked, type Front, type Job, type Waiter } from "./scheduler";
import { acted, asksMix, CLOCK_HALT, drawnAt, HUNT_MAX, HUNT_PAUSE, isClose, readShares, rollAt, scoreMix } from "./ways";
import { afterDeal, afterDecision, afterHand, afterRecheck, afterRecheckFailed, atTables, freshSession, gradesOf, keyOf, NONE_RECHECKED, sameDecision, setupKey, toRecord, type Kept, type PracticeSession } from "./session";

/** ms an opponent's move and a new card take at least at one table, so the hand can be followed. */
export const PACE = 450;

/** The game last started (players, stack and options), kept in this browser so the page opens on it: at one table no
 * session is kept (KEPT_KEY is for several), and without this every visit began at 6-max, 100bb. Read as a saved
 * scenario's setup is (data/scenarios.ts readSetup), so one this build can't play opens the default instead. */
export const LAST_SETUP_KEY = "lizard.practiceSetup.v1";

export function readLastSetup(): ScenarioSetup | null {
  try {
    const s = readSetup(JSON.parse(localStorage.getItem(LAST_SETUP_KEY) ?? "null"));
    // (one that says nothing of the grade is graded as the form shows it: by the solve where the game is stored)
    return s && { ...s, opts: pfByDefault(s.players, s.stack, s.opts) };
  } catch {
    return null;
  }
}

function saveLastSetup(s: ScenarioSetup): void {
  try {
    localStorage.setItem(LAST_SETUP_KEY, JSON.stringify(s));
  } catch {
    // (a browser that won't store it opens the default next time)
  }
}

/** What the Room asks of a client (a test's is a fake). */
export type RoomClient = Pick<SolverClient, "solve" | "play"> & Partial<Pick<SolverClient, "prefetch" | "stopCost" | "solverVersion">> & { transport?: Pick<SolverTransport, "kind"> };
export type RoomSolver = () => Promise<RoomClient>;

/** What the tables deal above one table: any hand, or one kind of pot. */
export type Spot = HandPot | "any";

/** Settings' Spots as it's played. `lib`: Instant flops can be dealt here, which it is where nothing's been chosen. Any hand
 * where it can't, where the choice is one this build doesn't know, and in a preflop-only session, as a pot played for you
 * would stop it counting net. */
export function spotOf(saved: unknown, preflopOnly: boolean, lib: boolean): Spot {
  if (preflopOnly) return "any";
  if (isPotDrill(saved)) return saved;
  return (saved === null || saved === "lib") && lib ? "lib" : "any";
}

/** The seats a spot can deal you. */
export const seatsFor = (players: number, spot: Spot): readonly string[] => (spot === "bvb" ? ["SB", "BB"] : seatsOf(players));

/** Settings' Seat as it's played: Random where this game or spot doesn't have it. */
export const seatOf = (saved: string, players: number, spot: Spot): SeatChoice => (seatsFor(players, spot).includes(saved) ? saved : "random");

/** Why Instant flops can't be dealt: a preflop-only session, an index that didn't load, or a game it holds no spot of. */
export type FlopsOff = "preflop" | "failed" | "game";

/** Instant flops as the tables stand. */
export interface RoomFlops {
  off: FlopsOff | null;
  /** the games the library holds, in words, once it's been read */
  holds: readonly string[];
  /** this session's game, in words */
  game: string;
}

/** A kept session's read past KEPT_WAIT: `waiting`, it hasn't answered, so you're on a fresh session and no tables are
 * written; `passed`, it came with a session you'd already moved on from; `replaced`, and a write has since gone over it. */
export type KeptRead = "waiting" | "passed" | "replaced";

/** What that means for you, in words. */
export function keptNote(k: KeptRead): string {
  if (k === "waiting") return "Saved session couldn't be read in time: new session.";
  return `Saved session read too late to bring back${k === "passed" ? "; more tables will replace it" : ""}. It's in History.`;
}

/** Why Instant flops isn't on offer, in words, as a phone has no tooltip. `spot`: what's being played. */
export function flopsNote(f: RoomFlops, spot: Spot): string | null {
  if (f.off === "preflop") return "Instant flops: not with preflop only or pot drills.";
  if (f.off === "failed") return `The flop library didn't load, so ${spot === "any" ? "this is Any hand" : "Instant flops is off"}.`;
  if (f.off === "game") return `Instant flops needs a game the flop library holds (${f.holds.join(", ")}). This is ${f.game}${spot === "any" ? ", so you're playing Any hand" : ""}.`;
  return null;
}

export interface RoomOptions {
  /** ms an opponent's move and a new card take at least at one table (unset: PACE; 0 in tests) */
  pace?: number;
  /** ms a finished hand stays on its table above one table, before that table deals again */
  pause?: number;
  /** ms your input waits above one table, from when the table in front changed by itself or its answer came in */
  guard?: number;
  /** the same for a key, shorter: a key has no double click to catch, only a bounce */
  keyGuard?: number;
  now?: () => number;
  /** false: nothing is read or written: no kept doc, no record in History, no hand in Analyze, no habits */
  persist?: boolean;
  /** the seed of the n-th deal, a drill's deals again counted (at random, unset) */
  seedOf?: (n: number) => number;
  /** no table deals again once this many hands have been dealt in all, so a run has an end (unset: they deal on) */
  maxHands?: number;
  /** the first session's options, dealt before one is chosen (unset: 6-max 100bb by the charts; the page passes FIRST_OPTS,
   * preflop graded by the preflop solve) */
  first?: SessionOptions;
  /** the mode to play at (unset: Settings') */
  mode?: SolveMode;
  /** how many tables it starts with, whatever is kept (unset: one, or those the kept doc brings back) */
  tables?: number;
  /** what's dealt above one table (unset: Settings', read at each deal, so it applies from each table's next hand) */
  spot?: Spot;
  seat?: SeatChoice;
  /** whether it asks ahead (unset: Settings', read at each pump, and until you've said, the measured default) */
  askAhead?: boolean;
  /** whether it re-checks Quick grades at Fast while the solver is idle (unset: Settings', read at each pump) */
  recheck?: boolean;
  /** the tables' first hands, a test's spots, in place of `tables`, whatever is kept (unset: dealt) */
  hands?: readonly PracticeHand[];
  /** reads the kept doc (a test's waits, or doesn't) */
  readKept?: () => Promise<unknown>;
  /** reads the flop library's index, once the solver has resolved the library (a test's is its fixture) */
  readIndex?: () => Promise<unknown>;
  /** told what no view gets to see */
  watch?: RoomWatch;
}

/** For the engine check, which judges every hand and not only those a view happens to draw. */
export interface RoomWatch {
  /** A hand has ended, whole, in the session as it then stood. Above one table with no `pause` the next is on the table
   * before anyone could look. */
  ended(h: PracticeHand, s: PracticeSession, table: number): void;
  /** A table couldn't take an opponent's answer (`moveOf`): it fails there, and `why` is the table's. */
  refused(h: PracticeHand, why: string, table: number): void;
}

/** A table as a view draws it. */
export interface RoomTable {
  hand: PracticeHand;
  /** the answer at your spot, once it's in hand, whole: its provenance reaches the verdict untouched */
  answer: HeldAnswer | null;
  /** why this step has no answer, your spot's or the move asked for (phaseOf says which); the table waits on you */
  failed: string | null;
  /** a move the table refused, a drill's deals used up, or a hand the doc couldn't bring back: said until the next move */
  error: string | null;
  last: Decision | null;
  /** your range at that decision (the answer's grid) */
  lastRange: RangeAt | null;
  /** your spot as a key, for `choose`, while it's your turn */
  turnKey: string | null;
  /** a drill's deals are used up: nothing happens here until Try again */
  spent: boolean;
  /** the hands finished at this table */
  stats: PotTally;
  /** what graded the decisions in `stats`, so the table's figures carry their source as the session's do */
  sources: PracticeSession["sources"];
  /** the last of them, once the next is dealt too */
  lastHand: LastHand | null;
  /** in a session of close decisions only, a hand going by without you: none has come up in it yet */
  passing: boolean;
  /** there, HUNT_MAX hands in a row had none, so this table waits for you to go on */
  stalled: boolean;
}

export interface RoomSnapshot {
  session: PracticeSession;
  tables: readonly RoomTable[];
  kept: Kept | null;
  /** workers ended since this Room was made, for a stop they never answered */
  restarts: number;
  /** the table in front (not always one waiting for you: you can pick any) */
  focus: number;
  /** the tables waiting for you, in the order they started waiting */
  queue: readonly number[];
  /** the table in front is waiting, and its input isn't taken yet */
  guarded: boolean;
  /** the last hand to finish at a table in play, for K, whole: its table has usually dealt the next by then */
  ended: { table: number; hand: PracticeHand } | null;
  /** what a stop costs on the client in use, which says so before its worker has started (null: none yet) */
  stopCost: StopCost | null;
  flops: RoomFlops;
  ahead: { on: boolean; meter: AheadMeter };
  /** Quick grades asked again at Fast (recheck.ts): whether it runs here, how many wait, and this session's done, changed
   * and couldn't be graded */
  recheck: RecheckStatus;
  /** the kept session's read, where it hasn't gone as it should */
  keptRead: KeptRead | null;
  /** the kept doc is still being read, so what's at the tables may yet be replaced by what's read back */
  holding: boolean;
  /** something would be lost by starting over: you've played here, or a kept session hasn't been read yet (at KEPT_WAIT) */
  underWay: boolean;
  /** a setup changed in the form waits for the hands you've acted in to finish (`applySetup`) */
  pending: boolean;
  /** the session's preflop game being solved in this browser for the grade, where no stored solve is of it
   * (grading/pfDemand.ts), or where that came to; null where none was needed */
  pfSolve: PfDemandStatus | null;
  /** the time limit at the table in front (ways.ts); null where the session has none */
  clock: RoomClock | null;
}

/** A decision's clock: the seconds it has, whether it's running, and whether it has stopped as nobody seems to be there. */
export interface RoomClock {
  limit: number;
  running: boolean;
  halted: boolean;
}

/** The longest a preflop solve Practice runs beside the table may be expected to take, seconds (the engine's estimate);
 * a longer one is left to Study. */
export const PRACTICE_PF_MAX_S = 20 * 60;
/** seconds a chunk of it runs: the table's own requests wait behind one */
const PRACTICE_PF_CHUNK = 1.5;

/** A preflop-solve answer that finds its game unsolved, or not finished. */
const pfNeedsSolve = (r: AdvisorResponse) => r.study === "pf_unsolved" || (r.study === "node" && (r.pf_solve as { done?: unknown } | undefined)?.done === false);

/** A wait: the seconds from your turn to its buttons. `table`: from 1. */
export interface Wait {
  s: number;
  street: Street;
  table: number;
}

/** A request answered: the seconds it took, and what it was expected to. */
export interface Solved {
  s: number;
  est: number;
  kind: "you" | "opp";
  street: Street;
  /** it went out as a look-ahead, and nobody took it up on the way */
  ahead?: true;
}

export interface RoomMetrics {
  decisions: number;
  median: number | null;
  /** requests stopped */
  stops: number;
  /** moves drawn from a chart, and the charts held (multitable.js:841) */
  charted: number;
  charts: number;
  /** the last ones */
  waits: readonly Wait[];
  solves: readonly Solved[];
}

interface Table {
  hand: PracticeHand;
  /** when the hand got here: an opponent's move or a card waits for `pace` from then, a next hand for `pause` */
  since: number;
  timer: ReturnType<typeof setTimeout> | null;
  error: string | null;
  /** a drill's deals are used up: nothing is asked, and Try again deals afresh */
  spent: boolean;
  last: Decision | null;
  lastRange: RangeAt | null;
  stats: PotTally;
  sources: PracticeSession["sources"];
  lastHand: LastHand | null;
  /** the last hand finished here as it ended (in memory: `lastHand` is what the doc keeps of it) */
  finished: PracticeHand | null;
  /** your spot's key, and since when it's been your turn there */
  turnKey: string | null;
  turnAt: number;
  /** since when the answer has been in hand, your turn with buttons: the queue's order, which S rewrites */
  waiting: number | null;
  /** when that answer came, which nothing rewrites: the guard's */
  readyAt: number;
  /** the streets answered this hand: their next requests are nearly instant */
  solved: Set<string>;
  /** the flop last told the client */
  told: string;
  /** the time your decision there has used, ms, banked as the clock stops (`since`: when it last started, while it runs) */
  clock: { of: string; used: number; since: number | null };
  /** in a session of close decisions only: the decision that's yours to make, once its answer has said it's a close one,
   * and the hands in a row that have gone by with none */
  asks: string;
  hunted: number;
}

interface Flight {
  job: Job;
  mode: SolveMode;
  /** when it went out */
  at: number;
  ac: AbortController;
  stopping: boolean;
  /** with the client: until then a stop costs nothing, on any backend */
  sent: boolean;
  /** it went out as a look-ahead and its time isn't on the meter yet: true until it settles, or a table takes it up */
  ahead: boolean;
  /** it went out as a look-ahead, reached the client, and a table took it up: used, if it comes to an answer */
  promoted: boolean;
}

/** A decision of yours graded at Quick, waiting to be asked again at Fast (recheck.ts). In memory only. */
interface Recheck extends RecheckWaiting {
  /** the hand as it stood when you decided */
  at: PracticeHand;
  /** the decision as Quick graded it */
  d: Decision;
  state: AdvisorState;
  key: string;
  street: Street;
  /** the table it was played at (its tallies count the hand once it has ended) */
  table: Table;
  /** its place among the session's decisions graded, from 1, where it's known */
  place?: number;
  /** cancels nobody here made: the second marks it failed, or it would go round for ever */
  cancels: number;
}

/** Your spot, its answer in hand (`yours`): the hand as you decide, and what it's graded on. */
interface Yours {
  table: number;
  t: Table;
  h: PracticeHand;
  sim: Sim;
  on: ReturnType<typeof gradedOn>;
}

/** The answers held for each cache (multitable.js:24). */
const CACHE_KEEP = 400;
/** the waits and solves held, and the first-wanted times */
const METRICS_KEEP = 2000;
const SEEN_KEEP = 1000;
/** ms the kept doc's read may hold the first request (a hung read starts fresh and leaves the doc alone), and a session
 * read back may wait for Settings */
const KEPT_WAIT = 1000;
/** ms the flop index's read may hold a table: past it the read counts as failed, and the tables play Any hand and say why
 * until it answers */
const INDEX_WAIT = 30_000;
/** ms between saves of the doc, but for those that go at once */
const SAVE_EVERY = 500;
const LOST_HAND = "This table's hand couldn't be brought back, so it was dealt again. Its results are kept.";

const FREE: Front = { focus: 0, focusAt: -Infinity, pin: false, next: false };
/** The decision a hand has come to, as a key. */
const placeOf = (h: PracticeHand) => `${h.seed}|${h.n}|${h.decisions.length}`;
const randomSeed = () => Math.floor(Math.random() * 2 ** 31);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const trim = (m: Map<string, unknown>) => {
  for (const k of m.keys()) {
    if (m.size <= CACHE_KEEP) return;
    m.delete(k);
  }
};

export class Room {
  private readonly pace: number;
  private readonly pause: number;
  private readonly guard: number;
  private readonly keyGuard: number;
  private readonly now: () => number;
  private readonly persist: boolean;
  private readonly seedOf: (n: number) => number;
  private readonly maxHands: number;
  private readonly watch: RoomWatch | undefined;
  private readonly fixedMode: SolveMode | undefined;
  private readonly fixedSpot: Spot | undefined;
  private readonly fixedSeat: SeatChoice | undefined;
  private readonly fixedAhead: boolean | undefined;
  private readonly fixedRecheck: boolean | undefined;
  private readonly readKept: () => Promise<unknown>;
  private readonly readIndex: () => Promise<unknown>;
  /** the options say what's on the tables, so the doc brings nothing back */
  private readonly fixed: boolean;

  private session: PracticeSession;
  private readonly tables: Table[];
  /** the tables above the count, at their places: their hands and results, for when there are as many again */
  private spare: (Table | undefined)[] = [];
  private front: Front = FREE;
  /** the next hand at one table starts every stack afresh (see `setTables`) */
  private resetStacks = false;
  /** a setup from the form, started once no hand you've acted in is still being played (`applySetup`) */
  private pending: ScenarioSetup | null = null;
  /** the table a hand last finished at */
  private endedAt: Table | null = null;
  private kept: Kept | null = null;
  private snap: RoomSnapshot;
  private readonly listeners = new Set<() => void>();
  /** `start`ed and not `stop`ped */
  private live = false;
  /** the kept doc's read hasn't settled: nothing is asked */
  private holding: boolean;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  /** what's left of the hold once Settings have loaded, where a session has been read back */
  private onLoaded: (() => void) | null = null;
  private keptRead: KeptRead | null = null;
  /** You've moved or gone to the setup, so a session read back late would take that from you. A walk is neither: it's a
   * hand you never played. */
  private begun = false;
  /** a `start`'s number, so a read from before a `stop` is ignored */
  private run = 0;
  private offSettings: (() => void) | null = null;
  private deals = 0;
  /** the session as last written to History */
  private wrote: PracticeSession | null = null;
  /** the mode last played, to see a flip */
  private played: SolveMode;
  /** what the doc holds as far as this Room knows: null, nothing; undefined, it can't say: no read has said, or a write was refused */
  private saved: KeptTables | null | undefined;
  private savedAt = -Infinity;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** the next save goes at once */
  private saveNow = false;
  /** the doc's session is over, for a move to one table or a New session, so one table's save clears it */
  private clearDoc = false;

  private solver: RoomSolver | null = null;
  private client: RoomClient | null = null;
  private flight: Flight | null = null;
  private readonly adv = new Map<string, HeldAnswer>();
  private readonly moves = new Map<string, SolveResult<PlayMove>>();
  private readonly failed = new Map<string, string>();
  /** by `chartKey`: null, a node's chart that can't be drawn from */
  private readonly charts = new Map<string, SolveResult | null>();
  private charted = 0;
  /** what Instant flops deals from: unread, on its way, or settled, read or not */
  private lib: FlopSpot[] | null = null;
  private libState: "idle" | "loading" | "ok" | "failed" = "idle";
  /** the read's number, so one from before a new solver is ignored */
  private libRun = 0;
  /** first wanted, by key: a job's `since` */
  private readonly seen = new Map<string, number>();
  /** the keys rejected as cancelled with nobody here stopping them, since the last answer */
  private readonly unasked = new Set<string>();
  /** what look-aheads failed on: for `walk` alone, so no table ever shows it */
  private readonly aheadBad = new Set<string>();
  /** the answers a look-ahead put in the caches that nothing has used, by key: the seconds each took */
  private readonly aheadHeld = new Map<string, number>();
  /** this session's Quick grades waiting to be asked again at Fast, and how those asked went (recheck.ts) */
  private rechecks: Recheck[] = [];
  /** the solver couldn't be reached by a re-check: none goes until a table's request has an answer */
  private recheckPaused = false;
  /** comes back as the tables have waited RECHECK_IDLE for you */
  private recheckTimer: ReturnType<typeof setTimeout> | undefined;
  private habits: Habits;
  private meter: AheadMeter = NO_METER;
  /** the session's preflop solves run in this browser, one per solver client, stopped on leaving */
  private pfDemand: { client: RoomClient; ctl: AbortController; d: Promise<PfDemand> } | null = null;
  private pfStatus: PfDemandStatus | null = null;
  private restarts = 0;
  private stops = 0;
  private readonly waits: Wait[] = [];
  private readonly solves: Solved[] = [];
  private guardTimer: ReturnType<typeof setTimeout> | undefined;
  /** comes back as the time for the decision in front runs out */
  private clockTimer: ReturnType<typeof setTimeout> | undefined;
  /** decisions that ran out of time since you last did anything at the tables (CLOCK_HALT) */
  private ranOut = 0;
  /** what the page has over the table, so the clock waits: a retry open, a link being asked about */
  private readonly over = new Set<string>();
  /** comes back as a look-ahead in the air runs past SHORT */
  private lateTimer: ReturnType<typeof setTimeout> | undefined;

  /** Its tab is the one shown. The hand goes on hidden, as it always has: only asking ahead reads it. */
  active = true;

  constructor(o: RoomOptions = {}) {
    this.pace = o.pace ?? PACE;
    this.pause = o.pause ?? 1600;
    this.guard = o.guard ?? 250;
    this.keyGuard = o.keyGuard ?? Math.min(80, this.guard);
    this.now = o.now ?? (() => performance.now());
    this.persist = o.persist ?? true;
    this.seedOf = o.seedOf ?? randomSeed;
    this.maxHands = o.maxHands ?? Infinity;
    this.watch = o.watch;
    this.fixedMode = o.mode;
    this.readKept = o.readKept ?? (() => kvGet<unknown>(KEPT_KEY));
    this.readIndex =
      o.readIndex ??
      (async () => {
        await this.solver!();
        return flopIndex(useRuntime.getState().librarySource);
      });
    this.fixed = o.tables !== undefined || o.hands !== undefined;
    this.fixedSpot = o.spot;
    this.fixedSeat = o.seat;
    this.fixedAhead = o.askAhead;
    this.fixedRecheck = o.recheck;
    this.habits = this.persist ? readHabits() : {};
    this.holding = this.persist;
    this.played = this.mode;
    // (the game last started, as the page opens: a table's size, stack and options are yours until you change them)
    const last = this.persist && !this.fixed ? readLastSetup() : null;
    const [players, stack, first] = last ? [last.players, last.stack, last.opts] : [6, 100, o.first];
    const hands = o.hands ?? [newHand(players, stack, 0, this.seed(), first)];
    this.session = atTables({ ...freshSession(players, stack, first), dealt: hands.length }, hands.length);
    this.tables = hands.map((h) => this.table(h));
    this.snap = this.build();
    if (o.tables && !o.hands) this.setTables(o.tables);
  }

  private table(hand: PracticeHand): Table {
    return {
      hand,
      since: this.now(),
      timer: null,
      error: null,
      spent: false,
      last: null,
      lastRange: null,
      stats: emptyTally(),
      sources: {},
      lastHand: null,
      finished: null,
      turnKey: null,
      turnAt: 0,
      waiting: null,
      readyAt: -Infinity,
      solved: new Set(),
      told: "",
      clock: { of: "", used: 0, since: null },
      asks: "",
      hunted: 0,
    };
  }

  // ---- for useSyncExternalStore

  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  readonly snapshot = () => this.snap;

  // ---- its life

  start(): void {
    if (this.live) return;
    this.live = true;
    this.offSettings = useSettings.subscribe((s) => {
      if (s.loaded) this.onLoaded?.();
      this.pump();
    });
    document.addEventListener("visibilitychange", this.pump);
    if (this.holding) this.hold();
    else this.pump();
  }

  /** Leaving: the flight is stopped, and stays until it settles, so a `start` can't send beside it. A save still waiting
   * goes now, or one that was refused, as nothing would come back for it. */
  stop(): void {
    if (!this.live) return;
    this.save(true);
    this.live = false;
    this.run += 1;
    this.offSettings?.();
    this.offSettings = null;
    document.removeEventListener("visibilitychange", this.pump);
    clearTimeout(this.holdTimer);
    clearTimeout(this.guardTimer);
    clearTimeout(this.lateTimer);
    clearTimeout(this.recheckTimer);
    this.watchClock();
    for (const t of this.tables) this.clearTimer(t);
    this.stopFlight();
    this.pfDemand?.ctl.abort();
    this.pfDemand = null;
  }

  /** From a layout effect, as settings load after the first render. A new solver lets the flight go at once: an HTTP
   * request outlives its client's `dispose`, and would hold the new client up. Its late answer is dropped. It can read
   * another library too, so the index is read again, as it is after a read that failed. */
  setSolver(solver: RoomSolver): void {
    if (solver === this.solver) return;
    this.solver = solver;
    this.recheckPaused = false;
    if (this.flight) this.spend(this.flight);
    this.flight?.ac.abort();
    this.flight = null;
    this.lib = null;
    this.libState = "idle";
    this.libRun += 1;
    if (this.live) this.pump();
  }

  /** From a layout effect, with the solver. */
  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    this.pump();
  }

  /** Something of the page's is over the table, or no longer is (`what` names it): the clock waits under it. */
  setOver(what: string, on: boolean): void {
    if (this.over.has(what) === on) return;
    if (on) this.over.add(what);
    else this.over.delete(what);
    this.pump();
  }

  /** Nothing is asked until the doc has been read and what it holds brought back, all within KEPT_WAIT: a read that
   * hasn't answered by then goes on to `readLate`, and a session read back goes on without Settings. */
  private hold(): void {
    const run = (this.run += 1);
    let doc: KeptTables | null = null;
    let answered = false;
    const go = () => {
      if (run !== this.run || !this.holding) return;
      this.endHold();
      // (nothing done during the read is a reason to touch a doc nobody had seen)
      this.clearDoc = false;
      if (!answered) this.keptRead = "waiting";
      if (doc) this.restore(doc);
      this.pump();
    };
    const read = (x: unknown) => {
      answered = true;
      const late = this.keptRead === "waiting";
      if (!late && (run !== this.run || !this.holding)) return;
      if (x === undefined || x === null) this.saved = null;
      doc = this.fixed ? null : keptTables(x);
      if (late) this.readLate(doc);
      else if (!doc || useSettings.getState().loaded) go();
      else this.onLoaded = go;
    };
    const failed = () => {
      answered = true;
      if (this.keptRead === "waiting") this.readLate(null);
      else go();
    };
    this.holdTimer = setTimeout(go, KEPT_WAIT);
    void this.readKept().then(read, failed);
  }

  /** The read that timed out has answered, no tables having been written since. If you haven't begun, the session comes
   * back in place of what was dealt, as it would have in time. If you have, what you've begun stays, the page says so,
   * and the doc has at least been seen, so this session can go over it. */
  private readLate(doc: KeptTables | null): void {
    this.keptRead = doc && this.begun ? "passed" : null;
    if (doc && this.begun) {
      this.saved = doc;
    } else if (doc) {
      for (const t of [...this.tables, ...this.spare]) if (t) this.clearTimer(t);
      this.restore(doc);
    }
    this.pump();
  }

  private endHold(): void {
    this.holding = false;
    clearTimeout(this.holdTimer);
  }

  /** The kept session in place of what was dealt, each table as it stood and those set aside at their places. History's
   * record already says all this: its row isn't touched until you move, so `endedAt` stays at your last. */
  private restore(k: KeptTables): void {
    this.session = this.wrote = k.session;
    // (what's in the browser is this: a reload that changes nothing writes nothing, so another tab's is left alone)
    this.saved = k;
    const back = k.tables.map((kept, i) => (kept || i < k.n ? this.brought(kept, k.n) : undefined));
    this.tables.splice(0, this.tables.length, ...(back.slice(0, k.n) as Table[]));
    this.spare = back.map((t, i) => (i < k.n ? undefined : t));
    this.front = { ...FREE, focus: k.focus };
    // (a hand that had ended as the page went can still be kept, K going to the last of them dealt: its end isn't in the doc)
    this.endedAt = this.tables.reduce<Table | null>((last, t) => (t.finished && (!last || t.hand.n > last.hand.n) ? t : last), null);
    this.rebuildRechecks();
  }

  /** The backlog of a session read back, from the hands on its tables, in play or set aside (those gone from them were
   * never kept, so they aren't asked again). What's been done is the session's own count. */
  private rebuildRechecks(): void {
    const out: Recheck[] = [];
    for (const t of [...this.tables, ...this.spare]) {
      if (!t) continue;
      t.hand.decisions.forEach((d, k) => {
        const at = handAt(t.hand, k);
        if (at && recheckable(d, activeAt(at))) out.push(this.recheckOf(at, d, k, t));
      });
    }
    this.rechecks = bounded(out);
  }

  /** A table from the doc. A hand that's lost is dealt again as any new hand, its results kept, and the table says so. */
  private brought(kept: KeptTable | null, n: number): Table {
    const s = this.session;
    const t = this.table(kept?.hand ?? newHand(s.players, s.stack, s.dealt, this.seed(), this.optsAt(n)));
    if (!kept?.hand) {
      this.session = afterDeal(s);
      t.error = LOST_HAND;
    }
    if (kept) {
      t.stats = kept.stats;
      t.sources = kept.sources ?? t.sources;
      t.last = kept.last;
      t.lastHand = kept.lastHand;
      if (kept.hand?.result) t.finished = kept.hand;
    }
    return t;
  }

  // ---- actions

  /** Every table starts again; what was set aside goes with the session it belonged to. */
  startSession(players: number, stack: number, opts: SessionOptions): void {
    this.begin(players, stack, opts);
    this.pump();
  }

  /** A setup changed in the form, as a new session: at once where you haven't acted in the hand, else from the next hand
   * (at one table, as you go on from the hand you acted in, so its end stays to be seen; above it, once no hand you've
   * acted in is still being played, a finished table waiting for the others). The session's own setup again: nothing
   * waits. Graded decisions are in History either way (`record`). */
  applySetup(players: number, stack: number, opts: SessionOptions): void {
    const same = setupKey(players, stack, opts) === setupKey(this.session.players, this.session.stack, this.session.opts);
    this.pending = same ? null : { players, stack, opts };
    this.pump();
  }

  /** The pending setup started, where no table holds a hand you've acted in that's still being played (or, at one table,
   * whose end is still on it: Next hand starts it). */
  private takePending(): void {
    if (!this.pending || this.tables.some((t) => acted(t.hand) && (!t.hand.result || !this.many))) return;
    const { players, stack, opts } = this.pending;
    this.begin(players, stack, opts);
  }

  private begin(players: number, stack: number, opts: SessionOptions): void {
    this.pending = null;
    // (a new session's game is its own: the last one's solve stops, and the worker keeps what it had of it)
    this.pfDemand?.ctl.abort();
    this.pfDemand = null;
    this.pfStatus = null;
    if (this.persist && !this.fixed) saveLastSetup({ players, stack, opts });
    this.session = atTables(freshSession(players, stack, opts), this.tables.length);
    this.spare = [];
    for (const t of this.tables) {
      this.dealt(t, newHand(players, stack, this.session.dealt, this.seed(), this.opts));
      this.session = afterDeal(this.session);
      t.error = null;
      t.spent = false;
      t.last = null;
      t.lastRange = null;
      t.stats = emptyTally();
      t.sources = {};
      t.lastHand = null;
      t.finished = null;
      t.hunted = 0;
    }
    // (a key has no seed, so the same cards can come up: what failed last session says nothing of this one)
    this.failed.clear();
    this.charts.clear();
    this.unasked.clear();
    this.aheadBad.clear();
    this.rechecks = [];
    this.front = FREE;
    this.resetStacks = false;
    this.endedAt = null;
    this.ranOut = 0;
    this.endHold();
    // (a session given up unread goes as one read would)
    this.keptRead = null;
    this.saveNow = this.clearDoc = true;
  }

  /** How many tables, 1 to 4. Up: your hand stays as Table 1, and the others take up what was set aside or deal. Down: the
   * tables above are set aside as they are, and a request only they needed goes the way of any dead flight. Back at one
   * table with chips carried, the next hand starts every stack afresh: `n` has jumped, and `nextTable` moves chips one
   * seat, so they'd land on another seat. */
  setTables(n: number): void {
    const to = Math.max(1, Math.min(MAX_TABLES, Math.floor(n) || 1));
    const from = this.tables.length;
    if (to === from) return;
    this.session = atTables(this.session, to);
    this.tables.splice(to).forEach((t, i) => {
      this.clearTimer(t);
      t.turnKey = null;
      t.waiting = null;
      t.told = "";
      this.spare[to + i] = t;
    });
    for (let i = from; i < to; i += 1) {
      const back = this.spare[i];
      this.spare[i] = undefined;
      if (back) back.since = this.now();
      this.tables.push(back ?? this.table(newHand(this.session.players, this.session.stack, this.session.dealt, this.seed(), this.optsAt(to))));
      if (back) this.tell(back);
      else this.session = afterDeal(this.session);
    }
    if (this.front.focus >= to) this.front = FREE;
    if (to === 1) {
      this.resetStacks = true;
      // (not a doc nobody has read: only a New session gives that up)
      this.clearDoc = this.keptRead !== "waiting";
    }
    this.saveNow = true;
    this.pump();
  }

  /** The table's next hand: with chips carried, from where this one left them (or, `reset`, every seat back at the
   * starting stack). Above one table it comes by itself, or by `dealFinished`. */
  nextHand(reset = false, table = this.front.focus): void {
    const t = this.tables[table];
    if (!t?.hand.result) return;
    this.ranOut = 0;
    // (a setup pending starts in this hand's place; above one table, once the others' hands you're in are over)
    if (this.pending && !this.many) this.begin(this.pending.players, this.pending.stack, this.pending.opts);
    else if (!this.pending) {
      t.hunted = 0;
      this.deal(t, reset);
    }
    this.pump();
  }

  /** Every finished table's next hand now, not after `pause`. */
  dealFinished(): void {
    if (!this.many || this.pending) return;
    this.ranOut = 0;
    for (const t of this.tables) {
      if (!t.hand.result) continue;
      t.hunted = 0;
      this.deal(t);
    }
    this.pump();
  }

  /** Your i-th option at your spot, graded against the answer in hand: at the table in front, or at `table` with the
   * `key` of the spot the option was drawn for, as a dock's button sends them. A press whose table isn't in front or whose
   * spot has gone is ignored, as is any inside the guard (a key's, for one that was `typed`). */
  choose(i: number): void;
  choose(table: number, key: string, i: number, typed?: boolean): void;
  choose(first: number, key?: string, i = first, typed = false): void {
    const at = this.yours(key === undefined ? this.front.focus : first, key, typed ? this.keyGuard : this.guard);
    if (!at) return;
    const { t, h, sim, on } = at;
    const taken = decide(h, on.data, i, on.provenance, sim, on.pfWhy);
    if ("error" in taken) {
      t.error = taken.error;
    } else {
      // (the number you had goes with the decision, whose grade is made without it)
      const { rng } = this.session.opts;
      const r = rng ? noted(taken, { roll: { n: rollAt(h), to: rng } }) : taken;
      this.noteHabit(facingBet(sim, h.hero), r.decision.move.action);
      this.acts(at, r);
      if (this.persist) this.noteMistake(h, r.decision);
      this.noteRecheck(h, r.decision, t);
      this.ranOut = 0;
      this.commit(t, r.hand);
      this.acted();
    }
    this.pump();
  }

  /** Your frequencies at your spot (ways.ts), a share for each of the options in the answer's order, scored against the
   * answer in hand: the hand goes on with an action drawn from them by the decision's number. A session that asks for them
   * takes them at one table; shares that don't add up are ignored, as the page holds its button until they do. */
  answerMix(f: readonly number[]): void {
    const at = asksMix(this.session.opts, this.tables.length) ? this.yours(0) : null;
    const shares = at && readShares(f, optionsOf(at.on.data).length);
    if (!at || !shares) return;
    const { t, h, sim, on } = at;
    const n = rollAt(h);
    const taken = decide(h, on.data, drawnAt(shares, mixOf(on.data), { n, to: this.session.opts.rng ?? "high" }), on.provenance, sim, on.pfWhy);
    if ("error" in taken) {
      t.error = taken.error;
    } else {
      // (scored where a pick would have been graded: not after Reveal, nor where an exploit session has no best response)
      const { grade, basis, mix, pot } = taken.decision;
      const r = unpicked(taken, { answered: { f: shares, n, ...(grade ? scoreMix(shares, mix, answerNoise(basis ?? {}, pot)) : {}) } });
      this.acts(at, r);
      this.ranOut = 0;
      this.commit(t, r.hand);
      this.acted();
    }
    this.pump();
  }

  // ---- only close decisions (ways.ts)

  /** Whether the decision a table has come to is yours to make: every one, or in a session of close ones those found to be,
   * which stay yours whatever a later answer says. */
  private asks(t: Table): boolean {
    return !this.session.opts.close || t.asks === placeOf(t.hand);
  }

  /** A decision of yours as its answer comes in, in a session of close ones: made yours where it's one, or where the
   * answer's best can't be played; else the hand with that played for you. */
  private playFor(t: Table, h: PracticeHand, answer: HeldAnswer, sim: Sim): PracticeHand | null {
    const on = gradedOn(h, answer, sim);
    const mix = gradable(mixOf(on.data), on.provenance);
    const pot = typeof on.data.pot_bb === "number" ? on.data.pot_bb : sim.pot;
    if (mix.length && !isClose(mix, pot, this.session.opts.close!)) {
      const often = mix.reduce((b, a, i) => (a.freq > mix[b]!.freq ? i : b), 0);
      const taken = decide(h, on.data, gradeMix(mix, pot, often, practiceBasis(on.data, on.provenance, sim)).best, on.provenance, sim, on.pfWhy);
      if (!("error" in taken)) {
        const r = unpicked(taken, { auto: true });
        this.session = afterDecision(this.session, h, r.decision);
        return r.hand;
      }
    }
    t.asks = placeOf(h);
    t.hunted = 0;
    return null;
  }

  /** A hand over with no decision of yours in it, in such a session: counted nowhere but among those that went by. */
  private passed(h: PracticeHand): boolean {
    return !!this.session.opts.close && !!h.result && !acted(h);
  }

  // ---- the time limit (ways.ts)

  /** The table whose decision is on the clock now: the one in front, waiting for you and past its guard, with the page on
   * screen, this tab shown and nothing over it. Not after Reveal, as that decision counts for nothing, nor once CLOCK_HALT
   * in a row have run out. */
  private get timed(): Table | null {
    const t = this.tables[this.front.focus];
    if (!this.session.opts.clock || !t || t.waiting === null || t.hand.revealed || this.ranOut >= CLOCK_HALT) return null;
    if (!this.live || !this.active || this.over.size || document.visibilityState !== "visible" || this.guardLeft() > 0) return null;
    return t;
  }

  private clockUsed({ clock }: Table): number {
    return clock.used + (clock.since === null ? 0 : this.now() - clock.since);
  }

  /** The ms left for the decision in front, for the page to count down by; null with no limit, or nothing to decide. */
  readonly clockLeft = (): number | null => {
    const { clock } = this.session.opts;
    const t = this.tables[this.front.focus];
    return clock && t && t.waiting !== null ? Math.max(0, clock * 1000 - this.clockUsed(t)) : null;
  };

  /** The clock as things now stand: started at the table it runs at, banked at any other, and the pump back as it ends. */
  private watchClock(): void {
    clearTimeout(this.clockTimer);
    const limit = this.session.opts.clock;
    const on = this.timed;
    for (const t of this.tables) {
      const of = placeOf(t.hand);
      if (t.clock.of !== of) t.clock = { of, used: 0, since: null };
      if (t === on) t.clock.since ??= this.now();
      else t.clock = { of, used: this.clockUsed(t), since: null };
    }
    if (on && limit) this.clockTimer = setTimeout(() => this.pump(), Math.max(0, Math.ceil(limit * 1000 - this.clockUsed(on))));
  }

  /** The decision in front, out of time: checked where that's free, else folded (with neither in the answer, its most
   * passive action). You chose nothing, so it has no grade, no habit, no place in the review, and no total but its own. */
  private timeUp(): void {
    const t = this.timed;
    if (!t || t.clock.since === null || this.clockUsed(t) < this.session.opts.clock! * 1000) return;
    const at = this.yours(this.front.focus);
    if (!at) return;
    const options = optionsOf(at.on.data);
    const i = aheadOption(options.map((a) => a.action));
    const taken = decide(at.h, at.on.data, i >= 0 ? i : shownOrder(options)[0]!, at.on.provenance, at.sim, at.on.pfWhy);
    this.ranOut += 1;
    if ("error" in taken) {
      // (it stays yours, with the clock stopped)
      t.error = taken.error;
      this.ranOut = CLOCK_HALT;
      return;
    }
    const r = unpicked(taken, { timedOut: true });
    this.acts(at, r);
    this.commit(t, r.hand);
    this.acted();
  }

  /** Your spot at `table`, with its answer in hand: null where a press there isn't taken (`choose`). */
  private yours(table: number, key?: string, guard = this.guard): Yours | null {
    const t = this.tables[table];
    if (!t || table !== this.front.focus || this.guardLeft(guard) > 0) return null;
    const h = t.hand;
    const sim = simOf(h);
    const need = this.needAt(h, this.mode, sim);
    const answer = need.kind === "you" && (key ?? need.key) === need.key && this.asks(t) ? this.adv.get(need.key) : undefined;
    return answer ? { table, t, h, sim, on: gradedOn(h, answer, sim) } : null;
  }

  /** Your decision at your spot, as the table and the session have it. */
  private acts({ table, t, h, sim, on }: Yours, r: { decision: Decision }): void {
    t.error = null;
    t.last = r.decision;
    t.lastRange = rangeAt(h, on.data, on.provenance, sim);
    this.session = afterDecision(this.session, h, r.decision, this.many ? table + 1 : undefined);
    this.begun = true;
    this.saveNow = true;
  }

  /** Reveal, at one table: the answer already in hand is shown to you, so nothing is asked and no job changes. The hand
   * remembers, so your move at this spot goes ungraded through `decide`, whatever happens to the mode or the view first.
   * Above one table there's no Reveal: the page has one panel and four spots. */
  reveal(): void {
    const t = this.tables[0]!;
    if (this.many || t.hand.revealed) return;
    const need = this.needAt(t.hand, this.mode);
    if (need.kind !== "you" || !this.adv.has(need.key) || !this.asks(t)) return;
    t.hand = { ...t.hand, revealed: true };
    this.begun = true;
    this.ranOut = 0;
    this.watchClock();
    this.emit();
  }

  /** What a retry of an earlier decision asks (features/review/retry.ts): where the answer it was graded on is still held
   * that answer, with nothing asked; otherwise the client, whose queue it waits in behind what the table has in flight. */
  readonly retryClient = async (): Promise<Pick<SolverClient, "solve">> => {
    if (!this.solver) throw new Error("the solver hasn't started");
    const client = await this.solver();
    return {
      solve: (req) => {
        const held = req.mode ? this.adv.get(adviceKey(req.mode, req.state)) : undefined;
        return held ? Promise.resolve(held) : client.solve(req);
      },
    };
  };

  /** A graded miss kept for the review queue, across sessions. Nothing's lost at the table if the browser refuses it. */
  private noteMistake(h: PracticeHand, d: Decision): void {
    const m = handMistake(this.session.id, h, d, Date.now());
    if (m) void keepMistake(m, missedAgain, spotKey).catch(() => {});
  }

  /** A decision graded at Quick that Fast could grade otherwise, into the backlog (recheck.ts): `h`, the hand as you
   * decided. It's noted whether or not re-checking is on now, so turning it on reaches this session's earlier hands. */
  private noteRecheck(h: PracticeHand, d: Decision, t: Table): void {
    if (!recheckable(d, activeAt(h))) return;
    this.rechecks = bounded([...this.rechecks, this.recheckOf(h, d, h.decisions.length, t, this.session.score.n)]);
  }

  private recheckOf(at: PracticeHand, d: Decision, k: number, table: Table, place?: number): Recheck {
    const { state, key } = recheckAsk(at);
    return { n: at.n, k, flagged: flagged(d), at, d, state, key, street: d.street, table, ...(place !== undefined ? { place } : {}), cancels: 0 };
  }

  /** A move of your own where your spot has no answer: not graded. Only there: this records for whoever is to act, so
   * it can't be let near an opponent's seat. */
  ungraded(a: { action: string; to?: number }, table = this.front.focus): void {
    const t = this.tables[table];
    if (!t) return;
    const h = t.hand;
    const sim = simOf(h);
    const need = this.needAt(h, this.mode, sim);
    if (need.kind !== "you" || !this.failed.has(need.key)) return;
    const r = decideUngraded(h, a, sim);
    if (typeof r === "string") {
      t.error = r;
    } else {
      this.failed.delete(need.key);
      t.error = null;
      t.last = r.decisions.at(-1) ?? null;
      t.lastRange = null;
      this.begun = true;
      this.saveNow = true;
      this.ranOut = 0;
      this.commit(t, r);
      this.acted();
    }
    this.pump();
  }

  /** An opponent's failed move played as a check or call, so the hand goes on. Not a solve, and not your decision. */
  playOn(table = this.front.focus): void {
    const t = this.tables[table];
    if (!t) return;
    const h = t.hand;
    const sim = simOf(h);
    const need = this.needAt(h, this.mode, sim);
    if (need.kind !== "opp" || !this.failed.has(need.key)) return;
    this.failed.delete(need.key);
    this.commit(t, withVillain(h, checkOrCall(h, sim), sim));
    this.acted();
    this.pump();
  }

  /** Try again, or Ask again: what failed asked once more, or a drill dealt afresh. */
  retry(table = this.front.focus): void {
    const t = this.tables[table];
    if (!t) return;
    t.error = null;
    if (t.spent) {
      t.spent = false;
      this.dealt(t, redeal({ ...t.hand, tries: 0 }, this.seed(), this.opts));
    } else {
      const need = this.needAt(t.hand, this.mode);
      if (need.kind === "you" || need.kind === "opp") this.failed.delete(need.key);
      t.since = this.now();
    }
    this.pump();
  }

  /** After your fold: the others play the hand out, or everyone's cards are shown. At one table: above it the next hand
   * comes by itself. */
  runOut(): void {
    if (this.many) return;
    const t = this.tables[0]!;
    const run = runKind(t.hand);
    if (!run) return;
    this.put(t, { ...t.hand, run });
    this.pump();
  }

  /** A table picked by a click or a tab: in front until you act there or pick another, also one not waiting for you. */
  pick(table: number): void {
    if (!this.tables[table] || table === this.front.focus) return;
    this.ranOut = 0;
    this.front = { focus: table, focusAt: -Infinity, pin: true, next: false };
    this.pump();
  }

  /** S: the next table waiting, the one in front to the back of the queue. Its `readyAt` stays: nothing here sets a guard. */
  skip(): void {
    const f = this.tables[this.front.focus];
    const q = queue(this.waiters).filter((i) => i !== this.front.focus);
    if (!f || !q.length) return;
    this.ranOut = 0;
    if (f.waiting !== null) f.waiting = Math.max(this.now(), ...q.map((i) => this.tables[i]!.waiting!)) + 1e-3;
    this.front = { focus: q[0]!, focusAt: -Infinity, pin: false, next: false };
    this.pump();
  }

  /** A finished hand into Analyze's hands: the table's last, with the next on the table by now above one table; and with
   * no table said, above it, the last to finish anywhere, which is the one you've just seen go. */
  keep(table = this.many ? this.ended?.table : this.front.focus): void {
    const t = table === undefined ? undefined : this.tables[table];
    // (a hand that went by without you has nothing of yours to keep)
    const h = t?.hand.result && !this.passed(t.hand) ? t.hand : t?.finished;
    if (h) void this.keepHand(h);
  }

  private async keepHand(h: PracticeHand): Promise<void> {
    if (!this.persist) return;
    const s = this.session;
    const key = keyOf(s, h);
    this.setKept({ key, st: "saving" });
    try {
      const rec = practiceRecord(h, s, new Date());
      const res = await addHands([rec]);
      this.setKept(res ? { key, st: "kept", id: rec.id, had: res.existing > 0 } : { key, st: "error", message: "this browser keeps nothing here (a private window?)" });
    } catch (e) {
      this.setKept({ key, st: "error", message: message(e) });
    }
  }

  private setKept(k: Kept): void {
    this.kept = k;
    this.emit();
  }

  // ---- the loop

  /** Every table taken as far as it can go, the solver given its next request, and the views told. */
  readonly pump = (): void => {
    if (this.live && !this.holding) this.advance();
    this.emit();
  };

  /** You've gone to the setup: a session read back now would take the form from under you, what you've typed with it. */
  editing(): void {
    this.begun = true;
  }

  private advance(): void {
    this.timeUp();
    this.takePending();
    const mode = this.mode;
    if (mode !== this.played) {
      // (a flip asks again: the key has the mode, and a failure at another mode says nothing of this one)
      this.played = mode;
      this.failed.clear();
      for (const t of this.tables) t.since = this.now();
    }
    if (this.libState === "idle" && this.solver && (this.many || mode === "accurate" || this.tables.some((t) => needsIndex(t.hand)))) this.readLib();
    for (const t of this.tables) this.step(t, mode);
    // (above one table, the last hand you were in waiting for a setup has just ended: it starts now)
    if (this.pending) {
      this.takePending();
      if (!this.pending) for (const t of this.tables) this.step(t, mode);
    }
    const needs = this.tables.map((t) => this.needAt(t.hand, mode));
    const ready = this.tables.filter((t, i) => this.turn(t, i, needs[i]!));
    this.front = refocus(this.front, this.waiters, this.now());
    for (const t of ready) this.usedAhead(t, t.turnKey!);
    this.watchGuard();
    this.watchClock();
    const f = this.flight;
    const real = this.tables.flatMap((t, i) => this.wants(t, i, needs[i]!, mode));
    const late = !!f && this.now() - f.at >= SHORT * 1000;
    const next = plan(f, [...real, ...this.aheads(real, mode), ...this.recheckJobs(mode)], f && !f.sent ? "cheap" : this.stopCost, late);
    if (f && next.same) {
      // (a look-ahead your move made real goes on as the real one, and the rest of it is a wait like any other)
      if (!next.same.ahead && f.ahead) {
        f.promoted = f.sent;
        this.spend(f);
      }
      f.job = next.same;
    }
    if (next.stop) {
      // (not asked ahead again, or it would go straight back in front of what it gave way to)
      if (late && next.same && !next.same.recheck) noteBad(this.aheadBad, next.same.need.key);
      this.stopFlight();
    }
    if (next.launch && this.solver) this.launch(next.launch, mode);
    this.watchLate();
    if (this.seen.size > SEEN_KEEP) this.seen.clear();
  }

  /** The table as far as it can go by itself: cards out and moves taken, each in its own time (above one table nothing
   * waits to be followed), and the next hand once this one has had its moment. */
  private step(t: Table, mode: SolveMode): void {
    this.clearTimer(t);
    const pace = this.many ? 0 : this.pace;
    while (!t.spent) {
      const h = t.hand;
      if (this.passed(h)) {
        // (the next one by itself, at one table too, while there's someone to find a decision for)
        if (t.hunted >= HUNT_MAX || this.dealtOut || this.pending || !this.active || document.visibilityState !== "visible" || this.paced(t, HUNT_PAUSE)) return;
        this.deal(t);
        continue;
      }
      if (this.many && h.result) {
        // (a setup pending waits for the others' hands you're in, and starts every table at once)
        if (this.dealtOut || this.pending || this.paced(t, this.pause)) return;
        this.deal(t);
        continue;
      }
      const sim = simOf(h);
      const need = this.needAt(h, mode, sim);
      // (a hand with no close decision yet isn't followed)
      const unseen = !!this.session.opts.close && !acted(h);
      if (need.kind === "index") {
        if (this.libState === "idle" || this.libState === "loading") return;
        // (every deal comes through here, a redeal too; nothing's been played, so where the library can't deal it, it's any hand)
        this.put(t, this.flopsOff ? { ...h, pot: undefined } : { ...h, cands: candsFor(this.held, h.hero, h.board) });
      } else if (offDrill(h, sim)) {
        // (a flop held on no line with you in it, off before a move)
        this.commit(t, h);
      } else if (need.kind === "deal") {
        if (this.paced(t, unseen ? 0 : pace)) return;
        this.commit(t, dealNext(h, need.street));
        this.tell(t);
      } else if (need.kind === "opp") {
        const asked = this.moves.get(need.key)?.data;
        const mv = asked ?? chartDraw(h, need.play!.seat, this.many ? this.charts : undefined);
        if (!mv) return;
        // (a drill's preflop, dealt again until it's the pot, goes by at once)
        if (this.paced(t, seeking(h) || unseen ? 0 : pace)) return;
        this.moves.delete(need.key);
        const { move, fallback } = moveOf(h, mv, sim);
        if (fallback) {
          this.fail(need.key, fallback);
          this.watch?.refused(h, fallback, this.tables.indexOf(t));
          return;
        }
        this.usedAhead(t, need.key);
        if (!asked) this.charted += 1;
        this.commit(t, withVillain(tallyRead(h, mv, need.street), move, sim));
      } else if (need.kind === "you" && !this.asks(t)) {
        const answer = this.adv.get(need.key);
        if (!answer || this.paced(t, unseen ? 0 : pace)) return;
        const played = this.playFor(t, h, answer, sim);
        if (!played) return;
        this.commit(t, played);
      } else return;
    }
  }

  /** Whether `ms` from the hand's last change have still to run; if so the pump comes back as they end. */
  private paced(t: Table, ms: number): boolean {
    const left = t.since + ms - this.now();
    if (left <= 0) return false;
    t.timer = setTimeout(() => {
      t.timer = null;
      this.pump();
    }, Math.ceil(left));
    return true;
  }

  private clearTimer(t: Table): void {
    if (t.timer !== null) clearTimeout(t.timer);
    t.timer = null;
  }

  /** Whether the table is waiting for you, your turn with its answer in hand, and since when (multitable.js:229-236).
   * True as it starts to. */
  private turn(t: Table, i: number, need: Need): boolean {
    const key = need.kind === "you" ? need.key : null;
    if (t.turnKey !== key) {
      t.turnKey = key;
      t.turnAt = this.now();
      t.waiting = null;
    }
    if (need.kind !== "you" || !this.adv.has(need.key) || !this.asks(t)) {
      t.waiting = null;
      return false;
    }
    if (t.waiting !== null) return false;
    t.waiting = t.readyAt = this.now();
    this.waits.push({ s: (t.waiting - t.turnAt) / 1000, street: need.street, table: i + 1 });
    if (this.waits.length > METRICS_KEEP) this.waits.shift();
    return true;
  }

  private wants(t: Table, i: number, need: Need, mode: SolveMode): Job[] {
    if (t.spent || (this.many && t.hand.result)) return [];
    const heldUp = need.kind === "deal" || (need.kind === "opp" && this.moves.has(need.key));
    const next = heldUp ? this.nextUp(t, mode) : need;
    if (next?.kind !== "you" && next?.kind !== "opp" && next?.kind !== "chart") return [];
    const inHand = next.kind === "you" ? this.adv.has(next.key) : this.moves.has(next.key);
    if (inHand || this.failed.has(next.key)) return [];
    return [{ need: next, table: i, est: this.estimate(t, next, mode), seeking: seeking(t.hand), since: this.firstWanted(next.key) }];
  }

  /** What a table held up only by the pace goes on to, with the card or the move it's about to show in hand. No guess is
   * left in that, so it's the table's own request, though it hasn't got there. Only where asking ahead runs: elsewhere a
   * table asks on arriving, as it always has. */
  private nextUp(t: Table, mode: SolveMode): Asked | null {
    if (!this.looksAhead) return null;
    return onward(t.hand, mode, { adv: this.adv, moves: this.moves, bad: this.failed });
  }

  private estimate(t: Table, need: Asked, mode: SolveMode): number {
    const held = need.state.board?.length === 6 && libFlop(this.held, need.state);
    return estimate(need.state, mode, t.solved, this.client?.transport?.kind ?? "worker", held);
  }

  private firstWanted(key: string): number {
    const since = this.seen.get(key) ?? this.now();
    this.seen.set(key, since);
    return since;
  }

  /** What's asked ahead for the tables waiting for you: nothing unless it runs here, and the page is on screen with this tab
   * shown (it's CPU for a move nobody is about to make). `real`: what the tables want, which it never doubles. */
  private aheads(real: readonly Job[], mode: SolveMode): Job[] {
    if (!this.looksAhead || !this.active || document.visibilityState !== "visible") return [];
    const waiting = this.tables.flatMap((t, table): Waiting[] => {
      const answer = this.asks(t) && this.adv.get(t.turnKey ?? "");
      return answer ? [{ table, hand: t.hand, answer }] : [];
    });
    return aheadJobs(waiting, {
      mode,
      focus: this.front.focus,
      habits: this.habits,
      real: new Set(real.map((j) => j.need.key)),
      adv: this.adv,
      moves: this.moves,
      bad: this.aheadBad,
      est: (table, need) => this.estimate(this.tables[table]!, need, mode),
      since: (key) => this.firstWanted(key),
    });
  }

  /** Re-checking runs here: it's on, the tables play Quick (never in Accurate), a re-check can be stopped at once for what
   * a table wants, as asking ahead needs, and the page is on screen with this tab shown. */
  private get recheckOn(): boolean {
    return (this.fixedRecheck ?? useSettings.getState().recheckFast ?? true) && this.mode !== "accurate" && this.stopCost === "cheap" && this.restarts === 0;
  }

  /** The re-check to ask, last of all (scheduler.ts RECHECK): the one in flight while it still waits; else, the first in
   * the backlog's order (recheck.ts recheckQueue) of the hands that have ended everywhere, where nothing is in flight, no
   * table has anything coming on its timer, and each table's hand is over or has waited for you RECHECK_IDLE s (else the
   * pump comes back as it has). `plan` sends it only with nothing else wanted. A hand still played isn't asked: Fast's
   * request would find its Quick street solves in the Advisor's cache and run them on, and its later streets would read
   * those. */
  private recheckJobs(mode: SolveMode): Job[] {
    clearTimeout(this.recheckTimer);
    if (!this.recheckOn || this.recheckPaused || mode === "accurate" || !this.active || document.visibilityState !== "visible" || !this.rechecks.length) return [];
    const playing = [...this.tables, ...this.spare].flatMap((t) => (t && !t.hand.result ? [t.hand] : []));
    const order = recheckQueue(this.rechecks.filter((x) => !playing.some((h) => h.n === x.n && sameDecision(h.decisions[x.k], x.d))));
    const f = this.flight?.job.recheck ? this.flight.job.need.key : null;
    const job = (go: Recheck): Job[] => {
      const table = Math.max(0, this.tables.indexOf(go.table));
      const est = estimate(go.state, "fast", new Set(), this.client?.transport?.kind ?? "worker");
      return [{ need: { kind: "you", key: go.key, state: go.state, street: go.street }, table, est, seeking: false, since: go.n, recheck: { rank: order.indexOf(go) } }];
    };
    if (f) {
      const flying = order.find((r) => r.key === f);
      return flying ? job(flying) : [];
    }
    if (this.flight || !order.length) return [];
    let left = 0;
    for (const t of this.tables) {
      if (t.timer !== null) return [];
      if (t.hand.result || t.spent) continue;
      // (a hand in play not waiting for you wants something first, or shows a failure)
      if (t.waiting === null) return [];
      left = Math.max(left, t.waiting + RECHECK_IDLE * 1000 - this.now());
    }
    if (left > 0) {
      this.recheckTimer = setTimeout(() => this.pump(), Math.ceil(left));
      return [];
    }
    return job(order[0]!);
  }

  /** What you did, for your likeliest lines next time. */
  private noteHabit(facing: boolean, action: string): void {
    if (!this.persist) return;
    this.habits = habit(this.habits, facing, action);
    saveHabits(this.habits);
  }

  /** A table has just taken what a look-ahead asked for. What that saved is the wait you'd have had: the seconds it took,
   * less those gone since the hand got here, as the table would have asked then, and those a pace covers anyway. And it's
   * a wait only if you were waiting: this table in front, and no other for you to get on with. */
  private usedAhead(t: Table, key: string): void {
    const s = this.aheadHeld.get(key);
    if (s === undefined) return;
    this.aheadHeld.delete(key);
    const yours = this.tables[this.front.focus] === t && this.tables.every((x) => x === t || x.waiting === null);
    const saved = yours ? Math.max(0, s - (this.now() - t.since) / 1000) : 0;
    this.meter = { ...this.meter, used: this.meter.used + 1, savedS: this.meter.savedS + saved };
  }

  /** A look-ahead's time onto the meter, once: as it settles, or as a table takes it up, when the rest of it is a wait like
   * any other. One that never reached the client cost nothing, and a preflop one is a chart read, which isn't on the meter
   * at all: a chain of them would read as solves hit. */
  private spend(fl: Flight): void {
    if (!fl.ahead) return;
    fl.ahead = false;
    if (fl.sent && fl.job.need.street !== "preflop") this.meter = { ...this.meter, spentS: this.meter.spentS + (this.now() - fl.at) / 1000 };
  }

  /** You've moved at the table: the first in the queue comes forward, and a pin is over (`refocus`). */
  private acted(): void {
    this.front = { ...this.front, next: true };
  }

  /** The ms left of the guard at the table in front: a press within it was meant for what was there before. A click or S
   * sets none, as you've looked; but an answer that's only now come in can still catch a press. */
  private guardLeft(guard = this.guard): number {
    const t = this.tables[this.front.focus];
    if (!this.many || !t || t.waiting === null) return 0;
    return Math.max(this.front.focusAt, t.readyAt) + guard - this.now();
  }

  /** The views are told as it ends, or a guarded button would go on saying it's disabled until the next event. */
  private watchGuard(): void {
    clearTimeout(this.guardTimer);
    const left = this.guardLeft();
    if (left > 0) this.guardTimer = setTimeout(() => this.pump(), Math.ceil(left));
  }

  /** A look-ahead in the air is looked at again as it runs past SHORT, as nothing else need come along by then. */
  private watchLate(): void {
    clearTimeout(this.lateTimer);
    const f = this.flight;
    const left = f?.job.ahead ? f.at + SHORT * 1000 - this.now() : 0;
    if (left > 0) this.lateTimer = setTimeout(() => this.pump(), Math.ceil(left));
  }

  /** The hand after a move or a card: settled, and counted, where that ended it (and kept, where you keep them all). */
  private commit(t: Table, h: PracticeHand): void {
    // a drill's preflop gone another way: dealt again, not counted (up to drillTries deals)
    if (offDrill(h)) {
      if (dealsLeft(h)) {
        this.dealt(t, redeal(h, this.seed(), this.opts));
      } else {
        t.error = dealsOut(h);
        t.spent = true;
      }
      return;
    }
    if (h.result || phaseOf(h).kind !== "over") {
      this.put(t, h);
      return;
    }
    const result = finish(h);
    this.put(t, { ...h, result });
    if (this.passed(t.hand)) {
      this.session = { ...this.session, passed: (this.session.passed ?? 0) + 1 };
      t.hunted += 1;
      return;
    }
    this.session = afterHand(this.session, h, result);
    t.stats = addHandToPot(t.stats, gradesOf(h), this.session.opts.preflopOnly ? null : result.net);
    // (as the hand ends, with its tally, so these are the decisions `stats` counts)
    t.sources = h.decisions.reduce((s, d) => (d.grade ? addSource(s, d.provenance?.source) : s), t.sources);
    t.lastHand = { n: h.n, seat: h.hero, result };
    t.finished = t.hand;
    this.endedAt = t;
    this.saveNow = true;
    if (useSettings.getState().keepHands) void this.keepHand(t.hand);
    this.watch?.ended(t.hand, this.session, this.tables.indexOf(t));
  }

  private put(t: Table, h: PracticeHand): void {
    t.hand = h;
    t.since = this.now();
  }

  /** A new hand on the table: what was known of the last goes with it. */
  private dealt(t: Table, h: PracticeHand): void {
    this.put(t, h);
    t.solved.clear();
  }

  /** The hand's next step, as `needOf` says it: only above one table is a move played for you drawn from a chart. */
  private needAt(h: PracticeHand, mode: SolveMode, sim?: Sim): Need {
    return needOf(h, mode, sim, this.many ? this.charts : undefined);
  }

  /** The index, into `lib`. Its size only says whether Instant flops can be dealt: a read that fails holds nothing, and
   * nor does one still out at INDEX_WAIT, which holds the tables no longer: it was slow, not gone, so its answer still
   * counts when it comes, and the next deals are Instant flops. */
  private readLib(): void {
    const run = (this.libRun += 1);
    this.libState = "loading";
    const settle = (index: unknown) => {
      if (run !== this.libRun) return;
      clearTimeout(wait);
      // (past `.then`'s rejection handler: a throw here would leave the tables on "loading" for good)
      try {
        this.lib = instantSpots(index);
      } catch {
        this.lib = [];
      }
      this.libState = this.lib.length ? "ok" : "failed";
      this.pump();
    };
    const wait = setTimeout(() => settle(null), INDEX_WAIT);
    void this.readIndex().then(settle, () => settle(null));
  }

  private deal(t: Table, reset = false): void {
    if (this.dealtOut) return;
    this.dealt(t, following(t.hand, this.seed(), this.opts, reset || (this.resetStacks && !this.many), this.session.dealt));
    if (!this.many) this.resetStacks = false;
    this.session = afterDeal(this.session);
    t.error = null;
  }

  /** Once a hand's flop is out the client is told, once for each table's flop: the worker fetches the library's files its
   * answers read ahead, so an answer the library holds needs no request of its own (index.html:1136-1145). A client sees
   * that it reaches each worker it starts (worker-transport.ts), so a new client is the only one to tell again, but it
   * keeps only the flop last told: above one table a new worker fetches that one ahead and the others as they're asked,
   * which costs a little time and nothing else. */
  private tell(t: Table): void {
    const h = t.hand;
    // (a read's answers are solved: the library's files would go unread)
    if (h.shown < 3 || h.exploit) return;
    const flop: AdvisorState = { ...stateFor(h), board: h.board.slice(0, 3).join(""), flop: [], turn: [], river: [] };
    const k = JSON.stringify(flop);
    if (k === t.told) return;
    t.told = k;
    this.client?.prefetch?.(flop);
  }

  // ---- the one flight

  private launch(job: Job, mode: SolveMode): void {
    const fl: Flight = { job, mode: job.recheck ? "fast" : mode, at: this.now(), ac: new AbortController(), stopping: false, sent: false, ahead: !!job.ahead, promoted: false };
    this.flight = fl;
    void this.ask(fl);
  }

  private async ask(fl: Flight): Promise<void> {
    const { need } = fl.job;
    const { mode } = fl;
    const { signal } = fl.ac;
    let r: SolveResult | SolveResult<PlayMove>;
    try {
      const client = await this.solver!();
      if (this.flight !== fl) return;
      // (stopped before anything was sent)
      if (signal.aborted) throw new SolverError("cancelled", "cancelled");
      const fresh = client !== this.client;
      this.useClient(client);
      // (walked from the last client's answers, which have just gone, and this one may not take back a wrong guess)
      if (fl.ahead && fresh) throw new SolverError("cancelled", "cancelled");
      fl.sent = true;
      if (fl.ahead && need.street !== "preflop") {
        this.meter = { ...this.meter, asked: this.meter.asked + 1 };
        this.emit();
      }
      r = need.kind !== "chart" && need.play ? await client.play(need.state, need.play, { mode, signal }) : await client.solve({ state: need.state, mode, signal });
      if (need.kind === "you" && need.pf && !r.data.error) {
        const held: HeldAnswer = { ...(r as SolveResult), pf: await this.askPf(client, need.pf, mode, signal, !!need.pfRun) };
        r = held;
      }
    } catch (e) {
      this.lost(fl, e);
      return;
    }
    this.took(fl, r);
  }

  /** The stored preflop solve's node, held with the chart's answer it grades beside. It's read, never run: a request with
   * no `run` can't start a solve (Advisor._study_pf). Anything but our own stop leaves the chart's grade, with why. */
  private async askPf(client: RoomClient, state: AdvisorState, mode: SolveMode, signal: AbortSignal, run: boolean): Promise<PfAsked> {
    try {
      const r = await client.solve({ state, mode, signal, untimed: true });
      // (only a game no stored solve is of, `run` (flow.ts pfRun): a stored one that won't read says why, as ever)
      if (!run || !pfNeedsSolve(r.data)) return r;
      // (a game no stored solve is of, which the session chose to grade by one: solved in this browser beside the table,
      // the charts grading until it's done; never waited for here)
      return await (await this.demandFor(client)).nodeOrStart(state);
    } catch (e) {
      if (signal.aborted) throw e;
      return { failed: message(e) };
    }
  }

  /** The session's solves on demand for this client (grading/pfDemand.ts, loaded the first time one is needed). */
  private demandFor(client: RoomClient): Promise<PfDemand> {
    if (this.pfDemand?.client !== client) {
      this.pfDemand?.ctl.abort();
      const ctl = new AbortController();
      const d = import("@/grading/pfDemand").then(
        ({ PfDemand }) =>
          new PfDemand((st) => client.solve({ state: st, mode: "fast", signal: ctl.signal, untimed: true }), {
            budgetS: Infinity,
            maxEstimateS: PRACTICE_PF_MAX_S,
            chunkS: PRACTICE_PF_CHUNK,
            signal: ctl.signal,
            onStatus: (s) => {
              if (this.pfDemand?.ctl !== ctl) return;
              this.pfStatus = s;
              this.redraw();
            },
          }),
      );
      this.pfDemand = { client, ctl, d };
    }
    return this.pfDemand.d;
  }

  /** The snapshot drawn again with nothing of the session's changed (a background solve's progress). */
  private redraw(): void {
    this.snap = this.build();
    for (const fn of this.listeners) fn();
  }

  /** A new client starts from nothing: what the last one's answers were keyed to has gone with it. */
  private useClient(client: RoomClient): void {
    if (client === this.client) return;
    this.client = client;
    this.recheckPaused = false;
    this.adv.clear();
    this.moves.clear();
    this.failed.clear();
    this.charts.clear();
    this.aheadBad.clear();
    this.aheadHeld.clear();
    for (const t of this.tables) {
      t.solved.clear();
      t.told = "";
      this.tell(t);
    }
    for (const t of this.spare) t?.solved.clear();
    this.emit();
  }

  /** An answer into the caches the tables read: a stop that came too late leaves a whole answer, which is kept too.
   * An `{error}` is a failure, never cached, and from a request we'd stopped not even that (see `lost`). */
  private took(fl: Flight, r: SolveResult | SolveResult<PlayMove>): void {
    if (r.data.cancelled) return this.lost(fl, new SolverError("cancelled", "cancelled"));
    if (this.flight !== fl) return;
    this.flight = null;
    this.unasked.clear();
    if (fl.job.recheck) {
      this.recheckTook(fl, r as SolveResult);
      return this.pump();
    }
    // (the solver answers: re-checks a failure to reach it paused go on)
    this.recheckPaused = false;
    const { need, table } = fl.job;
    const s = (this.now() - fl.at) / 1000;
    const ahead = fl.ahead;
    this.spend(fl);
    this.seen.delete(need.key);
    if (need.kind === "chart") {
      // (held as null only if it was drawn for and isn't one: a rule fallback is no chart, and an error from a request
      // we'd stopped says nothing)
      if (!r.data.error || !fl.stopping) this.chart(need.ck, isChart(r.data) && chartLike(r.provenance.source) ? (r as SolveResult) : null);
    } else if (r.data.error) {
      if (!fl.stopping) this.miss(fl.job, r.data.error);
    } else {
      if (need.kind === "opp") {
        this.moves.set(need.key, r as SolveResult<PlayMove>);
        trim(this.moves);
      } else {
        this.adv.set(need.key, r);
        trim(this.adv);
      }
      if ((ahead || fl.promoted) && need.street !== "preflop") {
        this.aheadHeld.set(need.key, s);
        trim(this.aheadHeld);
      } else this.aheadHeld.delete(need.key);
      this.tables[table]?.solved.add(streetKey(need.state, fl.mode));
      this.solves.push({ s, est: fl.job.est, kind: need.kind, street: need.street, ...(ahead ? { ahead: true as const } : {}) });
      if (this.solves.length > METRICS_KEEP) this.solves.shift();
    }
    this.pump();
  }

  /** A request rejected: a failure, by key, so it marks only a table still at that spot. A cancel stores nothing, nor
   * does a worker ended for not answering a stop, which is counted: what's still needed is asked again of a new one.
   * Nor does anything else from a request we'd stopped, as an HTTP solve runs on past its stop and can end in a 500:
   * nobody was waiting on that one, and a spot wanted again is asked again. */
  private lost(fl: Flight, e: unknown): void {
    if (this.flight !== fl) return;
    this.flight = null;
    this.spend(fl);
    const { key } = fl.job.need;
    this.seen.delete(key);
    const kind = e instanceof SolverError ? e.kind : null;
    const give = (why: string) => this.miss(fl.job, why);
    if (kind === "stuck") this.restarts += 1;
    // (the new worker holds none of those solves, and `useClient` won't say so: it's the same client. Where a stop is what
    // ends a worker, that's any stop of a request sent, and as nothing's wrong it isn't a restart)
    if (kind === "stuck" || (kind === "cancelled" && fl.stopping && fl.sent && this.stopCost === "kills")) for (const t of [...this.tables, ...this.spare]) t?.solved.clear();
    if (fl.job.recheck) {
      this.recheckLost(fl, e, kind);
      return this.pump();
    }
    if (!fl.stopping) {
      if (kind !== "cancelled" && kind !== "stuck") {
        give(message(e));
      } else {
        // (no stop of ours, a client gone, say: asked again, but a spot that's cancelled twice says so, or it goes round
        // for ever; tables with spots of their own would take turns at it, so it's every key since the last answer)
        if (this.unasked.has(key)) give("Stopped.");
        this.unasked.add(key);
      }
    }
    this.pump();
  }

  // ---- re-checks at Fast (recheck.ts)

  /** A re-check's answer: Fast's grade for every decision waiting on it, or, an error, each marked failed (but from a
   * request we'd stopped, which waits and goes again). A stop that came too late leaves a whole answer, which counts. It
   * goes into the answers held too, so a retry at Fast of the spot (review/retry.ts, `retryClient`) has it at once. */
  private recheckTook(fl: Flight, r: SolveResult): void {
    const { key, state } = fl.job.need;
    const waiting = this.rechecks.filter((x) => x.key === key);
    if (r.data.error) {
      if (!fl.stopping) for (const x of waiting) this.recheckGone(x, r.data.error);
      return;
    }
    this.adv.set(adviceKey("fast", state), r);
    trim(this.adv);
    for (const x of waiting) this.recheckApply(x, r.data, r.provenance);
  }

  /** A re-check rejected. Our own stop leaves it waiting, to go again once the solver is free. A solver that couldn't be
   * reached, didn't start or stopped answering says nothing of the spot: it waits too, and every re-check is paused until
   * a table's request has an answer, or the whole backlog would be marked in a moment (a worker ended for not answering
   * is a restart, which turns re-checks off anyway). Any other failure is the spot's, and marks it; a cancel nobody here
   * made is asked again, and a second marks it, or it would go round for ever. */
  private recheckLost(fl: Flight, e: unknown, kind: string | null): void {
    if (fl.stopping) return;
    if (kind === "unreachable" || kind === "boot-failed" || kind === "stuck") {
      this.recheckPaused = true;
      return;
    }
    const waiting = this.rechecks.filter((x) => x.key === fl.job.need.key);
    for (const x of waiting) {
      if (kind !== "cancelled") this.recheckGone(x, message(e));
      else if ((x.cancels += 1) >= 2) this.recheckGone(x, "Stopped twice.");
    }
  }

  /** Every table that holds a decision with `now` in its place: its hand at any table, in play or set aside (the finished
   * copy too), and the table's last decision, with `range` where that's said. Whether its hand has ended: no table holds it
   * unfinished, so its tallies have counted it. */
  private recheckSwap(x: Recheck, now: Decision, range?: RangeAt | null): boolean {
    let open = false;
    const swap = (h: PracticeHand | null): PracticeHand | null =>
      h && h.n === x.n && sameDecision(h.decisions[x.k], x.d) ? { ...h, decisions: h.decisions.map((d, i) => (i === x.k ? now : d)) } : h;
    for (const t of [...this.tables, ...this.spare]) {
      if (!t) continue;
      const same = t.finished === t.hand;
      t.hand = swap(t.hand)!;
      t.finished = same ? t.hand : swap(t.finished);
      if (t.hand.n === x.n && !t.hand.result) open = true;
      if (sameDecision(t.last, x.d)) {
        t.last = now;
        if (range !== undefined) t.lastRange = range;
      }
    }
    return !open;
  }

  /** Fast's answer for a decision graded at Quick: your move graded again against it (recheck.ts regraded), and that
   * grade everywhere Quick's was, every total it went into moved over (session.ts afterRecheck; the table's tallies once
   * its hand has ended), and the kept mistake with it. Where Fast's answer can't grade your move it's marked, not asked
   * again. */
  private recheckApply(x: Recheck, res: AdvisorResponse, provenance: Provenance | null): void {
    const out = regraded(x.at, x.d, res, provenance);
    if ("why" in out) return this.recheckGone(x, out.why);
    this.rechecks = this.rechecks.filter((y) => y !== x);
    const now = out.decision;
    const s0 = this.session;
    const i = s0.review.findIndex((e) => e.n === x.n + 1 && sameDecision(e.d, x.d));
    const place = x.place ?? (i >= 0 ? s0.score.n - (s0.review.length - 1 - i) : undefined);
    const ended = this.recheckSwap(x, now, rangeAt(x.at, res, provenance));
    this.session = afterRecheck(s0, x.at, x.d, now, { place, ended });
    if (ended) {
      const t = x.table;
      const was = { ...x.d.grade!, source: x.d.provenance?.source };
      t.stats = regradePot(t.stats, was, { ...now.grade!, source: now.provenance?.source });
      const less = dropSource(t.sources, x.d.provenance?.source);
      if (less) t.sources = addSource(less, now.provenance?.source);
    }
    this.saveNow = true;
    if (this.persist) this.recheckMistake(x.at, x.d, now);
  }

  /** The re-check couldn't grade the decision: marked with why, so the page can say so, and never asked again. */
  private recheckGone(x: Recheck, why: string): void {
    this.rechecks = this.rechecks.filter((y) => y !== x);
    const failed: Decision = { ...x.d, recheckFailed: why };
    this.recheckSwap(x, failed);
    this.session = afterRecheckFailed(this.session, x.at, x.d, failed);
    this.saveNow = true;
  }

  /** The review queue after a re-check: a miss still a miss has Fast's grade, answer and request; a grade that's now a miss
   * is kept as any miss is; a miss that's now Best or Correct is taken back from the record it went into, found as
   * keepMistake found it (by id, else by spot): gone where it was its only miss, else the record as it was before it
   * (data/mistakes.ts takeBackMiss). Nothing's lost at the table if the browser refuses it. */
  private recheckMistake(at: PracticeHand, was: Decision, now: Decision): void {
    const stamp = Date.now();
    const fresh = handMistake(this.session.id, at, now, stamp);
    const old = handMistake(this.session.id, at, was, stamp);
    if (fresh) void keepMistake(fresh, old ? recheckedMiss : missedAgain, spotKey).catch(() => {});
    else if (old) void takeBackMiss(old, spotKey).catch(() => {});
  }

  /** What a request that failed leaves. A look-ahead's is for `walk` alone: it marks no table and nobody was waiting on it.
   * A chart's marks no table either, as its seats are asked one by one. Any other marks its key. */
  private miss(job: Job, why: string): void {
    const { need } = job;
    if (job.ahead) noteBad(this.aheadBad, need.key);
    else if (need.kind === "chart") this.chart(need.ck, null);
    else this.fail(need.key, why);
  }

  private fail(key: string, why: string): void {
    this.failed.set(key, why);
    trim(this.failed);
  }

  private chart(ck: string, answer: SolveResult | null): void {
    this.charts.set(ck, answer);
    trim(this.charts);
  }

  private stopFlight(): void {
    const f = this.flight;
    if (!f || f.stopping) return;
    f.stopping = true;
    f.ac.abort();
    this.stops += 1;
  }

  // ---- what a view sees

  private get many(): boolean {
    return this.tables.length > 1;
  }

  /** `maxHands` have been dealt: what's left is to finish them. */
  private get dealtOut(): boolean {
    return this.session.dealt >= this.maxHands;
  }

  /** What a stop costs on the client in use; until there is one it can't be said to be cheap. */
  private get stopCost(): StopCost {
    return this.client?.stopCost?.() ?? "kills";
  }

  private get askAhead(): boolean {
    return this.fixedAhead ?? useSettings.getState().askAhead ?? ASK_AHEAD;
  }

  /** Asking ahead runs here: it's on, a wrong guess can be stopped, as it would otherwise block your real request, and no
   * stop has ended a worker. */
  private get looksAhead(): boolean {
    return this.askAhead && this.stopCost === "cheap" && this.restarts === 0;
  }

  private get ended(): RoomSnapshot["ended"] {
    const table = this.endedAt ? this.tables.indexOf(this.endedAt) : -1;
    const hand = this.tables[table]?.finished;
    return hand ? { table, hand } : null;
  }

  private get waiters(): Waiter[] {
    return this.tables.map((t) => ({ since: t.waiting, over: !!t.hand.result }));
  }

  private get opts(): SessionOptions {
    return this.optsAt(this.tables.length);
  }

  /** The spots of this session's game. */
  private get held(): FlopSpot[] {
    const { players, stack, opts } = this.session;
    return heldSpots(this.lib ?? [], { players, stack, ante: opts.ante, straddle: opts.straddle, rake: opts.rake, sizes: opts.sizes });
  }

  /** Why Instant flops can't be dealt now. Before the index settles it can, so the hands dealt wait for it. */
  private get flopsOff(): FlopsOff | null {
    if (anyHandOnly(this.session.opts)) return "preflop";
    if (this.libState === "failed") return "failed";
    return this.lib && !this.held.length ? "game" : null;
  }

  private get flops(): RoomFlops {
    const { players, stack, opts } = this.session;
    const own = [opts.rake > 0 ? "a rake" : "", opts.sizes && Object.keys(opts.sizes).length ? "your own sizes" : ""].filter(Boolean);
    const game = gameWords({ players, stack, ante: opts.ante, straddle: opts.straddle });
    return { off: this.flopsOff, holds: gamesHeld(this.lib ?? []), game: own.length ? `${game} with ${own.join(" and ")}` : game };
  }

  /** What a hand is dealt by at `n` tables. At one, the session's own setup; above it, Spots (an exploit session has its pot) and Seat, no chips carried
   * and no board or hand filter (Spots has none).
   * Settings are read here, at the deal, not fed in by the page: a session read back deals a lost hand the moment they load,
   * before anything has rendered with them. */
  private optsAt(n: number): SessionOptions {
    const o = this.session.opts;
    if (n === 1) return o;
    const set = useSettings.getState();
    // (an exploit session stays in its pot: only there can every decision be best-responded to, exploit.ts)
    const spot = o.exploit ? (o.pot ?? "any") : spotOf(this.fixedSpot ?? set.practiceSpot, anyHandOnly(o), this.flopsOff === null);
    return { ...o, seat: this.fixedSeat ?? seatOf(set.practiceSeat, this.session.players, spot), pot: spot === "any" ? null : spot, carry: false, board: null, hand: null };
  }

  /** As the classic trainer, a Fast setting plays Quick's budgets after the flop (index.html budgetsFor). */
  private get mode(): SolveMode {
    return this.fixedMode ?? (useSettings.getState().mode === "accurate" ? "accurate" : "quick");
  }

  private seed(): number {
    return this.seedOf(this.deals++);
  }

  private build(): RoomSnapshot {
    const mode = this.mode;
    const tables = this.tables.map((t): RoomTable => {
      const need = this.needAt(t.hand, mode);
      const asked = need.kind === "you" || need.kind === "opp" ? need : null;
      return {
        hand: t.hand,
        answer: asked?.kind === "you" && this.asks(t) ? (this.adv.get(asked.key) ?? null) : null,
        failed: asked ? (this.failed.get(asked.key) ?? null) : null,
        error: t.error,
        last: t.last,
        lastRange: t.lastRange,
        turnKey: asked?.kind === "you" ? asked.key : null,
        spent: t.spent,
        stats: t.stats,
        sources: t.sources,
        lastHand: t.lastHand,
        passing: !!this.session.opts.close && !acted(t.hand) && t.asks !== placeOf(t.hand) && t.hunted < HUNT_MAX && !t.spent && !t.error && !(asked && this.failed.has(asked.key)),
        stalled: this.passed(t.hand) && t.hunted >= HUNT_MAX,
      };
    });
    return {
      session: this.session,
      tables,
      kept: this.kept,
      restarts: this.restarts,
      focus: this.front.focus,
      queue: queue(this.waiters),
      guarded: this.guardLeft() > 0,
      ended: this.ended,
      stopCost: this.client ? this.stopCost : null,
      flops: this.flops,
      ahead: { on: this.askAhead, meter: this.meter },
      recheck: { on: this.recheckOn, left: this.rechecks.length, ...(this.session.rechecked ?? NONE_RECHECKED), ...(this.recheckPaused ? { paused: true as const } : {}) },
      keptRead: this.keptRead,
      holding: this.holding,
      underWay: this.keptRead === "waiting" || this.session.hands > 0 || this.tables.some((t) => acted(t.hand)),
      pending: !!this.pending,
      pfSolve: this.pfStatus,
      clock: this.session.opts.clock ? { limit: this.session.opts.clock, running: this.timed !== null, halted: this.ranOut >= CLOCK_HALT } : null,
    };
  }

  /** How the waits went, per decision (multitable.js:838-844). `last`: the waits and solves wanted. */
  metrics(last = 200): RoomMetrics {
    const w = this.waits.map((x) => x.s).sort((a, b) => a - b);
    return {
      decisions: w.length,
      median: w.length ? Math.round(w[Math.floor(w.length / 2)]! * 100) / 100 : null,
      stops: this.stops,
      charted: this.charted,
      charts: this.charts.size,
      waits: this.waits.slice(-last),
      solves: this.solves.slice(-last),
    };
  }

  private emit(): void {
    this.record();
    this.save();
    this.snap = this.build();
    for (const fn of this.listeners) fn();
  }

  /** The session for History, as a decision is graded or a hand ends (a deal moves `dealt` alone, which no record
   * holds: nothing to write, and `endedAt` stays at your last move). */
  private record(): void {
    const s = this.session;
    const w = this.wrote;
    if (!this.persist || (w && w.id === s.id && w.hands === s.hands && w.score === s.score && w.mixes === s.mixes && w.timeouts === s.timeouts)) return;
    this.wrote = s;
    if (s.hands || s.score.n || s.mixes || s.timeouts) void putSession(toRecord(s, s.tables)).catch(() => {});
  }

  /** The doc as things stand: above one table only. */
  private doc(): KeptTables {
    const place = (t: Table | undefined): KeptTable | null => (t ? { hand: t.hand, stats: t.stats, sources: t.sources, last: t.last, lastHand: t.lastHand } : null);
    return {
      v: 1,
      n: this.tables.length as KeptTables["n"],
      focus: this.front.focus,
      session: this.session,
      tables: Array.from({ length: MAX_TABLES }, (_, i) => place(this.tables[i] ?? this.spare[i])),
    };
  }

  /** The doc into this browser where it's changed: at once after a decision, a hand's end, a change of tables or a New
   * session, otherwise at most twice a second, as a drill's deals flash by (multitable.js:63-72, though a save waiting
   * here isn't put off by the next change, so a stream of them can't starve it). At one table nothing is kept, and only
   * `clearDoc` clears what's there: nothing else is a reason to touch a doc this Room couldn't read. No tables are written
   * while the read hasn't answered: they'd go over a session nobody has seen. A write the browser refuses leaves `saved`
   * unsaid, unless a later one has claimed it, so the next save tries again, and the first to land over a doc read too late
   * is what the page then says. Two tabs: the last to write wins. */
  private save(force = this.saveNow): void {
    if (!this.persist || !this.live || this.holding) return;
    const doc = this.many ? this.doc() : null;
    if (doc && this.keptRead === "waiting") return;
    const changed = doc ? !sameKept(doc, this.saved) : this.clearDoc && this.saved !== null;
    const left = this.savedAt + SAVE_EVERY - this.now();
    if (changed && !force && left > 0) {
      this.saveTimer ??= setTimeout(() => this.save(true), Math.ceil(left));
      return;
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.saveNow = false;
    if (!changed) return;
    this.saved = doc;
    this.savedAt = this.now();
    void kvSet(KEPT_KEY, doc).then(
      () => {
        if (this.keptRead !== "passed") return;
        this.keptRead = "replaced";
        this.emit();
      },
      () => {
        if (this.saved === doc) this.saved = undefined;
      },
    );
  }
}
