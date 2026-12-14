// Study's preflop Solver source (ROADMAP Phase 0; classic study.js's pf "solver": request, pfSolve, pfKeep, pfLoad):
// preflop, the node from the engine's class-level solve of the page's own game (gto/pf_study.py: every class's mix and
// EVs at that model's equilibrium, its flops valued by the flop library's realization) in place of the charts' mix.
// A game the engine holds no solve of answers "pf_unsolved" (the standard 6-max 100bb games are stored and answer at
// once); the page solves it only when asked, in chunks of PF_CHUNK seconds ("preflop_solve": {"run"}) one after
// another, with progress and Stop, asking the node shown again after each chunk so it converges in view. A finished
// solve is exported and kept in IndexedDB (at most PF_KEEP), and handed back to the worker ("load") once it no longer
// holds that game (a reload, another game solved since).
import type { AdvisorState } from "@/solver/protocol";
import type { SolveResult } from "@/solver/types";
import { studyRequest, type StudyHand } from "./studyState";
import { PF_CHUNK, pfCache, pfCacheKey, pfStatusOf } from "./pfStore";

export { PF_CHUNK, PF_ITERS, PF_KEEP, pfCache, pfCacheKey, pfFraction, pfMinutes, pfStalled, pfStatusOf, type PfKept, type PfStatus } from "./pfStore";

/** The page's game: its request without the line, so every preflop node of one table shares a solve. */
export function pfGame(h: StudyHand): string {
  const st: Record<string, unknown> = { ...studyRequest(h) };
  for (const k of ["preflop", "flop", "turn", "river", "board", "preflop_solve"]) delete st[k];
  return JSON.stringify(st);
}

/** The page's solver call for one request (its mode and signal bound). */
export type PfAsk = (state: AdvisorState) => Promise<SolveResult>;

/** A Study node's answer; a game the worker holds no solve of but this browser kept is handed back first. */
export async function askNode(ask: PfAsk, state: AdvisorState, version: string): Promise<SolveResult> {
  const r = await ask(state);
  if (r.data.study !== "pf_unsolved" || typeof r.data.key !== "string") return r;
  const k = pfCacheKey(version, r.data.key);
  const kept = await pfCache.get(k);
  if (!kept?.blob) return r;
  const r2 = await ask({ ...state, preflop_solve: { load: kept.blob, iterations: kept.it } });
  if (r2.data.study === "node") return r2;
  // (another tree's, or not a solve: dropped, and the game offered as unsolved)
  if (r2.data.study === "pf_unsolved") await pfCache.del(k);
  return r;
}

/** A solve run from the page: chunk after chunk until done, stopped or failed. */
export interface PfRun {
  game: string;
  /** the request it runs (a node of the game) */
  base: AdvisorState;
  it: number;
  mbb: number | null;
  target?: number;
  max?: number;
  done: boolean;
  /** seconds since it started */
  secs: number;
  t0: number;
  running: boolean;
  /** Stop asked: it ends once the chunk running answers (the worker keeps the solve, so Continue goes on from it) */
  stop: boolean;
  err: string | null;
}

export const newRun = (h: StudyHand): PfRun => ({
  game: pfGame(h),
  base: studyRequest(h),
  it: 0,
  mbb: null,
  done: false,
  secs: 0,
  t0: Date.now(),
  running: true,
  stop: false,
  err: null,
});

/** Runs a game's solve: a chunk, its status into the run (onUpdate), the node shown asked again (refresh), until done
 * or stopped; a finished solve is exported and kept. */
export async function runPf(
  run: PfRun,
  ask: PfAsk,
  version: string,
  { onUpdate, refresh }: { onUpdate: (run: PfRun) => void; refresh: () => Promise<void> },
): Promise<PfRun> {
  run.running = true;
  onUpdate(run);
  while (!run.stop) {
    let r: SolveResult;
    try {
      r = await ask({ ...run.base, preflop_solve: { run: PF_CHUNK } });
    } catch (e) {
      run.err = e instanceof Error ? e.message : String(e);
      break;
    }
    const s = r.data.study === "pf_progress" ? pfStatusOf(r.data) : null;
    if (!s) {
      run.err = typeof r.data.error === "string" ? r.data.error : typeof r.data.reason === "string" ? r.data.reason : "the solve gave no progress";
      break;
    }
    Object.assign(run, { it: s.iterations, mbb: s.mbb ?? null, target: s.target_mbb, max: s.max_iterations, done: s.done, secs: (Date.now() - run.t0) / 1000 });
    onUpdate(run);
    if (run.done || run.stop) break;
    await refresh();
  }
  run.running = false;
  onUpdate(run);
  await refresh();
  if (run.done && !run.err) {
    try {
      const r = await ask({ ...run.base, preflop_solve: { export: true } });
      const x = r.data;
      if (x.study === "pf_export" && typeof x.blob === "string" && typeof x.key === "string")
        await pfCache.put(pfCacheKey(version, x.key), { blob: x.blob, it: Number(x.iterations) || 0, mbb: typeof x.mbb === "number" ? x.mbb : null, at: Date.now() });
    } catch {
      /* (not kept: it solves again next time) */
    }
  }
  return run;
}
