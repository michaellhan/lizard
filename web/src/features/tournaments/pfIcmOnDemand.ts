// A tournament's preflop away from the stored spots, solved on demand in the browser (W18 item 6, 2026-12-14;
// docs/ACCURACY.md 44.5).
//
// Practice and Analyze solve a game no stored solve is of with W17's on-demand path (grading/pfDemand.ts: the worker's
// "pf_unsolved", then "preflop_solve": {"run"} chunk by chunk, "export" into this browser's "lizard-pf" store, "load"
// once the worker no longer holds it). A tournament's request goes to engine/pf_icm_study.py on the worker, which takes
// those same requests and solves the spot in prize equity (chip EV: winner takes all, one prize). What's left here is
// what the page must know before asking: the spots pf_icm_study.spec_of refuses for its own limits, in words, so a
// session isn't offered a solve that can't run. The tree's size is the worker's to judge (BROWSER_WORK, 70,000 nodes x
// seats): past it the worker answers "pf_none" with its reason, which the grade says (pfGrade.ts readNode).
//
// How long (pf_icm_study.estimate_seconds in the browser, equal stacks, an ante of a big blind's share, ICM prizes;
// docs/ACCURACY.md 44.5): 2-4 players under 12 s, 5-6 players 13-33 s at 10-30bb (6 at 50bb 76 s), 7-9 players 22-44 s
// at 10-30bb, 9 at 50bb 66 s. The stored builds' native times run 2-3 times the estimate (they go to 1,500 iterations).
// No import: practice.ts's pfBlocked asks it for every session's setup.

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
