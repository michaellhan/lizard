// Derive an answer's provenance from the Advisor's response. The rule: never present a number without saying
// what produced it (library / live solve / charts / heuristic rules) and how close to equilibrium it is.
import { describeLock, type Lock } from "@/features/study/locks";
import type { AdvisorResponse, OffSolution } from "./protocol";
import { abstractionWords, flopModelOf } from "./abstraction";
import { bunchingWords } from "./bunching";
import { singleSizeWords } from "./singleSize";
import { treeWords } from "./treeDepth";
import { PF_FORCED_WORDS } from "./pfForcedWords";
import type { ConvergenceBand, Provenance, ResultSource, SolveMode, TransportKind } from "./types";

export interface ProvenanceContext {
  mode: SolveMode;
  transport: TransportKind;
  solverVersion: string;
  partial: boolean;
  now?: number;
}

const FALLBACK_SOURCES: Record<string, ResultSource> = {
  rules: "rules",
  chart: "charts",
  charts: "charts",
  equity: "equity",
};

/** The Advisor's top-level `approximate` ({source, label}): an answer read at once, before or instead of a solve. */
function approximateOf(r: AdvisorResponse): { source?: string; label?: string } | null {
  const a = r.approximate;
  return a && typeof a === "object" ? (a as { source?: string; label?: string }) : null;
}

/** Read from the flop library's stored turn strategies: the Advisor marks these approximate {source: "store"} (an
 * answer at once) or top-level source "store" (Study's runouts). Not solver.by "the flop library": Advisor._study_near
 * sets that too, on a flop read off the nearest stored flops. */
function isStoredTurn(r: AdvisorResponse): boolean {
  return approximateOf(r)?.source === "store" || r.source === "store";
}

const said = (r: AdvisorResponse, s: string) => (r.notes ?? []).some((n) => n.includes(s));
/** a seat's own all-in from the push/fold equilibrium (advisor.py _push) */
const OWN_JAM = "all-in, range from the push/fold equilibrium";

/** The answer's action names: a node of Study's has them as words. */
const actionNames = (r: AdvisorResponse) => (Array.isArray(r.actions) ? (r.actions as unknown[]) : []).map((a) => (typeof a === "string" ? a : (a as { action?: string }).action));

/** The chart with a raise the push/fold equilibrium has made an all-in: it still calls by the chart, so it's the chart's
 * answer with one action from the model. */
const chartWithJam = (r: AdvisorResponse) => said(r, OWN_JAM) && actionNames(r).includes("call");

/** At 12bb or less a first-in hand jams or folds from the push/fold equilibrium (_push), and a call of a jam from such a
 * range is priced by equity against it (_vs_jam). Neither is a chart, a solve of the game, or an EV. */
const isPushFold = (r: AdvisorResponse) =>
  (said(r, OWN_JAM) && !chartWithJam(r)) || (said(r, "facing an all-in, call when equity beats the pot odds") && said(r, "jam range: push/fold equilibrium"));

/** The preflop sources that answer the advice itself, before any solve is asked for (Study's Charts, Practice's opponents,
 * a grade's first reading): the charts, and over limpers or a raise and its callers the stored multiway solve that answers in their place. */
export const chartLike = (s: string | null | undefined): boolean => s === "charts" || s === "limped-solve";

export function sourceOf(r: AdvisorResponse): ResultSource {
  if (r.profile_solve || r.study === "profile_progress") return "profile-solve";
  if (r.node_lock || r.study === "nodelock_progress") return "node-lock";
  if (r.fallback) return FALLBACK_SOURCES[r.fallback] ?? "rules";
  if (r.precomputed) return "library";
  if (isStoredTurn(r)) return "library-turn";
  if (typeof r.pf_solve === "object" || r.study === "pf_progress") return "preflop-solve";
  if (r.street === "preflop") return r.pf_limped ? "limped-solve" : isPushFold(r) ? "push-fold" : "charts";
  // approximate {source}: "solve" with no solver.by is this street's own solve stopped at a look (advisor.py
  // _study_look) or one cut to fit Quick; "solve" with solver.by is a read of an earlier decision's solve on this
  // street (_study_mw_prev), and "near", "prev", "unraked", "offtree" are reads of other solutions: answers at once, as
  // is a triage read marked "approx" (Advisor.instant on the street's own solve: a mix and no EVs, nothing solved for it)
  const approx = approximateOf(r);
  if (approx) return approx.source === "solve" && !r.solver?.by && r.triage?.source !== "approx" ? "live" : "instant";
  // 5+ players after the flop in a pot limped into, or raised and called: the multiway solve's own play there
  if (r.mw_limped) return "limped-solve";
  // 5+ players on the flop or turn: a Monte Carlo heuristic, not a solve (3-way and 4+ way rivers say solved: true)
  if (r.multiway && !r.solved && !r.solver) return "rules";
  if (r.solver && typeof r.solver.iterations === "number" && r.solver.iterations > 0) return "live";
  return "unknown";
}

/** A borrowed library spot's description ("" when it has none), or null when the answer's spot is its own. */
function borrowedOf(r: AdvisorResponse): string | null {
  const b = r.precomputed?.borrowed;
  if (!b || typeof b !== "object") return null;
  const text = (b as { text?: unknown }).text;
  return typeof text === "string" ? text : "";
}

