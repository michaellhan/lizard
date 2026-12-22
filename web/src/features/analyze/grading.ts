// Your imported decisions graded against the Advisor's answer for your hand, as the classic analyzer does it
// (solver/gto/static/session.js classify / processItem, index.html payload / gradeWith / gradedMove / jamOffTree), at
// five scopes. Two solve nothing: preflop, and flops from the precomputed library ("library_only": a flop the library
// doesn't hold is skipped, never solved). Two reach every street: Quick triage ("triage": what's in hand first, else a
// Quick solve; each read says how far to trust it, and triage.ts checks the doubtful ones at Fast), Fast and Accurate. The betting
// rules and equity guesses are never graded against, at any scope. The grade is Lizard's one scale (grading/grade.ts): by
// EV where the answer has EVs for every action, by frequency where it hasn't (the charts; a read at once).
// Preflop at every scope: in a game the preflop solve is stored for, by EV against that solve wherever it holds the spot
// (the file Practice reads, read and never run), under its own label; anywhere else against the charts, by frequency, with
// `pfWhy` saying why. A hand played in Practice is read by the table's own rule (pfGrade.ts pfReadAt), so one decision
// has one grade. A site's hand is rarely at a stored game's stacks: each of its decisions is read against the stored game
// nearest your stack and those of the seats in the pot with you, where each is within PF_DEPTH_TOL of its depth and the
// seats still to act aren't too far from it (pfDepthAt, measured in docs/ACCURACY.md sections 18.12 and 50), and the
// decision's note names that game and whose stacks it takes as others; past it the hand's own game is solved in this
// browser, at the table its first folds leave (grading/pfTable.ts), or the charts grade it, and `pfWhy` says why. Any other
// game is asked what it always was.
import type { DecisionRecord, HandRecord } from "@/data/db";
import { PRACTICE_SITE } from "@/data/hands";
import { lineSizes, needsOwn, ownSizesWords, treeOf } from "@/grading/pfLineSizes";
import { planGames, type KeptGame, type PfNeed, type PlannedGame } from "@/grading/pfPlan";
import { leftNote, requestAt, tableLeft } from "@/grading/pfTable";
import { pfPlayed, pfReadAt, type PfAsked, type PfSpot } from "@/features/practice/pfGrade";
import { PF_ICM_PRESETS, PF_ICM_WORDS, pfIcmStage } from "@/features/practice/pfIcmStored";
import { pfBlocked, PF_SOLVE_FIRST, PF_SOLVE_MAX } from "@/features/practice/practice";
import { tournamentRequest } from "@/features/tournaments/tournament";
import { icmDemandRefusal } from "@/features/tournaments/pfIcmOnDemand";
import { depthsWords, nearestOf, PF_ANTE_TOL, PF_DEPTHS, PF_DEPTHS_WORDS, pfForcedOf, pfGradeDepths, pfGradeSizes, pfStoredAnte, type PfForced } from "@/solver/pfStored";
import { gradeAnswer, type AnswerBasis, type Grade, type Verdict } from "@/grading/grade";
import { basisOf } from "@/grading/basis";
import { versionOf } from "@/grading/version";
import { importHand, type ReplayedHand } from "@/hh/replay";
import { simulate, type Lines, type Move, type Street } from "@/poker/table";
import type { AdvisorActionStat, AdvisorResponse, AdvisorState } from "@/solver/protocol";
import { describe as describeProvenance, offText } from "@/solver/provenance";
import { SolverError, type Provenance, type ResultSource } from "@/solver/types";
import { heroDecisions, potType, preflopRaises, preflopSituation, STREETS } from "./analyze";

const NEED: Record<Street, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };
const EPS = 1e-9;
const r2 = (x: number) => Math.round(x * 100) / 100;
const fmt = (x: number) => String(r2(x));
const AGGRESSIVE: ReadonlySet<string> = new Set(["bet", "raise", "all-in"]);

export type GradeScope = "preflop" | "library" | "triage" | "all" | "accurate";
export const SCOPES: Record<GradeScope, string> = {
  preflop: "Preflop only",
  library: "Preflop and stored flops (instant)",
  triage: "Every street, Quick reads, doubtful ones checked at Fast (recommended)",
  all: "Every street, Fast solves (slower)",
  accurate: "Every street, Accurate solves (slowest)",
};
/** The streets each scope grades. */
const SCOPE_STREETS: Record<GradeScope, readonly Street[]> = { preflop: ["preflop"], library: ["preflop", "flop"], triage: STREETS, all: STREETS, accurate: STREETS };
/** The answers a grade may stand on: without a solve the charts and the library, with one a stored turn, a read at
 * once or the solve too. Never the betting rules or an equity guess. */
const NOTHING_SOLVED: readonly ResultSource[] = ["charts", "limped-solve", "push-fold", "library", "preflop-solve"];
const SOLVING: readonly ResultSource[] = [...NOTHING_SOLVED, "library-turn", "instant", "live"];
const GRADED_SOURCES: Record<GradeScope, readonly ResultSource[]> = { preflop: NOTHING_SOLVED, library: NOTHING_SOLVED, triage: SOLVING, all: SOLVING, accurate: SOLVING };

export type DecisionVerdict = Verdict | "Not graded";

/** The decisions of yours in a hand a scope grades: the street and the action's index there. `playedFor`, `revealed`: the
 * record's, as a move Practice played for you is no decision of yours to grade, nor is one you made having seen the answer. */
export const decisionsIn = (r: Pick<ReplayedHand, "lines" | "hand">, scope: GradeScope, playedFor?: HandRecord["playedFor"], revealed?: HandRecord["revealed"]) =>
  heroDecisions(r).filter((d) => SCOPE_STREETS[scope].includes(d.street) && d.street !== playedFor && !revealed?.includes(`${d.street}|${d.i}`));

export const decisionId = (handId: string, street: Street, i: number) => `${handId}|${street}|${i}`;

/** The lines up to one of your decisions: the streets before it, its own actions before it. */
function linesBefore(r: ReplayedHand, street: Street, i: number): Lines {
  const k = STREETS.indexOf(street);
  const at = (s: Street) => (STREETS.indexOf(s) < k ? r.lines[s] : s === street ? r.lines[s].slice(0, i) : []);
  return { preflop: at("preflop"), flop: at("flop"), turn: at("turn"), river: at("river") };
}

/** The pot at one of your decisions, bb, from the hand alone: what's said where the answer gave none. */
export const potBefore = (r: ReplayedHand, street: Street, i: number) => r2(simulate(r.setup, linesBefore(r, street, i), NEED[street]).pot);

/** The Advisor's request at one of your decisions, as the classic page sends it (payload()): your seat, cards and
 * stack, every seat's own stack where they differ, the ante and the straddle, the actions before it; what the scope
 * adds (session.js processItem): a flop that asks the library only, or "triage". `kept`: what a Practice hand's record
 * holds beyond its history. Its rake goes with the question: a history shows an amount, not the percentage and cap, so
 * only a hand played here can say. */
export function adviceStateAt(r: ReplayedHand, street: Street, i: number, scope: GradeScope = "library", kept?: HandRecord["setup"]): AdvisorState {
  const h = r.hand;
  const lines = linesBefore(r, street, i);
  const conv = (ms: readonly Move[]) =>
    ms.map((m) =>
      m.action === "bet" ? { pos: m.pos, action: "bet", amount: m.to } : m.action === "raise" ? { pos: m.pos, action: "raise", to: m.to } : { pos: m.pos, action: m.action },
    );
  const stacks = r.setup.stacks;
  const own = stacks[h.hero] ?? h.stack;
  const unequal = Object.values(stacks).some((v) => Math.abs(v - own) > EPS);
  return {
    players: h.players,
    hero: h.hero,
    hole: h.hole.join(""),
    board: h.board.slice(0, NEED[street]).join(""),
    stack: own,
    ...(unequal ? { stacks: { ...stacks } } : {}),
    ...(h.ante > 0 ? { ante: h.ante } : {}),
    ...(h.straddle ? { straddle: true } : {}),
    ...(kept?.rake ? { rake: Math.round(kept.rake * 10) / 1000, ...(kept.rakeCap ? { rake_cap: kept.rakeCap } : {}) } : {}),
    // (a Practice hand in prize equity: its prizes, as Practice asked its answers)
    ...(kept?.tournament ? tournamentRequest(kept.tournament, h.players) : {}),
    preflop: conv(lines.preflop),
    flop: conv(lines.flop),
    turn: conv(lines.turn),
    river: conv(lines.river),
    ...(scope === "triage" ? { triage: true } : scope !== "all" && scope !== "accurate" && street === "flop" ? { library_only: true } : {}),
  };
}

