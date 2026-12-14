// A tournament's preflop away from the stored spots, solved on demand in the browser (W18 item 6, 2026-12-14).
//
// A Practice tournament session is graded by a preflop solve only at the stored spots (practice/pfIcmStored.ts);
// elsewhere its preflop plays and grades by the chart with a heuristic risk premium. The worker can already solve any
// tournament's preflop in prize equity (engine/pf_icm_study.py, Study's Solver source), with the requests Study's cash
// solves use ("pf_unsolved", then "preflop_solve": {"run"} chunk by chunk, "export", "load"). This is what Practice needs
// to use it:
//  - icmDemandRefusal: why a spot can't be solved here, in words, before anything is asked (pf_icm_study.spec_of's own
//    limits: 2 to 9 players, no straddle, every stack at least 1.5bb after the ante and at most 250bb). The tree's size is
//    the worker's to judge (BROWSER_WORK, 70,000 nodes x seats): past it the worker answers "pf_none" with its reason.
//  - solveIcmSpot: the spot's solve held by the worker: a stored one, or one this browser kept handed back (askNode),
//    else run to its end (runPf: to 1.5 mbb a seat or 2,000 iterations), then exported and kept (IndexedDB "lizard-pf",
//    the newest PF_KEEP). The worker holds 3 solves (pf_icm_study.MAX_HELD), so a session asks again before each hand.
// Once a spot is held, its preflop nodes answer as a stored spot's do: Practice grades your decisions by the node as
// pfGrade.ts does at a stored spot, and an opponent's move is drawn from the solve (stateFor's `pf_play`; since this
// change engine/pf_icm_study.play draws from a finished solve run here as well as a stored one, and plays the chart's move
// while one is still running).
//
// How long (pf_icm_study.estimate_seconds in the browser, equal stacks, an ante of a big blind's share, ICM prizes;
// docs/ACCURACY.md 44.5): 2-4 players under 12 s, 5-6 players 13-33 s at 10-30bb (6 at 50bb 76 s), 7-9 players 22-44 s
// at 10-30bb, 9 at 50bb 66 s. The stored builds' native times run 2-3 times the estimate (they go to 1,500 iterations).

import type { AdvisorState } from "@/solver/protocol";
import { askNode, pfStatusOf, runPf, type PfAsk, type PfRun } from "@/features/study/pfSolve";

/** pf_icm_study.MIN_STACK / MAX_STACK: the solve's stack limits, bb (a seat's stack after the ante, and before) */
export const ICM_MIN_STACK = 1.5;
export const ICM_MAX_STACK = 250;

/** Why this spot's preflop can't be solved in the browser, in words, before asking; null where the worker is asked (it
 * may still refuse a tree too big for the browser, in its own words). `stacks`: every seat's, bb; `ante` a seat's, bb. */
export function icmDemandRefusal(players: number, stacks: readonly number[], ante = 0, straddle = false): string | null {
  if (!Number.isInteger(players) || players < 2 || players > 9) return "a tournament's preflop is solved for 2 to 9 players";
  if (straddle && players >= 3) return "a tournament's preflop is solved without a straddle";
  if (stacks.length !== players) return "every seat needs a stack";
  const short = Math.min(...stacks);
  if (short - ante < ICM_MIN_STACK) return `a stack of ${short}bb is too short to solve: at least ${ICM_MIN_STACK}bb after the ante`;
  const deep = Math.max(...stacks);
  if (deep > ICM_MAX_STACK) return `the solve takes stacks up to ${ICM_MAX_STACK}bb (one has ${deep}bb)`;
  return null;
}

/** Where a spot's solve stands once asked for. */
export type IcmHeld =
  | { kind: "held"; key: string; stored: boolean; iterations: number; mbb: number | null }
  | { kind: "refused"; why: string }
  | { kind: "stopped"; run: PfRun }
  | { kind: "failed"; why: string };

/** The game's root node as Study asks it: a tournament request (players, stacks, ante, payouts, field, bounties) with
 * the line and the cards dropped, so every preflop node of the table shares one solve. */
export function icmRoot(state: AdvisorState): AdvisorState {
  const out: AdvisorState = { ...state, street: "preflop", board: "", preflop: [], study: true, preflop_solve: true };
  for (const k of ["flop", "turn", "river", "pf_play"] as const) delete (out as Record<string, unknown>)[k];
  return out;
}

/**
 * Makes the worker hold the spot's preflop solve: a stored one or one kept in this browser at once, else solved here
 * chunk by chunk to its end (onUpdate after each; `stop()` returning true ends it after the chunk running, the worker
 * keeping what it has so a later call goes on from it). Resolves with what's held, or why not.
 */
export async function solveIcmSpot(
  ask: PfAsk,
  state: AdvisorState,
  version: string,
  { onUpdate, stop }: { onUpdate?: (run: PfRun) => void; stop?: () => boolean } = {},
): Promise<IcmHeld> {
  const root = icmRoot(state);
  let first;
  try {
    first = await askNode(ask, root, version);
  } catch (e) {
    return { kind: "failed", why: e instanceof Error ? e.message : String(e) };
  }
  const d = first.data;
  if (d.study === "pf_none") return { kind: "refused", why: typeof d.reason === "string" ? d.reason : "this spot can't be solved here" };
  if (d.study === "node") {
    const s = pfStatusOf(d);
    return { kind: "held", key: s?.key ?? "", stored: !!s?.stored, iterations: s?.iterations ?? 0, mbb: s?.mbb ?? null };
  }
  if (d.study !== "pf_unsolved") return { kind: "failed", why: typeof d.error === "string" ? d.error : `the worker answered ${String(d.study)}` };
  const run: PfRun = { game: typeof d.key === "string" ? d.key : "", base: root, it: 0, mbb: null, done: false, secs: 0, t0: Date.now(), running: true, stop: false, err: null };
  const done = await runPf(run, ask, version, {
    onUpdate: (r) => {
      if (stop?.()) r.stop = true;
      onUpdate?.(r);
    },
    refresh: async () => {},
  });
  if (done.err) return { kind: "failed", why: done.err };
  if (!done.done) return { kind: "stopped", run: done };
  return { kind: "held", key: done.game, stored: false, iterations: done.it, mbb: done.mbb };
}