/** The borrowed spot is this pot's own spot as built on older charts (engine/mw_near.py: precomputed.borrowed.built), not
 * another table's: its text says so in full ("this spot as built on the charts of 2026-11-16, which have changed since:
 * BB's range differs from this pot's by 7.5% of its weight; ..."). */
function builtOf(r: AdvisorResponse): boolean {
  const b = r.precomputed?.borrowed;
  return !!b && typeof b === "object" && !!(b as { built?: unknown }).built;
}

/** advisor.py's notes on how an earlier street narrowed the ranges this answer starts from, when it wasn't (only) a
 * settled solve. An earlier street's narrowing solve runs on a time budget, so on a slow or busy device it stops short and
 * the ranges lean on the rules, by how short: the same spot then gives different ranges from one run to the next (a
 * heads-up river's SB: 247 combos behind a flop narrowing at 55 iterations, 118-126 behind settled ones). */
const UNSETTLED_NOTE = /^(\w+): the solve that narrows ranges is ([\d.]+)% of the pot from equilibrium \((\d+) iterations\), so ranges follow it (\d+)%/;
const RULES_NOTE = /^(\w+): ranges narrowed by simple betting rules/;
const MW_RULES_NOTE = /^([\w, ]+): multiway, ranges narrowed by simple betting rules/;
/** A 3-way street narrowed through a solve (your advice's, the 3-way library's, or one from the street's start) followed
 * only in part, by how settled it was (advisor.py _mw_walk, trust_of): the rest is the betting rules'. */