/** The move your action is graded as: an all-in that puts in no more than anyone left can match (a stack that
 * doesn't cover the call, or nobody else with chips behind the bet) is a call, or a check, as the answers list it. */
export function gradedMove(r: ReplayedHand, street: Street, i: number): Move {
  const m = r.lines[street][i]!;
  if (m.action !== "all-in") return m;
  const sim = simulate(r.setup, linesBefore(r, street, i), NEED[street]);
  const info = sim.cur;
  if (!info) return m;
  const left = (q: string) => (r.setup.stacks[q] ?? 0) - (sim.invested[q] ?? 0);
  const cover = Math.max(0, ...[...sim.active].filter((q) => q !== m.pos).map(left));
  if (Math.min(left(m.pos), cover) > info.curBet + EPS) return m;
  return { pos: m.pos, action: info.curBet - (info.bets[m.pos] ?? 0) > EPS ? "call" : "check" };
}

/** What you did, in words ("raise to 2.5", "bet 1.8"). */
export const moveLabel = (m: Move) => (m.action === "bet" ? `bet ${fmt(m.to ?? 0)}` : m.action === "raise" ? `raise to ${fmt(m.to ?? 0)}` : m.action);

/** The decision's situation: preflop, as the classic analyzer names it ("RFI", "vs 3bet"); after the flop, the pot,
 * your position and what you face ("SRP · IP · checked to"). */
export function situationAt(
  r: ReplayedHand,
  street: Street,
  i: number,
): { situation: string; potType: string; facing: boolean; ip?: boolean; multi?: boolean } {
  const hero = r.hand.hero;
  const before = linesBefore(r, street, i);
  const sim = simulate(r.setup, before, NEED[street]);
  const info = sim.cur;
  const facing = !!info && info.curBet - (info.bets[hero] ?? 0) > EPS;
  const pre = simulate(r.setup, { ...r.lines, flop: [], turn: [], river: [] }, 0);
  const pt = potType(pre.streets.preflop?.nRaises ?? 0);
  if (street === "preflop") return { situation: preflopSituation(before.preflop, hero), potType: pt, facing };
  const live = (info?.order ?? []).filter((p) => sim.active.has(p));
  const ip = live.at(-1) === hero;
  const multi = live.length > 2;
  return { situation: `${multi ? "Multiway" : pt} · ${ip ? "IP" : "OOP"} · ${facing ? "facing bet" : ip ? "checked to" : "first to act"}`, potType: pt, facing, ip, multi };
}

/** Why the ranges behind an answer aren't all the solve's: provenance.ts offText, said here as it always was. */
export { offText };

/** Your role after the flop: the last preflop raiser, a caller of it, or a limped pot. */
export function roleOf(r: ReplayedHand): "PFR" | "caller" | "limped" {
  const { raises } = preflopRaises(r.lines.preflop);
  const pfr = raises.at(-1);
  return pfr === r.hand.hero ? "PFR" : pfr ? "caller" : "limped";
}

const isRaise = (a: AdvisorActionStat) => /^(bet|raise)/.test(a.action) && typeof a.amount_bb === "number";

/** Your move among the answer's actions (index.html gradeWith): the same action; a bet or raise as the nearest of
 * the answer's sizes (after the flop the all-in counts as one); preflop, a move the chart leaves out (an open-limp,
 * the small blind completing) as played 0%, a jam it doesn't list as its raise. `actions` is the answer's, with such
 * a 0% move added at the end; `note` says when your move was graded as another. null where it isn't in the answer. */
export function matchMove(res: AdvisorResponse, m: Move): { actions: AdvisorActionStat[]; index: number; note?: string } | null {
  const acts = Array.isArray(res.actions) ? res.actions : [];
  const pre = res.street === "preflop";
  const at = (a: AdvisorActionStat | undefined, note?: string) => (a ? { actions: acts, index: acts.indexOf(a), ...(note ? { note } : {}) } : null);
  const zero = (action: string) => ({ actions: [...acts, { action, freq: 0 }], index: acts.length });
  if (m.action === "fold" || m.action === "check" || m.action === "call" || m.action === "all-in") {
    const same = acts.find((a) => a.action === m.action);
    if (same) return at(same);
    if (!pre) return null;
    const raises = acts.filter(isRaise);
    if (m.action === "all-in" && raises.length) return at(raises.reduce((b, a) => (a.amount_bb! > b.amount_bb! ? a : b)), "your all-in, graded as the chart's raise");
    return zero(m.action);
  }
  const to = m.to ?? 0;
  const agg = acts.filter((a) => isRaise(a) || (!pre && a.action === "all-in" && typeof a.amount_bb === "number"));
  if (agg.length) {
    const near = agg.reduce((b, a) => (Math.abs(a.amount_bb! - to) < Math.abs(b.amount_bb! - to) ? a : b));
    // (said where the sizes are far apart: a history's sizes seldom match the answer's to the cent)
    const far = Math.abs(near.amount_bb! - to) > Math.max(0.5, 0.25 * near.amount_bb!);
    const note = near.action === "all-in" ? `your ${moveLabel(m)}, graded as the all-in` : far ? `your ${moveLabel(m)}, graded as ${near.action} (${fmt(near.amount_bb!)})` : undefined;
    return at(near, note);
  }
  if (!pre) return null;
  const jam = acts.find((a) => a.action === "all-in");
  return jam ? at(jam, `your ${moveLabel(m)}, graded as the chart's all-in`) : zero(moveLabel(m));
}

/** A postflop all-in the answer has no all-in for: asked again with "jam": true (index.html jamOffTree). */
export const jamOffTree = (res: AdvisorResponse, m: Move) =>
  m.action === "all-in" && res.street !== "preflop" && Array.isArray(res.actions) && !res.actions.some((a) => a.action === "all-in");

/** The grade of your move against an answer, with the mix it is graded against; null where the move isn't in it, or
 * where an answer with EVs gives no pot: EV lost is graded as a share of the pot, and against none every loss would
 * read as an Inaccuracy, however large. `basis`: what's known of the answer (grading/basis.ts), or just its source; the
 * grade goes through the one entry point (grade.ts gradeAnswer), the answer's rough EVs added, and `basis` is what it
 * stood on, as a drill or a retry of the decision grades it again. */
export function gradeAgainst(
  res: AdvisorResponse,
  m: Move,
  basis?: AnswerBasis | string,
): { grade: Grade; mix: [string, number, number | null][]; matched: string; note?: string; pot: number; roughEv?: boolean; roughEvs?: string[]; basis: AnswerBasis } | null {
  const hit = matchMove(res, m);
  if (!hit) return null;
  const freqs = hit.actions.map((a) => a.freq ?? 0);
  const evList = hit.actions.map((a) => (typeof a.ev_bb === "number" ? a.ev_bb : null));
  const evs = evList.every((x) => x !== null) ? (evList as number[]) : null;
  const pot = typeof res.pot_bb === "number" ? res.pot_bb : 0;
  if (evs && !(pot > 0)) return null;
  const given: AnswerBasis = typeof basis === "string" ? { source: basis } : (basis ?? {});
  const flags = hit.actions.map((a) => a.rough_ev === true);
  const b: AnswerBasis = flags.some(Boolean) ? { ...given, rough: flags } : given;
  const g = gradeAnswer({ freqs, evs, pot }, hit.index, b);
  const rough = hit.actions.filter((a) => a.rough_ev).map((a) => a.action);
  return {
    basis: b,
    grade: g,
    mix: hit.actions.map((a, k) => [a.action, freqs[k]!, evList[k]!]),
    matched: hit.actions[hit.index]!.action,
    ...(hit.note ? { note: hit.note } : {}),
    pot,
    ...(g.byEv && hit.actions[hit.index]!.rough_ev ? { roughEv: true } : {}),
    ...(g.byEv && rough.length ? { roughEvs: rough } : {}),
  };
}

/** Asks the solver for one state (the page's SolverClient.solve, with its provenance). */
export type Ask = (state: AdvisorState) => Promise<{ data: AdvisorResponse; provenance: Provenance }>;

/** Why a hand's game isn't one the preflop solve is stored for, in words; null where it is. A site's history says no rake
 * or cap (`adviceStateAt`), so it's asked as the game with none, and a decision says so (`PF_NO_RAKE`). */
export function pfOut(hand: Pick<HandRecord, "tournament" | "setup"> & Partial<Pick<HandRecord, "site">>, r: Pick<ReplayedHand, "hand" | "setup">): string | null {
  const h = r.hand;
  // (a Practice hand in chip EV (W18): as Practice grades it, a stored chip EV spot, or the cash grid at equal stacks)
  if (hand.tournament !== undefined && hand.setup?.chipEv) return storedOnly(pfBlocked(h.players, Math.max(...Object.values(r.setup.stacks)), chipGame(hand, r)));
  if (hand.tournament !== undefined) {
    // (a Practice hand of a stored tournament spot, in prize equity: engine/pf_icm_stored.py, as Practice grades it)
    const t = hand.setup?.tournament;
    if (!t?.payouts) return "A tournament's stacks and prizes aren't kept with this hand, so no stored preflop solve can be matched to it.";
    const stack = Math.max(...Object.values(r.setup.stacks));
    if (!pfIcmStage(h.players, stack, h.ante, { model: "icm", stacks: r.setup.stacks, payouts: t.payouts, ...(t.field ? { field: t.field } : {}), ...(t.bounty ? { bounty: t.bounty } : {}) }))
      return `A tournament's preflop solve is stored only for these spots, as they set the table: ${PF_ICM_WORDS}.`;
    return null;
  }
  if (r.setup.limit === "pot" || h.hole.length !== 2) return "The preflop solve is of no-limit hold'em.";
  const { sizes, rake = 0, rakeCap = 0 } = hand.setup ?? {};
  // (a site's hand is read against the stored depth nearest its stacks, decision by decision: pfDepthAt; its averaged
  // ante as the table size's stored one where within PF_ANTE_TOL: pfSiteGame)
  if (hand.site !== PRACTICE_SITE) {
    const g = pfSiteGame(h.players, h.ante, !!h.straddle);
    return storedOnly(pfBlocked(h.players, nearestOf(g.depths.length ? g.depths : PF_DEPTHS, h.stack), { ante: g.ante, straddle: !!h.straddle, sizes, rake, rakeCap }));
  }
  if (Object.values(r.setup.stacks).some((v) => Math.abs(v - h.stack) > EPS)) return "The preflop solve is stored for equal stacks only.";
  return storedOnly(pfBlocked(h.players, h.stack, { ante: h.ante, straddle: !!h.straddle, sizes, rake, rakeCap }));
}

/** A chip EV Practice hand's game as Practice's pfBlocked takes it: its stacks, ante and own sizes. */
const chipGame = (hand: Pick<HandRecord, "setup">, r: Pick<ReplayedHand, "hand" | "setup">) => ({
  ante: r.hand.ante,
  straddle: !!r.hand.straddle,
  sizes: hand.setup?.sizes,
  tournament: { model: "chips" as const, stacks: { ...r.setup.stacks } },
});

/** Whether a chip EV Practice hand's preflop solve is the tournament tree's, played for chips (asked with one prize,
 * `payouts: [1]`), as Practice asks it (practice.ts `chipTree`): at a stored chip EV spot, or where the cash grid doesn't
 * store its game (solved on demand). At equal stacks the grid stores, it's the cash game's. */
export function chipTreeOf(hand: Pick<HandRecord, "tournament" | "setup">, r: Pick<ReplayedHand, "hand" | "setup">): boolean {
  if (hand.tournament === undefined || !hand.setup?.chipEv) return false;
  const stack = Math.max(...Object.values(r.setup.stacks));
  return !!pfIcmStage(r.hand.players, stack, r.hand.ante, chipGame(hand, r).tournament, PF_ICM_PRESETS) || pfBlocked(r.hand.players, stack, chipGame(hand, r)) !== null;
}

/** Practice's words for why a game isn't stored, without what Practice does about it (PF_SOLVE_FIRST): Analyze says its own. */
const storedOnly = (why: string | null) => why && why.replace(` ${PF_SOLVE_FIRST}`, "");

/** A site's hand's game as the stored games have it: its forced bets, its ante (the table size's stored ante where the
 * averaged ante is within PF_ANTE_TOL of it, as a 1bb big-blind ante always is; else its own), and the depths stored for
 * it (asked with no rake: PF_NO_RAKE). */
export function pfSiteGame(players: number, ante: number, straddle: boolean): { forced: PfForced | null; ante: number; depths: readonly number[] } {
  const forced = pfForcedOf(players, ante, straddle, PF_ANTE_TOL);
  return { forced, ante: forced === "ante" ? pfStoredAnte(players) : ante, depths: pfGradeDepths(players, forced, false) };
}

/** What a site's decision read against the stored game's ante, not its own, says with it. */
export const pfAnteNote = (stored: number, own: number) =>
  `read against the stored game's ${stored}bb ante a seat (a 1bb big-blind ante's share, to the cent); this hand's antes average ${Math.round(own * 1e4) / 1e4}bb a seat`;

/** What a site's hand graded by the solve says with it. */
export const PF_NO_RAKE = "this history doesn't say its rake or cap, so it's read against the stored game with no rake";
/** ...and graded by a game solved in this browser (grading/pfDemand.ts). */
export const PF_NO_RAKE_SOLVED = "this history doesn't say its rake or cap, so it's read against the game with no rake";

/** Whether a hand's preflop can be solved on demand (grading/pfDemand.ts) where no stored game answers it: a game of
 * no-limit hold'em at 2 to 9 players. A tournament's only where it's a Practice hand that kept its prizes or that it was
 * chip EV, solved at its own stacks as Practice solves it (engine/pf_icm_study.py, W18: in prize equity, or for chips on
 * the tournament tree, `chipTreeOf`) where the solve takes them (tournaments/pfIcmOnDemand.ts); a site's tournament hand
 * keeps no prizes. Not a Practice hand played with its own postflop sizes, which the solve doesn't price its flops by. */
export function pfSolvable(hand: Pick<HandRecord, "tournament" | "setup"> & Partial<Pick<HandRecord, "site">>, r: Pick<ReplayedHand, "hand" | "setup">): boolean {
  if (r.setup.limit === "pot" || r.hand.hole.length !== 2) return false;
  if (r.hand.players < 2 || r.hand.players > 9) return false;
  if (hand.setup?.sizes && Object.keys(hand.setup.sizes).length) return false;
  // (a site's hand is read at the nearest depth it can be solved at; Practice's is solved at its own)
  if (hand.tournament === undefined) return hand.site !== PRACTICE_SITE || Math.max(...Object.values(pfOwnStacks(r.setup.stacks))) <= PF_SOLVE_MAX;
  if (hand.site !== PRACTICE_SITE || !(hand.setup?.tournament?.payouts || hand.setup?.chipEv)) return false;
  return icmDemandRefusal(r.hand.players, Object.values(r.setup.stacks), r.hand.ante, !!r.hand.straddle) === null;
}