const MW_PARTIAL_NOTE = /^(\w+): 3-way, ranges narrowed through (.+?) \((\d+) iterations, ([\d.]+)% of the pot from equilibrium: followed (\d+)%/;

/** One line the answer's ranges left the solves on (advisor.py off_solution), in words (index.html offText). */
function offOne(o: OffSolution): string {
  return o.why === "rare"
    ? `${o.pos}'s ${o.action} on the ${o.street} is ${(o.share ?? 0) < 0.5 ? "never" : `only ${o.share}%`} in the solve, so their range from there is the betting rules'${o.resolved ? " and the play after it is solved again from there" : ""}`
    : o.why === "filled"
      ? o.street === "preflop"
        ? `${o.pos}'s preflop line isn't in the charts, so their range is the hands that take its last action`
        : `${o.pos}'s ${o.street} line left ${o.combos} combos, so their range is filled out with the rest of their ${o.street} range`
      : o.why === "rules"
        ? `the ${o.street} is narrowed by the betting rules, not solved`
        : `the ${o.street} solve hadn't settled, so ranges follow it ${o.trust}% and the betting rules the rest`;
}

const offOf = (r: AdvisorResponse): OffSolution[] => (Array.isArray(r.off_solution) ? r.off_solution.filter((o) => o && typeof o === "object") : []);
const widenedOf = (r: AdvisorResponse): string[] => (Array.isArray(r.widened) ? r.widened.filter((w): w is string => typeof w === "string") : []);

/** Why the ranges behind an answer aren't all the solve's (index.html offText); null where they are. */
export function offText(r: AdvisorResponse): string | null {
  const off = offOf(r);
  return off.length ? [...new Set(off.map(offOne))].join("; ") : null;
}

/** A narrowing solve that hadn't settled, its ranges followed less than this (%), leaves them mostly the betting rules'
 * (advisor.py trust_of): the answer leans on the rules. Followed this much or more, they're mostly the solve's. */
export const LEAN_TRUST = 50;

/** A line read by the betting rules with nothing solved after it: a street they narrowed (a Quick answer's earlier
 * street), a line the solve rarely plays whose play after it wasn't solved again, or a narrowing solve followed under
 * LEAN_TRUST. */
const byRules = (o: OffSolution) => o.why === "rules" || (o.why === "rare" && !o.resolved) || (o.why === "unsettled" && typeof o.trust === "number" && o.trust < LEAN_TRUST);

/** advisor.py's notes that say the same where off_solution doesn't list it (a 3-way street's narrowing): a street the
 * rules narrowed, or a narrowing solve followed under LEAN_TRUST. */
function notedRules(n: string): boolean {
  if (RULES_NOTE.test(n) || MW_RULES_NOTE.test(n)) return true;
  const u = UNSETTLED_NOTE.exec(n);
  if (u) return Number(u[4]) < LEAN_TRUST;
  const mw = MW_PARTIAL_NOTE.exec(n);
  return mw ? Number(mw[5]) < LEAN_TRUST : false;
}

/** Whether the ranges this answer is solved on lean on the betting rules where the solves don't reach (advisor.py
 * off_solution, widened, notes): a street they narrowed, an opponent's line the solve rarely plays whose range is theirs,
 * or an earlier street's narrowing solve that settled so little its ranges are mostly theirs. The answer can still be a
 * settled solve, but of a spot its own solve never reaches as these ranges have it. The one test of it: the live drill
 * refuses such an answer and every grade stops at Inaccuracy on it short of a clear blunder (grading/basis.ts). A narrowing
 * followed LEAN_TRUST% or more is said (rangesOffOf) but doesn't lean. */
export function leansOnRules(r: AdvisorResponse): boolean {
  return offOf(r).some(byRules) || widenedOf(r).length > 0 || (Array.isArray(r.notes) ? r.notes : []).some((n) => typeof n === "string" && notedRules(n));
}

/** The ranges behind an answer in words, where an earlier street or an opponent's rare line had them narrowed by the
 * betting rules in part or whole; null where every street before was solved and settled (or there was none) and every
 * line on the way is one the solve plays. */
export function rangesOffOf(r: AdvisorResponse): string | null {
  const out: string[] = [];
  // streets the notes already say the rules narrowed, which off_solution lists again
  const ruled = new Set<string>();
  for (const n of r.notes ?? []) {
    const u = UNSETTLED_NOTE.exec(n);
    const rules = RULES_NOTE.exec(n) ?? MW_RULES_NOTE.exec(n);
    const mw = MW_PARTIAL_NOTE.exec(n);
    if (mw && Number(mw[5]) < 100) out.push(`the ${mw[1]}'s 3-way narrowing solve stopped ${mw[4]}% of the pot from equilibrium after ${mw[3]} iterations, so the ranges follow it ${mw[5]}% and the betting rules the rest, and can differ from run to run`);
    else if (u) out.push(`the ${u[1]}'s narrowing solve stopped ${u[2]}% of the pot from equilibrium after ${u[3]} iterations on its time budget, so the ranges follow it ${u[4]}% and the betting rules the rest, and can differ from run to run`);
    else if (rules) {
      ruled.add(rules[1]!);
      out.push(`ranges through the ${rules[1]} from the betting rules, not a solve`);
    }
  }
  // the lines read by the rules (off_solution), where a note didn't say so already: a street they narrowed, a rare line
  // with nothing solved after it, and any rare line of a seat whose range here they widened (advisor.py `widened`)
  const widened = widenedOf(r);
  const rare = new Set<string>();
  for (const o of offOf(r)) {
    if (o.why === "rules" && !(o.street && ruled.has(o.street))) out.push(offOne(o));
    else if (o.why === "rare" && (!o.resolved || (o.pos !== undefined && widened.includes(o.pos)))) {
      out.push(offOne(o));
      if (o.pos !== undefined) rare.add(o.pos);
    }
  }
  const unsaid = widened.filter((w) => !rare.has(w));
  if (unsaid.length) out.push(`${[...new Set(unsaid)].join(" and ")}'s range here comes from the betting rules on a line the solve rarely plays`);
  return out.length ? [...new Set(out)].join("; ") : null;
}

/** Band of a measured exploitability (% of the pot), as the classic app draws it (index.html convergence()). */
export function bandOf(exploitabilityPct: number, solverApproximate = false): ConvergenceBand {
  if (solverApproximate) return "approximate";
  return exploitabilityPct < 3 ? "converged" : exploitabilityPct < 10 ? "fair" : "rough";
}

export function provenanceOf(r: AdvisorResponse, ctx: ProvenanceContext): Provenance {
  const source = sourceOf(r);
  const approx = approximateOf(r);
  // a library spot borrowed from another table size (flop_library / mw_library info().borrowed): approximate, "that
  // spot read as this one"; its exploitability is that spot's, on its own ranges
  const borrowed = borrowedOf(r);
  // a stored turn's, an answer at once's or a borrowed spot's solver numbers are another solve's (the flop entry, the
  // previous street's solve, another table's spot), which do not describe this answer: not shown. The label says what
  // it was read from.
  const sv = source === "library-turn" || source === "instant" || borrowed !== null ? {} : (r.solver ?? {});
  const p: Provenance = {
    source,
    approximate:
      Boolean(sv.approximate) ||
      Boolean(approx) ||
      borrowed !== null ||
      chartLike(source) ||
      source === "push-fold" ||
      source === "rules" ||
      source === "equity" ||
      source === "library-turn" ||
      source === "instant" ||
      ctx.partial,
    // (a triage solve is Quick whatever the request's budgets said: Advisor.triage sets its own)
    mode: r.triage?.source === "quick" ? "quick" : ctx.mode,
    transport: ctx.transport,
    solverVersion: ctx.solverVersion,
    partial: ctx.partial,
    receivedAt: ctx.now ?? Date.now(),
  };
  if (r.triage?.confidence) p.confidence = r.triage.confidence;
  if (typeof sv.exploitability_pct === "number") {
    p.exploitabilityPct = sv.exploitability_pct;
    p.band = bandOf(sv.exploitability_pct, Boolean(sv.approximate));
  }
  if (typeof sv.target_pct === "number") p.targetPct = sv.target_pct;
  if (typeof sv.iterations === "number") p.iterations = sv.iterations;
  const secs =
    typeof sv.seconds === "number" ? sv.seconds : typeof sv.solve_seconds === "number" ? sv.solve_seconds : r.seconds;
  if (typeof secs === "number") p.seconds = secs;
  if (r.precomputed && typeof r.precomputed.spot === "string") p.librarySpot = r.precomputed.spot;
  if (typeof r.fallback_reason === "string") p.fallbackReason = r.fallback_reason;
  if (typeof approx?.label === "string") p.approximateLabel = approx.label;
  else if (borrowed !== null)
    p.approximateLabel = builtOf(r) && borrowed ? borrowed : `another table's spot read as this one${borrowed ? ` (${borrowed})` : ""}`;
  // (why it's approximate where no target was missed: a Quick 3-way flop's small game, ranges from a spot built on older
  // charts; engine/mw_quick.py, mw_near.py)
  const why = typeof r.solver?.approximate_reason === "string" ? r.solver.approximate_reason.trim() : "";
  if (why && r.solver?.approximate) {
    p.approximateReason = why;
    if (!p.approximateLabel?.includes(why)) p.approximateLabel = p.approximateLabel ? `${p.approximateLabel}; ${why}` : why;
  }
  if (r.multiway) p.multiway = true;
  // ranges entering this street that are partly or wholly the betting rules: the answer stands on them, so it's approximate
  const off = rangesOffOf(r);
  if (off && source !== "rules" && !chartLike(source) && source !== "push-fold") {
    p.approximate = true;
    p.approximateLabel = p.approximateLabel ? `${p.approximateLabel}; ${off}` : off;
    // (kept on its own as well, said beside a grade)
    p.rangesOff = off;
  }
  // (a grade can't condemn a line on ranges the rules gave, short of a clear blunder: grading/basis.ts)
  if (source !== "rules" && !chartLike(source) && source !== "push-fold" && leansOnRules(r)) p.leansOnRules = true;
  // a true node lock (engine/study_lock.py): the lock in words and what the tree it's solved on abstracts
  if (r.node_lock) {
    p.lock = [r.node_lock.words, ...(r.node_lock.also ?? []).map((x) => x.words)].join("; ");
    p.view = `${r.node_lock.abstraction} ${r.node_lock.scope}`;
    // held from the street before: that street's tree plays this one more coarsely (engine/study_lock.py reach_back)
    if (r.node_lock.reach) {
      const held = `held in the ${r.node_lock.reach}'s solve, which plays this street more coarsely than its own`;
      p.approximate = true;
      p.approximateLabel = p.approximateLabel ? `${p.approximateLabel}; ${held}` : held;
    }
  }
  // a profile re-solve (engine/profile_solve.py): the profile in words, held at every decision of theirs, and its scope
  const prof = r.profile_solve;
  if (prof) {
    p.lock = `${prof.words}, held at every decision of theirs and the rest re-solved: the best response to it across the tree, not an equilibrium`;
    if ("scope" in prof) p.view = prof.scope;
    else p.view = `re-solved on the ${prof.streets.join(" and ")}`;
  }
  // a lock's answer is the best response to it, on the solve (advisor.py _advise_at, "locked": {seat: {key: number}});
  // a profile re-solve's `locked` names the same profile, said above
  const locked = !prof && r.locked && typeof r.locked === "object" ? Object.entries(r.locked as Record<string, Lock>) : [];
  // (preflop, on the charts' strategy: in the preflop words)
  if (locked.length) {
    p.lock = `best response to ${locked.map(([seat, l]) => `${seat} ${describeLock(l, r.street === "preflop")}`).join("; ")}, not an equilibrium re-solve`;
    // (advisor.py `villain_range_combos`, `widened`: a line the read rarely reaches can leave few combos, or the rules' value hands)
    const combos = typeof r.villain_range_combos === "number" ? `against ${r.villain_range_combos.toFixed(1)} combos as the read leaves them` : "";
    const added = Array.isArray(r.widened) && r.widened.length ? "their range is the solve's with the rules' value hands added" : "";
    if (combos || added) p.lockRange = [combos, added].filter(Boolean).join(", ");
  }
  // optimize_sizes (advisor.py _optimize_sizes): the sizes this answer bets were picked by a first, shorter solve of the
  // street over a wide menu, whose distance from equilibrium isn't reported; the figures below are the second solve's
  if (Array.isArray(r.sizes_kept) && r.sizes_kept.length)
    p.sizing = `${r.street ?? "street"} bet sizes ${(r.sizes_kept as string[]).join(", ")} chosen by a first solve over a wide menu (one street deep, one raise)`;
  // a raise cap or tree cap the request set (engine/tree_depth.py): the game solved, so it's said with the figure measured in it
  const tree = source === "live" || source === "node-lock" || source === "profile-solve" ? treeWords(r.tree) : null;
  if (tree) p.tree = tree;
  // the ranges entering the flop weighed by the preflop folds (engine/bunching.py): which folds, and that runouts aren't
  const bunch = source === "live" || source === "node-lock" ? bunchingWords(r.bunching) : null;
  if (bunch) p.bunching = bunch;
  // a single-size answer (engine/single_size.py): the one-size tree it's on, whether stored or solved live on it
  const ss = singleSizeWords(r.single_size, r.street);
  if (ss) p.singleSize = ss;
  // a heads-up flop's figure is in its own smaller game: what that game's flop gave up in the full one (ACCURACY section 21)
  const abs = abstractionWords(flopModelOf(r, source, p.mode, ctx.transport));
  if (abs) p.abstraction = abs;
  if (source === "preflop-solve") preflopSolveOf(r, p);
  if (source === "limped-solve") {
    p.approximateLabel = r.pf_limped?.open || r.mw_limped?.raised ? RAISED_WHY : LIMPED_WHY;
    p.view = r.mw_limped ? `${r.mw_limped.players} players in, read from its play after the flop${r.mw_limped.near ? ", at the nearest line it plays" : ""}` : limpedWords(r.pf_limped);
  }
  const tm = tournamentModelOf(r, source);
  if (tm) {
    p.tournament = tm;
    const evIn = evInOf(r, source);
    if (evIn) p.evIn = evIn;
  }
  // a chip answer from the push/fold model: which part of it, so it isn't read as a chart's mix, nor taken for another
  // model beside a tournament's push/fold (chips: pf_classes._fictitious_play, callers alike and one of them calling)
  else if (source === "push-fold") p.view = said(r, OWN_JAM) ? "jam-or-fold equilibrium in chips, by hand class, one caller assumed" : "a call priced by equity against the jam's push/fold range";
  else if (source === "charts" && said(r, OWN_JAM)) p.view = "the chart, its all-in from the push/fold equilibrium in chips";
  return p;
}

/** Why the multiway solve is approximate, wherever it answers (engine/pf_limped.py, engine/mw_limped.py, docs/ACCURACY.md sections 52 and 53). */
export const LIMPED_WHY = "a sampled solve with hands grouped after the flop, against limpers holding the pool's limping range";
export const RAISED_WHY = "a sampled solve with hands grouped after the flop, against a raiser and callers holding a loose live game's ranges";

/** What it solved, in words: who came in and for how much, the depths read, the rake, and
 * whether the line is the nearest one it plays. */
function limpedWords(l: AdvisorResponse["pf_limped"]): string {
  const at = (l?.depths ?? []).map((d) => `${d}bb`).join(" and ");
  const who = l?.open ? `a raise to ${l.open}bb and ${l.limpers} caller` : `${l?.limpers ?? "?"} limper`;
  return [`${who}${l?.limpers === 1 ? "" : "s"}${l?.straddle ? " under a straddle" : ""}, solved to the river${at ? ` at ${at}` : ""}`, l?.raked ? "5% rake capped at 3bb" : "no rake", l?.near ? "read from the nearest line it plays" : null].filter(Boolean).join(", ");
}

/** A preflop solve's distance a seat, mbb, per hand dealt. The solver adds it up with a deal where another player holds one
 * of yours counted as worth 0 (pf_game.py exploitability), so its own figure is that share short of it: each opponent's two
 * cards miss yours in 1,225 of 1,326 (docs/ACCURACY.md 49). With no count of players it's left as the solver's. */
export const perHandDealt = (mbb: number, players: unknown): number => (typeof players === "number" && players >= 2 && players <= 10 ? mbb / (1225 / 1326) ** (players - 1) : mbb);

/** A preflop solve's node (pf_study.Solve.node): its distance in mbb/hand a seat, where its solve came from, and
 * approximate while the solve isn't finished or on a line it rarely or never plays (its "rough"). */
function preflopSolveOf(r: AdvisorResponse, p: Provenance): void {
  const st = (typeof r.pf_solve === "object" && r.pf_solve ? r.pf_solve : {}) as { mbb?: unknown; done?: unknown; stored?: unknown; cached?: unknown; key?: unknown };
  if (typeof st.mbb === "number") p.mbbPerHand = perHandDealt(st.mbb, r.players);
  // (the game's identity, for a grade's version: grading/version.ts; stored, or run in this browser now or before)
  if (typeof st.key === "string" && /^[\w.-]+$/.test(st.key)) p.pfGame = `${st.key}:${st.stored === true ? "stored" : "solved"}`;
  // Lizard's preflop solver (engine/pf_solve.py) names its model and, past 6 players, the tree's limits; upstream's names neither
  const view: string[] = [];
  // (a solve whose flop pots have values of their own says where they're from: engine/pf_potvals.py; lz4's are fitted)
  if (typeof r.pf_model === "string") view.push(`${r.pf_model}: ${typeof r.pf_values === "string" ? r.pf_values : "flop values fitted to published 6-max 100bb solves"}, still approximate`);
  if (typeof r.pf_limits === "string") view.push(r.pf_limits);
  // what the game adds to the stored grid's kind (engine/pf_solve.py Spec.tree_notes): own stacks, limps from any seat,
  // opens by position, a fuller 7-9 handed tree, the charts' raise sizes; each in its own words
  if (Array.isArray(r.pf_tree)) for (const t of r.pf_tree) if (typeof t === "string") view.push(t);
  // an ante or a straddle (engine/pf_solve.py Spec.forced_words), from the stored set with them where it's stored
  const forced = typeof r.pf_forced === "string" ? r.pf_forced : null;
  if (st.cached) view.push(...(forced ? [forced] : []), "solved earlier in this browser");
  else if (st.stored) view.push(forced ? `${PF_FORCED_WORDS}: ${forced}` : "precomputed");
  else {
    if (forced) view.push(forced);
    // (a game the page ran itself, for Study or a grade: grading/pfDemand.ts)
    if (r.study === "node" && st.done === true) view.push("run in this browser");
  }
  if (view.length) p.view = view.join(", ");
  if (r.study !== "node") return;
  if (!st.done) {
    p.approximate = true;
    p.approximateLabel = "the solve isn't finished: the numbers can still move";
  } else if (r.rough) {
    p.approximate = true;
    p.approximateLabel = `a line the solve rarely plays (the range gives up ${typeof r.regret_bb === "number" ? r.regret_bb.toFixed(3) : "?"}bb a hand to its best actions here): rough`;
  }
  // at or after a 3bet (engine/pf_solve.py AFTER_3BET, docs/ACCURACY.md section 18.7): the model's 3bet and 4bet pots
  // are its least certain values, measured off published solves' totals and a full solve's hands
  if (typeof r.pf_3bet === "string") {
    p.approximate = true;
    p.approximateLabel = p.approximateLabel ? `${p.approximateLabel}; ${r.pf_3bet}` : r.pf_3bet;
  }
}

/** What a tournament answer's numbers are in (ROADMAP Phase 7), from the engine's `tournament` block and notes: a
 * postflop solve pays prize equity (the engine never reads the chip-EV library for one), and so does Study's preflop
 * solve of a tournament (pf_icm_study); otherwise preflop, your own all-in is
 * the push/fold equilibrium in prize equity, a call of a jam is priced in prize equity, and anything else is the chip
 * chart with a risk premium; a fallback plays chips. Null for an answer that isn't a tournament's. */
export function tournamentModelOf(r: AdvisorResponse, source: ResultSource): string | null {
  const t = r.tournament;
  if (!t || typeof t !== "object") return null;
  const { note, bounties } = t as { note?: unknown; bounties?: { format?: unknown } };
  const notes = r.notes ?? [];
  const has = (s: string) => notes.some((n) => n.includes(s));
  const said = typeof note === "string" ? note : "";
  const solve = said.startsWith("tournament: no payouts")
    ? "chip-EV solve with bounties (no payouts given: the prizes taken as the bounties in play)"
    : said.includes("winner-take-all")
      ? "prize-equity solve (winner takes all: chips are prizes)"
      : "prize-equity solve (ICM)";
  // the tournament preflop solve (engine/pf_icm_study.py): every outcome of the class-level game paid in prize equity
  const pfSolve = said.startsWith("tournament: no payouts")
    ? "every outcome paid in chips plus the bounties won (no payouts given)"
    : said.includes("winner-take-all")
      ? "every outcome paid in chips (winner takes all: chips are prizes)"
      : "every outcome paid in prize equity (ICM, Malmuth-Harville), folded seats included";
  const what =
    source === "rules" || source === "equity"
      ? "a tournament, but the fallback plays chips"
      : source === "preflop-solve"
        ? pfSolve
      : source === "charts" || source === "push-fold"
        ? chartWithJam(r)
          ? "chip chart with a risk premium, its all-in from the push/fold equilibrium in prize equity"
          : has(OWN_JAM)
            ? "push/fold equilibrium in prize equity"
            : has("calling needs")
              ? "a call priced in prize equity"
              : "chip chart with a risk premium"
        : solve;
  const format = bounties && typeof bounties === "object" ? bounties.format : undefined;
  // a field over icm.MAX_PLAYERS is modelled by stand-ins (icm.field_stacks, compress_payouts): the note says so
  const modelled = /\((\d+) players modelled by (\d+)\)/.exec(said);
  return [
    what,
    modelled ? `${modelled[1]} players modelled by ${modelled[2]}` : null,
    format === "mystery" ? "mystery bounties at the average envelope (EV only: the draw's spread isn't modelled)" : typeof format === "string" ? `${format.toUpperCase()} bounties, proportional model (EV only: no bounty variance)` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** What a tournament answer's EVs are in. A solve's are chips worth as much prize equity (icm.Model.value), on another
 * base from chips won; a fallback's are its own chips. Bounties with no payouts are priced in chips, as a cash answer's. */
function evInOf(r: AdvisorResponse, source: ResultSource): Provenance["evIn"] {
  const note = (r.tournament as { note?: unknown } | undefined)?.note;
  if (typeof note === "string" && note.startsWith("tournament: no payouts")) return undefined;
  return source === "rules" || source === "equity" || source === "unknown" ? "chips" : "prize";
}

/** What an EV shown under this provenance is in, as it follows a number: "0.40bb", "0.40bb of prize equity". */
export const PRIZE_UNIT = "bb of prize equity";
export const evUnit = (p: Pick<Provenance, "evIn"> | null | undefined) => (p?.evIn === "prize" ? PRIZE_UNIT : "bb");

const LABELS: Record<ResultSource, string> = {
  library: "Precomputed solution",
  "library-turn": "Stored turn from the flop library",
  instant: "Answer at once",
  live: "Live solve",
  charts: "Preflop charts",
  "limped-solve": "Multiway solve",
  "preflop-solve": "Preflop solve (class-level model)",
  "push-fold": "Push/fold model (not a solve)",
  "best-response": "Exploiting an assumed profile (best response, not a solve)",
  "node-lock": "Node-locked equilibrium of the restricted game, not the unlocked equilibrium",
  "profile-solve": "Exploit re-solve against an assumed profile (not an equilibrium)",
  "plo-river": "Heads-up PLO4 solve of every combo from the street typed (a river; a turn and every river after it; or a flop and every turn and river after it): earlier streets aren't solved",
  rules: "Heuristic rules (not a solve)",
  equity: "Equity estimate (not a solve)",
  unknown: "Unlabelled",
};

/** What answered, in words ("Live solve", "Preflop charts"…). */
export const sourceLabel = (s: ResultSource): string => LABELS[s];

/** The bubble factor table's numbers (features/tournaments/icm.ts): no answer's, but the page's own port of the
 * engine's prize model, run on the setup (so an answer's own bubble factors are its row). */
export const ICM_TABLE_LABEL = "ICM (Malmuth-Harville), worked out in this page from the setup with the engine's prize model";

/** A kept line stands as what was said at the time: `describe` wrote it, so it opens with its source's words, and whatever
 * says otherwise didn't come from a grade. The charts are always said from here, so a restored record can't call them
 * anything else. (Its `transport` tells nothing: a decision with a build stamp is kept as "worker", for its version.) */
const keptWords = (p: Provenance) => (p.keptLabel && p.source !== "charts" && p.keptLabel.startsWith(LABELS[p.source]) ? p.keptLabel : null);

export function describe(p: Provenance): string {
  const kept = keptWords(p);
  if (kept) return kept;
  const parts = [p.source === "live" && p.mode === "quick" ? `${LABELS.live} (Quick)` : LABELS[p.source]];
  if (p.exploit) parts.push(p.exploit);
  if (p.lock) parts.push(p.lock);
  if (p.lockRange) parts.push(p.lockRange);
  if (p.sizing) parts.push(p.sizing);
  if (p.singleSize) parts.push(p.singleSize);
  if (p.tree) parts.push(p.tree);
  if (p.bunching) parts.push(p.bunching);
  if (p.librarySpot) parts.push(p.librarySpot);
  if (p.view) parts.push(p.view);
  if (p.tournament) parts.push(p.tournament);
  if (p.approximateLabel) parts.push(p.approximateLabel);
  // measured in the game the solver played (its bet menu and buckets), not the full game; for 3- and 4-way answers the
  // figure is the players' mean best-response gain (advisor.py), not a two-player exploitability
  if (p.exploitabilityPct !== undefined) {
    const what = p.multiway ? "mean best-response gain" : "from equilibrium";
    const band = p.band ? ` (${p.band}${p.band === "approximate" && p.targetPct !== undefined ? `, target ${p.targetPct}%` : ""})` : "";
    // (a best response to an assumed profile is never "solved": this figure is the equilibrium solve under it, on ranges the profile reshaped)
    if (p.source === "profile-solve") parts.push(`${p.exploitabilityPct.toFixed(p.exploitabilityPct < 0.01 ? 4 : 2)}% pot still gained by a best response to the profile (the re-solve's convergence)${band}`);
    else if (p.source === "node-lock") parts.push(`${p.exploitabilityPct.toFixed(2)}% pot exploitable in the restricted game, each player's best response keeping their own locks${band}`);
    else parts.push(p.source === "best-response" ? `${p.exploitabilityPct.toFixed(2)}% pot from equilibrium in the solve it's laid on${band}` : `${p.exploitabilityPct.toFixed(2)}% pot ${what} in the solved game${band}`);
  }
  if (p.abstraction) parts.push(p.abstraction);
  if (p.mbbPerHand !== undefined) parts.push(`${p.mbbPerHand.toFixed(2)} mbb/hand from equilibrium (a seat's average)`);
  if (p.iterations !== undefined) parts.push(`${p.iterations} iterations`);
  if (p.partial) parts.push(p.stopped ? "partial, stopped before it finished" : "in progress");
  else if (p.approximate) parts.push("approximate");
  if (p.confidence) parts.push(`${p.confidence} confidence`);
  return parts.join(" · ");
}

/** A PLO4 river's provenance (engine/plo/river/): exact on the tree it's given, so it says that tree, how far the solve got
 * and that nothing before the river is solved; the ranges are the reader's own, no solve's. A solve stopped short of its
 * target is approximate, however close it got. The figure is measured by an exact best response on that tree. */
const sizesWords = (s: { bets: readonly number[]; raises: readonly number[]; raiseCap: number; allIn: boolean }) => {
  const list = (xs: readonly number[]) => xs.map((x) => `${x}%`).join(", ") || "none";
  return `bets ${list(s.bets)} of the pot, raises ${list(s.raises)}, up to ${s.raiseCap} raise${s.raiseCap === 1 ? "" : "s"}${s.allIn ? ", all-in where the limit allows" : ""}`;
};

type PloSizes = { bets: readonly number[]; raises: readonly number[]; raiseCap: number; allIn: boolean };
type PloSample = { cards: number; of: number; maxError: number; meanError: number };

const rakeWords = (rake?: { pct: number; cap: number }) =>
  rake && rake.pct > 0 ? `rake ${rake.pct}% of the pot${Number.isFinite(rake.cap) ? ` up to ${rake.cap}bb` : ", no cap"}, paid by the winner` : "no rake";

const sampleWords = (s: { turns?: PloSample; rivers?: PloSample }, flop: boolean) => {
  const parts: string[] = [];
  const err = (x: PloSample) => `chance weights within ${(100 * x.maxError).toFixed(1)}% of exact for every matchup, ${(100 * x.meanError).toFixed(2)}% on average`;
  if (s.turns) parts.push(`${s.turns.cards} of the ${s.turns.of} turn cards (${err(s.turns)})`);
  if (s.rivers) parts.push(`${s.rivers.cards} of the ${s.rivers.of} river cards ${flop ? "after each turn" : ""} (${err(s.rivers)})`.replace("  ", " "));
  return `solved on a sample of ${parts.join(" and ")}, spread over ranks and suits: exploitability is measured in that smaller game, not the full one`;
};

export function ploRiverProvenance(r: {
  stop: "target" | "time" | "iterations" | "cancelled";
  iterations: number;
  seconds: number;
  exploitabilityPct: number;
  targetPct: number;
  sizes: PloSizes;
  /** a turn's: its river sizes and the river cards solved */
  turn?: { riverSizes: PloSizes; rivers: number };
  /** a flop's: its turn and river sizes and the turn cards solved */
  flop?: { turnSizes: PloSizes; riverSizes: PloSizes; turns: number };
  /** the rake taken, if any */
  rake?: { pct: number; cap: number };
  /** a sample of the cards after a flop or turn (engine/plo/sample.ts): an abstraction, so approximate */
  sample?: { turns?: PloSample; rivers?: PloSample };
  now?: number;
}): Provenance {
  const short = r.stop !== "target";
  const sampled = Boolean(r.sample && (r.sample.turns || r.sample.rivers));
  const label = { time: "the time budget ran out", iterations: "the iteration limit came first", cancelled: "cancelled", target: "" }[r.stop];
  const raking = rakeWords(r.rake);
  const samples = sampled ? `; ${sampleWords(r.sample!, Boolean(r.flop))}` : "";
  return {
    source: "plo-river",
    approximate: short || sampled,
    exploitabilityPct: r.exploitabilityPct,
    targetPct: r.targetPct,
    band: bandOf(r.exploitabilityPct, short || sampled),
    iterations: r.iterations,
    seconds: r.seconds,
    view: r.flop
      ? `a flop and its ${r.flop.turns} turn cards, every river after each, from the ranges typed, the flop at ${sizesWords(r.sizes)}, every turn at ${sizesWords(r.flop.turnSizes)}, every river at ${sizesWords(r.flop.riverSizes)}, ${raking}${samples}`
      : r.turn
        ? `a turn and its ${r.turn.rivers} river cards from the ranges typed, the turn at ${sizesWords(r.sizes)}, every river at ${sizesWords(r.turn.riverSizes)}, ${raking}${samples}`
        : `from the ranges typed, at ${sizesWords(r.sizes)}, ${raking}`,
    ...(short || sampled ? { approximateLabel: [short ? `short of its target: ${label}` : "", sampled ? "a sample of the cards, not every card" : ""].filter(Boolean).join("; ") } : {}),
    ...(sampled ? { approximateReason: "the solve is on a sample of the turn or river cards, not every card, so its numbers are a smaller game's" } : {}),
    mode: "accurate",
    transport: "worker",
    solverVersion: r.flop ? "Lizard PLO flop, turn and river, discounted CFR in TypeScript" : r.turn ? "Lizard PLO turn and river, discounted CFR in TypeScript" : "Lizard PLO river, discounted CFR in TypeScript",
    partial: false,
    receivedAt: r.now ?? Date.now(),
  };
}

/** The one-size view's badge (ROADMAP Phase 8): every row is a live solve of the street from the decision at Fast, so
 * the badge names how many are in, and the widest distance from equilibrium among them (a tie's tolerance). */
export function oneSizeProvenance(
  rows: readonly { exploitability_pct?: number }[],
  base: Pick<Provenance, "transport" | "solverVersion" | "receivedAt"> | null,
  opts: { total: number; done: boolean; targetPct?: number; seconds?: number },
): Provenance {
  const expl = rows.map((r) => r.exploitability_pct).filter((x): x is number => typeof x === "number");
  const p: Provenance = {
    source: "live",
    approximate: false,
    mode: "fast",
    transport: base?.transport ?? "worker",
    solverVersion: base?.solverVersion ?? "",
    partial: !opts.done,
    receivedAt: base?.receivedAt ?? Date.now(),
    view: `one-size view, ${rows.length} of ${opts.total} solves at Fast${expl.length > 1 ? " (the widest's distance shown)" : ""}`,
  };
  if (expl.length) {
    p.exploitabilityPct = Math.max(...expl);
    p.band = bandOf(p.exploitabilityPct, false);
  }
  if (opts.targetPct !== undefined) p.targetPct = opts.targetPct;
  if (opts.seconds !== undefined) p.seconds = opts.seconds;
  return p;
}