/** The depths a site's hand's game is solved at, where no stored game is near: steps of about a tenth, so a session's
 * hands share a few games (engine/pf_solve.py STACK_RANGE: 5 to 250bb a seat). */
export const PF_SOLVE_DEPTHS: readonly number[] = [10, 12.5, 15, 17.5, 20, 22.5, 25, 27.5, 30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100, 110, 120, 135, 150, 165, 180, 200, 225, 250];

/** Each seat's own stack as a game solved for one hand takes it: capped at the deepest other (chips no one can win
 * don't change the game) and rounded to the half big blind. */
export function pfOwnStacks(stacks: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [q, v] of Object.entries(stacks)) {
    const others = Object.entries(stacks).filter(([x]) => x !== q).map(([, w]) => w);
    out[q] = Math.round(Math.min(v, others.length ? Math.max(...others) : v) * 2) / 2;
  }
  return out;
}

/** What a site's decision read against a game solved in this browser says with it. */
export const pfSolvedNote = (d: PfDepth | null) =>
  d
    ? `read against the ${d.depth}bb game solved in this browser, ${depthWords(d)}`
    : "read against this hand's own stacks in a game solved in this browser (each capped at the deepest other, to the half big blind)";

/** How far a seat's effective stack may be from the stored game's depth for a site's decision to be read against that game
 * (a share of the depth). Measured by scripts/pf_depth_tolerance.py (docs/ACCURACY.md section 18.12): within it the stored
 * game's verdict is the one a solve at the table's own stacks gives on most decisions; past it they part more often. */
export const PF_DEPTH_TOL = 0.15;
/** ...and the stack of a seat still to act, as a share of the depth, least and most: what it has says less of your decision
 * than your own stack or that of a seat in the pot (scripts/pf/own_stacks.py; docs/ACCURACY.md section 50). */
export const PF_WAIT_STACKS: readonly [number, number] = [0.4, 2.5];
/** The most a seat in the pot may have, as a share of the depth. */
export const PF_POT_DEEP = 2;
/** The least depth either is taken at: under it (a short stack facing deeper ones) the grades parted too often. */
export const PF_WAIT_DEPTH = 40;

/** A seat whose stack isn't the depth's: its own stack, and whether it's still to act. */
type Apart = { pos: string; bb: number; waits: boolean };
export interface PfDepth {
  depth: number;
  /** your effective stack */
  eff: number;
  /** how far the furthest of the stacks within PF_DEPTH_TOL is from the depth (a share of it) */
  dev: number;
  /** the table is that game, every seat at its depth */
  exact: boolean;
  /** the seats past PF_DEPTH_TOL, read as if at the depth */
  apart?: readonly Apart[];
}

/** The stored game a site's preflop decision is read against, or why none is near enough, in words: the depth nearest your
 * effective stack (by ratio) where every seat still in has an effective stack (its own, or the deepest other one still in,
 * whichever is less) within PF_DEPTH_TOL of it. Else, with no ante or straddle (`plain`), the depth nearest what you can
 * play for: your stack, or, whichever is less, the deepest of the seats that put chips in by choice (`line`; first in, of
 * the seats still to act). You and each of those seats, taken as no deeper than you, must be within PF_DEPTH_TOL of it;
 * none of them past PF_POT_DEEP times it, and every seat still to act within PF_WAIT_STACKS of it (their effective
 * stacks). Never at a depth under PF_WAIT_DEPTH. */
export function pfDepthAt(
  stacks: Readonly<Record<string, number>>,
  live: readonly string[],
  hero: string,
  line: readonly Move[],
  plain: boolean,
  depths: readonly number[] = PF_DEPTHS,
): PfDepth | { why: string } {
  const own = (q: string) => stacks[q] ?? 0;
  const others = live.filter((q) => q !== hero);
  const most = (qs: readonly string[]) => Math.max(...qs.map(own));
  const eff = (q: string) => (live.length > 1 ? Math.min(own(q), most(live.filter((x) => x !== q))) : own(q));
  const nearest = (x: number) => depths.reduce((a, b) => (Math.abs(Math.log(x / b)) < Math.abs(Math.log(x / a)) ? b : a));
  const off = (x: number, depth: number) => Math.abs(x / depth - 1);
  const far = (x: number, depth: number) => off(x, depth) > PF_DEPTH_TOL + EPS;
  const exactAt = (depth: number) => Object.values(stacks).every((v) => Math.abs(v - depth) <= EPS);
  const all = nearest(eff(hero));
  if (!live.some((q) => far(eff(q), all))) return { depth: all, eff: r2(eff(hero)), dev: Math.max(...live.map((q) => off(eff(q), all))), exact: exactAt(all) };

  const chips = new Set(line.filter((m) => m.action !== "fold" && m.action !== "check").map((m) => m.pos));
  const bet = others.filter((q) => chips.has(q));
  const behind = others.filter((q) => !chips.has(q));
  const playFor = Math.min(own(hero), most(bet.length ? bet : behind));
  const loose = plain && nearest(playFor) >= PF_WAIT_DEPTH;
  // (every seat still in is taken as one in the pot where the looser rule isn't)
  const pot = loose ? bet : others;
  const waits = loose ? behind : [];
  const mine = loose ? playFor : eff(hero);
  const depth = loose ? nearest(playFor) : all;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const no = (why: string) => ({ why: `The stacks are too far from the stored games' (${depths === PF_DEPTHS ? PF_DEPTHS_WORDS : depthsWords(depths)}): the nearest to your ${r2(mine)}bb effective is ${depth}bb, and ${why}.` });
  const inPot = [{ q: hero, e: mine }, ...pot.map((q) => ({ q, e: loose ? Math.min(own(q), own(hero)) : eff(q) }))];
  const worst = inPot.reduce((a, b) => (off(b.e, depth) > off(a.e, depth) ? b : a));
  const whose = loose ? "your stack or that of a seat in the pot may be" : `any seat's may be${plain ? ` where you play for under ${PF_WAIT_DEPTH}bb` : ""}`;
  if (far(worst.e, depth)) return no(`${worst.q === hero ? "yours" : `${worst.q}'s ${r2(worst.e)}bb effective`} is ${pct(off(worst.e, depth))} off it, past the ${pct(PF_DEPTH_TOL)} ${whose}`);
  const deep = pot.find((q) => eff(q) / depth > PF_POT_DEEP + EPS);
  if (deep) return no(`${deep}, in the pot, has ${r2(own(deep))}bb, past ${PF_POT_DEEP} times it`);
  const [lo, hi] = PF_WAIT_STACKS;
  const out = waits.find((q) => eff(q) / depth < lo - EPS || eff(q) / depth > hi + EPS);
  if (out) return no(`${out}, still to act, has ${r2(own(out))}bb, ${eff(out) < depth ? `under ${pct(lo)} of it` : `past ${hi} times it`}`);
  const apart = others.filter((q) => far(eff(q), depth)).map((q): Apart => ({ pos: q, bb: r2(own(q)), waits: !chips.has(q) }));
  const within = [...inPot.map((x) => x.e), ...waits.map(eff)].map((x) => off(x, depth)).filter((x) => x <= PF_DEPTH_TOL + EPS);
  return { depth, eff: r2(mine), dev: Math.max(...within), exact: false, ...(apart.length ? { apart } : {}) };
}

/** How a site's stacks stand to the game its decision is read against. */
function depthWords(d: PfDepth): string {
  const near = `the nearest your stacks: you have ${d.eff}bb effective, and `;
  const within = `is within ${Math.max(1, Math.round(d.dev * 100))}% of ${d.depth}bb`;
  if (!d.apart?.length) return `${near}every seat still in ${within} (the grade takes ${Math.round(PF_DEPTH_TOL * 100)}% or less)`;
  const who = d.apart.map((a) => `the ${a.pos} (${a.bb}bb${a.waits ? ", still to act" : ""})`);
  return `${near}${who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who.at(-1)}` : who[0]} ${who.length > 1 ? "are" : "is"} read there as if at ${d.depth}bb`;
}

/** What a site's decision read against a stored game at other stacks says with it. */
export const pfDepthNote = (d: PfDepth) => `read against the stored ${d.depth}bb game, ${depthWords(d)}`;

/** The stored solve's node at a decision: read and never run, as the request has no `run` (Advisor._study_pf). Anything but
 * a stop leaves the chart's grade, with why. */
async function askPf({ triage: _t, library_only: _l, ...state }: AdvisorState, ask: Ask): Promise<PfAsked> {
  try {
    const a = await ask({ ...state, study: true, preflop_solve: true, ...pfGradeSizes(state) });
    if (a.data.cancelled) throw new SolverError("cancelled", "cancelled");
    return a;
  } catch (e) {
    if (e instanceof SolverError && e.kind === "cancelled") throw e;
    return { failed: e instanceof Error ? e.message : String(e) };
  }
}

/** A run's preflop solves on demand (grading/pfDemand.ts PfDemand, loaded only once a run has one to solve): the node at a
 * decision, its game solved first where it must be and the run's budget allows; `later` where the budget stopped it.
 * `need`: what the decision's line needs of the tree, so a run can solve one game for several (gradeHands). */
export interface PfOnDemand {
  node(state: AdvisorState, need?: PfNeed): Promise<PfAsked & { later?: true }>;
  /** the games this browser solved before and keeps */
  kept?(): Promise<readonly KeptGame[]>;
  /** seconds of the run's budget left */
  left?(): number;
}

/** The node of the game a decision is solved in (`PfOnDemand`), asked at the charts' raise sizes, as the stored games are,
 * but for the levels of raise, the limpers and the 3-way flops its line needs (`need`: grading/pfLineSizes.ts). */
async function askSolved({ triage: _t, library_only: _l, ...state }: AdvisorState, demand: PfOnDemand, need?: PfNeed): Promise<PfAsked & { later?: true }> {
  try {
    const a = await demand.node({ ...state, study: true, preflop_solve: true, pf_tree: need ? treeOf(need) : { sizing: "chart" } }, need);
    if ("data" in a && a.data.cancelled) throw new SolverError("cancelled", "cancelled");
    return a;
  } catch (e) {
    if (e instanceof SolverError && e.kind === "cancelled") throw e;
    return { failed: e instanceof Error ? e.message : String(e) };
  }
}

/** What a decision waiting for its game says until the run gets to it, and after a run that ended before it did. */
export const PF_WAITS =
  "This hand's preflop is solved in this browser when its turn comes: a run solves first the games that answer the most of your decisions for their time, and one that ends or is stopped before this one leaves it to the charts, for the next run.";

type Earlier = Pick<DecisionRecord, "ownBet" | "flopAggr" | "turnAggr" | "firstIn" | "callers" | "ownCheck">;

/** What you'd done earlier in the hand, kept with a decision for the rows that need it (report.ts FREQS): a decision is
 * graded alone. On the flop, whether you'd bet or raised it already (a bet faced is then a raise of yours) and whether
 * your first move on it was a check (the check-raise); on the turn and river, whether you bet or raised the flop, and on
 * the river the turn (the barrels); preflop, whether this was your first decision (VPIP and PFR against the answer) and
 * how many called the one raise before you (a squeeze, the blinds' too: their situation says "BB defence" either way). */
export function earlierAt(r: ReplayedHand, street: Street, i: number): Earlier {
  const pos = r.lines[street][i]?.pos;
  if (!pos) return {};
  const aggr = (s: Street, upTo?: number) => r.lines[s].slice(0, upTo).some((a) => a.pos === pos && AGGRESSIVE.has(a.action));
  if (street === "preflop") {
    const before = r.lines.preflop.slice(0, i);
    const { raises, callers } = preflopRaises(before);
    return { firstIn: !before.some((a) => a.pos === pos), callers: raises.length === 1 ? callers : 0 };
  }
  if (street === "flop") return { ...(aggr("flop", i) ? { ownBet: true } : {}), ownCheck: r.lines.flop.slice(0, i).find((a) => a.pos === pos)?.action === "check" };
  if (street === "turn") return { flopAggr: aggr("flop") };
  return { flopAggr: aggr("flop"), turnAggr: aggr("turn") };
}

/** A grade kept before earlierAt's facts were (2026-11-09): it lacks its street's. */
export const lacksEarlier = (d: Pick<DecisionRecord, "street" | "firstIn" | "callers" | "ownCheck" | "turnAggr">) =>
  d.street === "preflop" ? d.firstIn === undefined || d.callers === undefined : d.street === "flop" ? d.ownCheck === undefined : d.street === "river" ? d.turnAggr === undefined : false;

/** Grades kept before earlierAt's facts were, given them from their hands' histories (nothing is asked of the solver), a
 * chunk of hands at a time so a large database doesn't hold the page. Returns the grades it changed; a hand that no
 * longer reads, or a move not in it, is left as it was. */
export async function fillEarlier(
  ds: readonly DecisionRecord[],
  hands: ReadonlyMap<string, Pick<HandRecord, "text">>,
  opts: { signal?: AbortSignal; chunk?: number } = {},
): Promise<DecisionRecord[]> {
  const byHand = new Map<string, DecisionRecord[]>();
  for (const d of ds) if (lacksEarlier(d) && hands.has(d.handId)) byHand.set(d.handId, [...(byHand.get(d.handId) ?? []), d]);
  const out: DecisionRecord[] = [];
  let k = 0;
  for (const [id, its] of byHand) {
    if (opts.signal?.aborted) break;
    let r: ReplayedHand | null;
    try {
      r = importHand(hands.get(id)!.text);
    } catch {
      r = null;
    }
    for (const d of r ? its : []) {
      // (the move's index on its street: its own, or, kept before that was, its id's last part)
      const i = d.i ?? Number(d.id.slice(d.id.lastIndexOf("|") + 1));
      const m = Number.isInteger(i) ? r!.lines[d.street as Street]?.[i] : undefined;
      if (!m || m.pos !== d.pos) continue;
      out.push({ ...d, ...earlierAt(r!, d.street as Street, i) });
    }
    if (++k % (opts.chunk ?? 200) === 0) await new Promise((res) => setTimeout(res, 0));
  }
  return out;
}

/** Why a run with no time to solve in leaves a game unsolved. */
const PF_BUDGET_OFF = "This run solves no preflop game (its time budget is off).";

/** One of your decisions graded, as kept: the grade and what it stands on, or why it isn't graded. */
export async function gradeDecision(
  hand: Pick<HandRecord, "id" | "setup"> & Partial<Pick<HandRecord, "site" | "tournament">>,
  r: ReplayedHand,
  street: Street,
  i: number,
  ask: Ask,
  now = Date.now(),
  scope: GradeScope = "library",
  demand?: PfOnDemand | null,
): Promise<DecisionRecord> {
  const played = r.lines[street][i]!;
  const m = gradedMove(r, street, i);
  const sit = situationAt(r, street, i);
  const base = {
    id: decisionId(hand.id, street, i),
    handId: hand.id,
    street,
    i,
    pos: played.pos,
    action: moveLabel(played),
    situation: sit.situation,
    potType: sit.potType,
    facing: sit.facing,
    ...(street === "preflop" ? {} : { ip: sit.ip, multi: sit.multi, role: roleOf(r) }),
    ...earlierAt(r, street, i),
    pot: potBefore(r, street, i),
    gradedAt: now,
  };
  // (a triage answer without a mark, an error's, reads as low, as the classic analyzer takes it)
  const read = (res: AdvisorResponse) =>
    scope === "triage" ? { confidence: res.triage?.confidence ?? ("low" as const), ...(res.triage?.source ? { triageSource: res.triage.source } : {}) } : {};
  const ungraded = (why: string, source = "", label = "", tri = {}): DecisionRecord => ({
    ...base,
    ...tri,
    verdict: "Not graded",
    evLossBb: null,
    lossPct: null,
    source,
    label,
    why,
  });
  const state = adviceStateAt(r, street, i, scope, hand.setup);
  let ans = await ask(state);
  if (ans.data.cancelled) throw new Error("cancelled");
  if (ans.data.skipped) return ungraded(typeof ans.data.skipped === "string" ? ans.data.skipped : "skipped");
  if (ans.data.error) return ungraded(`the solver couldn't answer (${String(ans.data.error).slice(0, 200)})`, "", "", read(ans.data));
  if (jamOffTree(ans.data, m)) {
    const again = await ask({ ...state, jam: true });
    if (again.data.cancelled) throw new Error("cancelled");
    if (!again.data.error && !again.data.skipped && Array.isArray(again.data.actions)) ans = again;
  }
  const tri = read(ans.data);
  let pf: { pfWhy?: string; noRake?: boolean; depth?: PfDepth; ante?: [number, number]; solved?: string; own?: string; left?: string; solve?: "later" | "tried" | "sized" | "solved" } = {};
  // (why no stored game answers the decision, where one doesn't; a game the run may solve: pfSolvable, `demand`)
  const out = street === "preflop" ? pfOut(hand, r) : null;
  let unstored: string | null = out;
  if (street === "preflop" && !out) {
    const practice = hand.site === PRACTICE_SITE;
    // (a site's hand: the stored game nearest its stacks, asked as that game, equal stacks at its depth and the stored
    // ante; the chips in are still checked against the hand's own stacks and bets, so a line past an all-in at other
    // stacks stays with the chart, but with the stored ante in: the hand's averaged ante is the stored one only to the
    // cent, and at 6 to 8 players its antes are 0.02 to 0.04bb off the stored game's, past a chip's width)
    const game = practice ? null : pfSiteGame(r.hand.players, r.hand.ante, !!r.hand.straddle);
    const anteOff = !!game && Math.abs(game.ante - r.hand.ante) > EPS;
    const asTable = game && anteOff ? { ...r.setup, ante: game.ante } : r.setup;
    const spot: PfSpot = { hero: r.hand.hero, hole: r.hand.hole.join(""), sim: simulate(asTable, linesBefore(r, street, i), 0), table: asTable, ownSizes: !!hand.setup?.pfSizes, ownOptions: !!hand.setup?.pfOptions };
    const line = linesBefore(r, street, i).preflop;
    const at = game ? pfDepthAt(r.setup.stacks, [...spot.sim.active], r.hand.hero, line, !r.hand.ante && !r.hand.straddle, game.depths) : null;
    if (at && "why" in at) {
      pf = { pfWhy: at.why };
      unstored = at.why;
    } else {
      const equal: AdvisorState = { ...state, stack: at?.depth ?? state.stack, ...(game?.ante ? { ante: game.ante } : {}) };
      delete equal.stacks;
      // (a chip EV Practice hand on the tournament tree: asked with one prize, as Practice asks it)
      const asked = await askPf(at && (!at.exact || anteOff) ? equal : chipTreeOf(hand, r) ? { ...state, payouts: [1] } : state, ask);
      // (what the line needs of a game: the charts' sizes, or, where a raise of it is off them, its own)
      const table = at && !practice ? { players: r.hand.players, stacks: Object.fromEntries(Object.keys(r.setup.stacks).map((p) => [p, at.depth])), ante: game?.ante, straddle: !!r.hand.straddle } : null;
      const need = table && lineSizes(table, asTable, line, m);
      const walked = need && !("why" in need) ? need : undefined;
      const by = practice ? pfReadAt(spot, ans.data, asked) : pfPlayed(spot, m, asked, ans.data, walked);
      const near = { noRake: !practice, ...(at && !at.exact ? { depth: at } : {}), ...(game && anteOff ? { ante: [game.ante, r.hand.ante] as [number, number] } : {}) };
      if (!("why" in by)) {
        ans = by;
        pf = near;
      } else if (!need || !table || ("why" in need ? false : !needsOwn(need))) {
        pf = { pfWhy: by.why, ...(need && demand ? { solve: "sized" as const } : {}) };
      } else {
        // (the stored game's table at the hand's own raise sizes, solved in this browser: docs/ACCURACY.md section 46. The
        // seats that folded first are left out of it, section 50: a smaller table's tree may hold a line the whole one's
        // can't, and may itself be stored)
        const t = tableLeft(table, line);
        const its = t.out.length ? lineSizes(t.table, tableLeft(asTable, line).table, t.line, m) : need;
        const stored = !("why" in its) && !needsOwn(its);
        if (!stored && demand === undefined) pf = { pfWhy: by.why };
        else if ("why" in its) pf = { pfWhy: `${by.why} A game at this hand's own sizes can't be solved either: ${its.why}.`, solve: "sized" };
        else if (!stored && !demand) pf = { pfWhy: `${by.why} ${PF_BUDGET_OFF}`, solve: "later" };
        else {
          const asked2: PfAsked & { later?: true } = stored || !demand ? await askPf(requestAt(equal, t), ask) : await askSolved(requestAt(equal, t), demand, its);
          const own = pfPlayed(spot, m, asked2, ans.data, its);
          if ("why" in own) pf = { pfWhy: `${by.why} ${own.why}`, ...("later" in asked2 && asked2.later ? { solve: "later" as const } : demand ? { solve: "sized" as const } : {}) };
          else {
            ans = own;
            pf = { ...near, left: leftNote(t), ...(stored ? {} : { solved: at && !("why" in at) && !at.exact ? pfSolvedNote(at) : "", own: ownSizesWords(its), solve: "solved" as const }) };
          }
        }
      }
    }
  }
  // (no stored game answers: the hand's own game, solved in this browser within the run's budget)
  if (street === "preflop" && unstored !== null && demand && pfSolvable(hand, r)) {
    const practice = hand.site === PRACTICE_SITE;
    const spot: PfSpot = { hero: r.hand.hero, hole: r.hand.hole.join(""), sim: simulate(r.setup, linesBefore(r, street, i), 0), table: r.setup, ownSizes: !!hand.setup?.pfSizes, ownOptions: !!hand.setup?.pfOptions };
    // (a Practice hand as Practice asks it, its own game; a site's at the nearest solve depth where the seats still in are
    // near it, as the stored games are met, else at its own stacks; at the table its first folds leave)
    const line = linesBefore(r, street, i).preflop;
    const at = practice ? null : pfDepthAt(r.setup.stacks, [...spot.sim.active], r.hand.hero, line, !r.hand.ante && !r.hand.straddle, PF_SOLVE_DEPTHS);
    const near = at && !("why" in at) ? at : null;
    const left = practice ? null : tableLeft({ players: r.hand.players, ante: r.hand.ante, straddle: !!r.hand.straddle, stacks: r.setup.stacks }, line);
    const req: AdvisorState = { ...state, ...(chipTreeOf(hand, r) ? { payouts: [1] } : {}) };
    if (near) {
      req.stack = near.depth;
      delete req.stacks;
    } else if (left) {
      const own = pfOwnStacks(left.table.stacks);
      req.stacks = own;
      req.stack = own[r.hand.hero] ?? state.stack;
    }
    // (a site's hand at its own raise sizes where the charts' are too far off)
    const need = left && lineSizes({ ...left.table, stacks: req.stacks ?? Object.fromEntries(Object.keys(left.table.stacks).map((p) => [p, req.stack ?? 0])) }, left.table, left.line, m);
    const asked: PfAsked & { later?: true } =
      need && "why" in need ? { unsolved: `${unstored} A game at this hand's own stacks and sizes can't be solved either: ${need.why}.` } : await askSolved(left ? requestAt(req, left) : req, demand, need ?? undefined);
    const by = practice ? pfReadAt(spot, ans.data, asked) : pfPlayed(spot, m, asked, ans.data, need && !("why" in need) ? need : undefined);
    if ("why" in by) pf = { pfWhy: by.why, solve: "later" in asked && asked.later ? "later" : practice ? "tried" : "sized" };
    else {
      ans = by;
      // (the note: none for a Practice hand or a table at the depth, else how far the stacks are, or that they're its own)
      pf = { solve: "solved", noRake: !practice, solved: !at || near?.exact ? "" : pfSolvedNote(near), ...(left ? { left: leftNote(left) } : {}), ...(near && !near.exact ? { depth: near } : {}), ...(need && !("why" in need) && needsOwn(need) ? { own: ownSizesWords(need) } : {}) };
    }
  } else if (street === "preflop" && unstored !== null && demand === null && pfSolvable(hand, r)) {
    // (a run that solves nothing: its time budget is off, so a run that solves asks it again)
    pf = { pfWhy: `${unstored} ${PF_BUDGET_OFF}`, solve: "later" };
  }
  const source = ans.provenance.source;
  const label = describeProvenance(ans.provenance);
  // (a fallback's rules or an equity guess is never graded against)
  if (!GRADED_SOURCES[scope].includes(source))
    return ungraded(`answered by ${label}, ${GRADED_SOURCES[scope] === SOLVING ? "which isn't graded against" : "not the charts or the library"}`, source, label, tri);
  // (a flop library answer's EVs are stored in steps of 1% of the flop's starting pot)
  const flopPot = source === "library" && street === "flop" ? potBefore(r, "flop", 0) : undefined;
  const g = gradeAgainst(ans.data, m, basisOf(ans.provenance, { res: ans.data, ...(flopPot ? { flopPot } : {}) }));
  // (the site's words beside any the grade has)
  const note = [g?.note, pf.solved !== undefined ? pf.solved : pf.depth ? pfDepthNote(pf.depth) : "", pf.left, pf.own, pf.ante ? pfAnteNote(...pf.ante) : "", pf.noRake ? (pf.solved !== undefined ? PF_NO_RAKE_SOLVED : PF_NO_RAKE) : ""].filter(Boolean).join("; ");
  if (!g) return ungraded(matchMove(ans.data, m) ? "the answer gave no pot to measure the EV lost against" : `your ${moveLabel(m)} isn't among the answer's actions`, source, label, tri);
  // (the grade's best: by EV, of the actions within the answer's noise of the top the most played; by frequency the most
  // played, yours where you tie it)
  const best = g.mix[g.grade.best]!;
  const off = offText(ans.data);
  // (where the answer's error can't be measured the verdict stops at Inaccuracy, its EV kept as measured: grade.ts capReason)
  const { verdict, capped, capWhy, clearWhy, noise, past, pastPct } = g.grade;
  const version = versionOf(ans.provenance);
  return {
    ...base,
    verdict,
    ...(capped ? { capped: true } : {}),
    ...(capWhy ? { capWhy } : {}),
    ...(clearWhy ? { clearWhy } : {}),
    evLossBb: g.grade.byEv ? r2(g.grade.loss) : null,
    lossPct: g.grade.byEv ? Math.round(g.grade.lossPct * 10) / 10 : null,
    ...(g.grade.byEv && noise ? { noise: Math.round(noise * 1000) / 1000 } : {}),
    ...(g.grade.byEv && past !== undefined ? { past: Math.round(past * 1000) / 1000, pastPct: Math.round((pastPct ?? 0) * 100) / 100 } : {}),
    basis: g.basis,
    byEv: g.grade.byEv,
    freq: g.mix[g.grade.a]![1],
    matched: g.matched,
    best: best[0],
    bestFreq: best[1],
    pot: r2(g.pot),
    mix: g.mix,
    ...(note ? { note } : {}),
    ...(pf.pfWhy ? { pfWhy: pf.pfWhy } : {}),
    ...(pf.solve ? { pfSolve: pf.solve } : {}),
    ...(pf.depth ? { pfDepth: pf.depth.depth } : {}),
    ...(g.roughEv ? { roughEv: true } : {}),
    ...(g.roughEvs ? { roughEvs: g.roughEvs } : {}),
    ...(off ? { off } : {}),
    source,
    label,
    ...(version ? { version } : {}),
    ...(ans.provenance.approximate ? { approximate: true } : {}),
    ...(ans.provenance.band ? { band: ans.provenance.band } : {}),
    ...tri,
  };
}

/** A chart's preflop grade kept from before Analyze asked the preflop solve: in a stored game the solve may read it. */
const pfUnasked = (d: DecisionRecord) => d.street === "preflop" && d.source === "charts" && d.pfWhy === undefined;
/** A site's preflop decision the charts graded for a raise off the solve's size, from before a raise within
 * PF_SIZE_TOL was read at the solve's size (pfGrade.ts pfPlayed): its reason names no tolerance. A run asks it again. */
const sizeRefused = (d: DecisionRecord, h: HandRecord | undefined) =>
  !!h && h.site !== PRACTICE_SITE && d.street === "preflop" && d.source === "charts" && /^The (line has left the solve's sizes|solve has no such move here)/.test(d.pfWhy ?? "") && !/past the \d+%/.test(d.pfWhy ?? "");

/** ...and one a game at the hand's own sizes may grade (docs/ACCURACY.md section 46), which no run has asked yet: its
 * reason is a raise, a limp, a call or an all-in the charts' tree doesn't have, and it isn't marked as asked so
 * (`pfSolve` "sized"). A run that solves asks it again, once. */
const sizesUnasked = (d: DecisionRecord, h: HandRecord | undefined) =>
  !!h &&
  h.site !== PRACTICE_SITE &&
  d.street === "preflop" &&
  d.source === "charts" &&
  d.pfSolve !== "sized" &&
  /past the \d+% a raise is read within|no move of that kind here|tree doesn't hold this line|chips in aren't the solve's/.test(d.pfWhy ?? "");

/** ...and one refused for a seat's stack, from before the seats still to act were taken apart from those in the pot
 * (docs/ACCURACY.md section 50): the words it was refused with then. Any run asks it again, once, as a stored game may
 * answer it now. */
const stacksRefused = (d: DecisionRecord, h: HandRecord | undefined) =>
  !!h && h.site !== PRACTICE_SITE && d.street === "preflop" && d.source === "charts" && /past the \d+% the grade takes\./.test(d.pfWhy ?? "");

/** A Mistake or worse by a game solved in this browser before its solves tried every action a little (docs/ACCURACY.md
 * section 51): a seat's 3bet could go unlearned there, and a good one read as a Blunder. One graded since is marked
 * (`pfSolve` "solved"). A run that solves asks it again, once. */
const solvedBefore = (d: DecisionRecord) =>
  d.street === "preflop" && d.source === "preflop-solve" && d.pfSolve === undefined && (d.verdict === "Mistake" || d.verdict === "Blunder") && !!d.version?.endsWith(":solved");

const games = new WeakMap<HandRecord, boolean>();
/** Whether a hand's game is one the preflop solve is stored for, once for each hand, as a hand that reads no more isn't. */
function pfStored(h: HandRecord): boolean {
  let yes = games.get(h);
  if (yes === undefined) {
    try {
      yes = !pfOut(h, importHand(h.text));
    } catch {
      yes = false;
    }
    games.set(h, yes);
  }
  return yes;
}

const open = new WeakMap<HandRecord, boolean>();
/** Whether a hand's preflop can be solved on demand, once for each hand. */
function pfOpen(h: HandRecord): boolean {
  let yes = open.get(h);
  if (yes === undefined) {
    try {
      yes = pfSolvable(h, importHand(h.text));
    } catch {
      yes = false;
    }
    open.set(h, yes);
  }
  return yes;
}

/** What a new run doesn't ask again: each decision an answer was kept for. One nothing answered, a flop the library
 * didn't hold or the solver's failure, is asked again: by a wider scope, or by the library once it holds that flop. So is
 * a chart's preflop grade from before Analyze asked the preflop solve, in `hands` of a stored game: it's graded again, and
 * either the solve takes it or it says why not, so it isn't asked a third time. A run that `solving` (preflop games
 * solved on demand) asks again, besides, a chart's grade of a game no stored solve answers: one its last run's budget
 * stopped (`pfSolve` "later"), one from before runs solved games (none), and a site's decision refused for its sizes
 * from before runs solved games at a hand's own (sizesUnasked); and a Mistake or worse by a game solved here before such
 * solves learned every move's answer (solvedBefore). */
export function answeredIds(ds: readonly DecisionRecord[], hands: readonly HandRecord[] = [], solving = false): Set<string> {
  const stored = new Map(hands.map((h) => [h.id, h]));
  return new Set(
    ds
      .filter((d) => {
        if (d.verdict === "Not graded" && !d.source) return false;
        // (a chart's grade where the last run's solve budget ran out or was off: a run that solves asks it again)
        if (d.pfSolve === "later" && solving) return false;
        const h = stored.get(d.handId);
        if (sizeRefused(d, h) || stacksRefused(d, h)) return false;
        if (solving && sizesUnasked(d, h) && pfOpen(h!)) return false;
        if (solving && h && solvedBefore(d)) return false;
        // (a chart's grade of a game no stored solve answers, from before runs solved them: a run that solves asks it again)
        if (solving && h && d.street === "preflop" && d.source === "charts" && d.pfWhy !== undefined && d.pfSolve === undefined && !pfStored(h) && pfOpen(h)) return false;
        if (!pfUnasked(d)) return true;
        return !h || !(pfStored(h) || (solving && pfOpen(h)));
      })
      .map((d) => d.id),
  );
}

/** A read checked at Fast: the answer at Fast in its place, keeping the read to compare (session.js triageOf); one
 * that can't grade your move leaves the read as it stands, saying why. */
export function deepened(read: DecisionRecord, d: DecisionRecord): DecisionRecord {
  if (d.verdict === "Not graded") return { ...read, notChecked: d.why ?? "", gradedAt: d.gradedAt };
  const { verdict, source, label, version, confidence, triageSource, evLossBb, freq, mix } = read;
  return { ...d, read: { verdict, source, label, ...(version ? { version } : {}), confidence, triageSource, evLossBb, freq, mix } };
}

export interface GradeRun {
  /** decisions graded (or kept as not graded) in this run */
  graded: number;
  /** hands gone through */
  hands: number;
  stopped: boolean;
  /** preflop games the run's budget never reached: their decisions are the charts', for the next run (PF_WAITS) */
  unsolved?: number;
}

/** Your decisions in these hands graded in turn, the hands in the order given, each decision already kept (`done`)
 * skipped, or with `deepen` only those reads, each checked at the scope (deepened); `onHand` gets each hand's new
 * decisions to keep. Stops at `signal`; a solver failure other than a stop is thrown (what was graded before it is
 * kept). */
export async function gradeHands(
  hands: readonly HandRecord[],
  scope: GradeScope,
  done: ReadonlySet<string>,
  ask: Ask,
  opts: {
    signal?: AbortSignal;
    onHand?: (k: number, n: number, ds: DecisionRecord[]) => void | Promise<void>;
    now?: () => number;
    pause?: () => Promise<void>;
    deepen?: ReadonlyMap<string, DecisionRecord>;
    /** preflop games no stored solve answers, solved within the run's budget; null: the budget is off */
    demand?: PfOnDemand | null;
    /** The preflop decisions that need a game solved are left to the charts as the hands go by, then solved for together,
     * the fewest games in the order grading/pfPlan.ts puts them: this gets each game's decisions, graded again, to keep in
     * their place (`k` of `n` games). Without it each is solved for as it's met. */
    onSolved?: (k: number, n: number, ds: DecisionRecord[]) => void | Promise<void>;
    /** ...and this, before each game: how many of the decisions it answers */
    onGame?: (k: number, n: number, decisions: number) => void;
  } = {},
): Promise<GradeRun> {
  const pause = opts.pause ?? (() => new Promise<void>((res) => setTimeout(res, 0)));
  const run: GradeRun = { graded: 0, hands: 0, stopped: false };
  type Waits = { state: AdvisorState; need?: PfNeed; h: HandRecord; r: ReplayedHand; street: Street; i: number };
  const waits: Waits[] = [];
  // (the game the decision being graded asked for, if any)
  const met: { asked: Pick<Waits, "state" | "need"> | null } = { asked: null };
  const demand: PfOnDemand | null | undefined =
    opts.demand && opts.onSolved
      ? {
          node: (state, need) => {
            met.asked = { state, ...(need ? { need } : {}) };
            return Promise.resolve({ unsolved: PF_WAITS, later: true as const });
          },
        }
      : opts.demand;
  for (const [k, h] of hands.entries()) {
    if (opts.signal?.aborted) return { ...run, stopped: true };
    let r: ReplayedHand;
    try {
      r = importHand(h.text);
    } catch {
      continue; // (kept hands were read once: one that no longer reads is passed over)
    }
    const ds: DecisionRecord[] = [];
    for (const { street, i } of decisionsIn(r, scope, h.playedFor, h.revealed)) {
      const id = decisionId(h.id, street, i);
      const prev = opts.deepen?.get(id);
      if (opts.deepen ? !prev : done.has(id)) continue;
      try {
        met.asked = null;
        const d = await gradeDecision(h, r, street, i, ask, opts.now?.(), scope, demand);
        if (met.asked) waits.push({ ...(met.asked as Pick<Waits, "state" | "need">), h, r, street, i });
        ds.push(prev ? deepened(prev, d) : d);
      } catch (e) {
        if (opts.signal?.aborted) {
          if (ds.length) await opts.onHand?.(k + 1, hands.length, ds);
          return { graded: run.graded + ds.length, hands: run.hands, stopped: true };
        }
        if (ds.length) await opts.onHand?.(k + 1, hands.length, ds);
        throw e;
      }
    }
    run.graded += ds.length;
    run.hands = k + 1;
    await opts.onHand?.(k + 1, hands.length, ds);
    await pause();
  }
  if (!waits.length || !opts.demand || !opts.onSolved) return run;
  const plan = planGames(waits, (await opts.demand.kept?.()) ?? []);
  for (const [k, g] of plan.entries()) {
    if (opts.signal?.aborted) return { ...run, stopped: true };
    const left = opts.demand.left?.() ?? Infinity;
    // (nothing left to solve with: the rest keep the charts' grade, and PF_WAITS says why; a game far past what's left isn't
    // even asked for its estimate, which builds its tree)
    if (!g.kept && (left <= 0 || g.guess > 2 * left)) {
      run.unsolved = (run.unsolved ?? 0) + 1;
      continue;
    }
    opts.onGame?.(k + 1, plan.length, g.items.length);
    const ds = await solvedFor(g, opts.demand, ask, scope, opts);
    if (ds.length) await opts.onSolved(k + 1, plan.length, ds);
    if (ds.length < g.items.length) return { ...run, stopped: true };
    await pause();
  }
  return run;
}

/** A planned game's decisions graded again with it, fewer where the run was stopped part way. */
async function solvedFor<T extends { state: AdvisorState; h: HandRecord; r: ReplayedHand; street: Street; i: number }>(g: PlannedGame<T>, demand: PfOnDemand, ask: Ask, scope: GradeScope, opts: { signal?: AbortSignal; now?: () => number }): Promise<DecisionRecord[]> {
  const ds: DecisionRecord[] = [];
  const one: PfOnDemand = { node: (state, need) => demand.node({ ...state, pf_tree: g.tree }, need) };
  for (const w of g.items) {
    try {
      ds.push(await gradeDecision(w.h, w.r, w.street, w.i, ask, opts.now?.(), scope, one));
    } catch (e) {
      if (opts.signal?.aborted) return ds;
      throw e;
    }
  }
  return ds;
}
