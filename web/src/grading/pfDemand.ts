// A preflop game's solve run on demand for the grade, where no stored game answers: Analyze's batch (each game solved once
// for the hands played in it) and Practice's session (its game, solved beside the table). It is Study's Solver source on
// the same worker request (features/study/pfSolve.ts: "preflop_solve" {"run"} chunk after chunk, then {"export"} into the
// browser's "lizard-pf" store, handed back with {"load"} once the worker no longer holds it), held to a time budget and
// remembered per game, so a game is asked about once per run whatever number of decisions it has. Only a finished solve
// grades (pfGrade.ts readNode); anything else says why in words, and the decision keeps the chart's grade.
//
// Lazy: Analyze's grading and Practice's room import it when a game turns out not to be stored, so the first script
// doesn't carry it.
import type { AdvisorResponse, AdvisorState } from "@/solver/protocol";
import { SolverError, type SolveResult } from "@/solver/types";
import type { OwnTree } from "./pfLineSizes";
import { tableKey, type KeptGame } from "./pfPlan";
import { PF_CHUNK, pfCache, pfCacheKey, pfFraction, pfMinutes, pfStatusOf } from "@/features/study/pfStore";

/** The solver call for one request (its mode and signal bound). */
export type PfAsk = (state: AdvisorState) => Promise<SolveResult>;

/** Where a game's solve stands. */
export interface PfDemandStatus {
  /** pf_study Spec.key */
  key: string;
  /** the game in words (Spec.label) */
  label: string;
  /** "solving": chunks running; "ready": finished here or handed back from this browser's store; "stopped": the time
   * budget ran out part way (the worker keeps it, and the next run goes on from it while it does); "skipped": not started,
   * as it wouldn't fit (`why`); "failed": the worker said no or broke (`why`) */
  state: "solving" | "ready" | "stopped" | "skipped" | "failed";
  /** how a ready one was had: run here now, or handed back from this browser's store */
  how?: "solved" | "kept";
  it: number;
  mbb: number | null;
  target?: number;
  max?: number;
  /** seconds this run spent solving it */
  secs: number;
  /** the engine's estimate before it started, seconds */
  estimate: number;
  /** 0..1, as Study's bar reads it (pfFraction) */
  fraction: number;
  why?: string;
  /** stopped or not started for the time budget alone, or out of memory part way: another run can solve it */
  later?: true;
}

export interface PfDemandOptions {
  /** seconds of solving the whole demand may spend (Analyze's run budget); Infinity for none */
  budgetS: number;
  /** a game whose estimate is past this isn't started, seconds (Practice: what's sensible beside a table) */
  maxEstimateS?: number;
  /** seconds a chunk runs: the table's own requests wait behind one, so Practice's are short */
  chunkS?: number;
  signal?: AbortSignal;
  onStatus?: (s: PfDemandStatus) => void;
  now?: () => number;
  /** the solver build, for the games this browser kept from it (`kept`) */
  version?: string;
}

/** The node, or why a finished solve couldn't be had (pfGrade.ts PfAsked's `unsolved`), `later` where the time budget
 * alone stood in the way. */
export type PfDemandRead = SolveResult | { unsolved: string; later?: true };

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** How a chunk that broke leaves its game: Python's words for it, or, where the worker ran out of memory, plain ones, and
 * open to a later run, as the games solved before it hold some of that memory. */
const broke = (why: string): Pick<PfDemandStatus, "state" | "why" | "later"> =>
  /MemoryError/.test(why) ? { state: "failed", why: "the solver ran out of the memory a browser tab can give it", later: true } : { state: "failed", why };

/** Why a status grades nothing, in words. */
export function pfDemandWhy(s: PfDemandStatus, budgetS?: number): string {
  const game = `This game's preflop (${s.label})`;
  if (s.state === "solving") return `${game} is being solved in this browser (${pct(s.fraction)} of the way); until it finishes the charts grade.`;
  if (s.state === "stopped")
    return `${game} was being solved in this browser and stopped at ${budgetS !== undefined && Number.isFinite(budgetS) ? `this run's time budget of ${pfMinutes(budgetS)}` : "the time budget"}, ${pct(s.fraction)} of the way; it goes on from there next time.`;
  if (s.state === "skipped" || s.state === "failed") return `${game} wasn't solved: ${s.why ?? "no reason given"}.`;
  return `${game} was solved in this browser.`;
}

const unsolvedOf = (r: AdvisorResponse) => r.study === "pf_unsolved" && typeof r.key === "string";
const unfinished = (r: AdvisorResponse) => r.study === "node" && pfStatusOf(r)?.done === false;

/** A run's or a session's solves on demand. One per Analyze run (its budget) and one per Practice session and solver. */
export class PfDemand {
  /** seconds spent solving, over every game */
  usedS = 0;
  readonly games = new Map<string, PfDemandStatus>();
  private going = new Map<string, Promise<PfDemandStatus>>();
  private readonly now: () => number;

  constructor(
    private readonly ask: PfAsk,
    private readonly o: PfDemandOptions,
  ) {
    this.now = o.now ?? (() => Date.now());
  }

  /** The games this browser solved before for a grade and keeps, the newest first. */
  async kept(): Promise<KeptGame[]> {
    return this.o.version === undefined ? [] : ((await pfCache.games(this.o.version)) as { table: string; tree: OwnTree }[]).filter((g) => g.tree?.sizing === "chart");
  }

  /** Seconds of the budget left. */
  left(): number {
    return this.o.budgetS - this.usedS;
  }

  /** The node at `state` (a preflop-solve request), the game solved first where it must be, within the budget: Analyze's
   * way, which waits for it. */
  async node(state: AdvisorState): Promise<PfDemandRead> {
    const first = await this.askKept(state);
    if (!unsolvedOf(first.data) && !unfinished(first.data)) return first;
    const s = await this.solve(state, first);
    if (s.state !== "ready") return { unsolved: pfDemandWhy(s, this.o.budgetS), ...(s.later ? { later: true as const } : {}) };
    const again = await this.askKept(state);
    if (again.data.study === "node" && pfStatusOf(again.data)?.done) return again;
    return { unsolved: `This game's preflop (${s.label}) was solved, but the worker no longer holds it and this browser couldn't keep it.` };
  }

  /** The node if its game's solve is ready; else the solve is started beside whatever else asks (not waited for) and
   * why there's no grade yet is said: Practice's way, as the table goes on. */
  async nodeOrStart(state: AdvisorState): Promise<PfDemandRead> {
    const r = await this.askKept(state);
    if (!unsolvedOf(r.data) && !unfinished(r.data)) return r;
    const key = typeof r.data.key === "string" ? r.data.key : String(pfStatusOf(r.data)?.key ?? "");
    const known = this.games.get(key);
    if (known && known.state !== "solving") return { unsolved: pfDemandWhy(known, this.o.budgetS) };
    void this.solve(state, r).catch(() => undefined);
    const now = this.games.get(key);
    return { unsolved: now ? pfDemandWhy(now, this.o.budgetS) : "This game's preflop is being solved in this browser; until it finishes the charts grade." };
  }

  /** The node; a game the worker holds no solve of but this browser kept is handed back first (pfSolve.ts askNode's
   * way, without asking twice). */
  private async askKept(state: AdvisorState): Promise<SolveResult> {
    const r = await this.ask(state);
    if (!unsolvedOf(r.data)) return r;
    const k = pfCacheKey(r.provenance.solverVersion, String(r.data.key));
    const kept = await pfCache.get(k);
    if (!kept?.blob) return r;
    const r2 = await this.ask({ ...state, preflop_solve: { load: kept.blob, iterations: kept.it } });
    if (r2.data.study === "node") return r2;
    // (another tree's, or not a solve: dropped)
    if (r2.data.study === "pf_unsolved") await pfCache.del(k);
    return r;
  }

  /** A game's solve, once per demand: what it came to. `first`: the node's answer that found it unsolved. */
  solve(state: AdvisorState, first: SolveResult): Promise<PfDemandStatus> {
    const st = pfStatusOf(first.data);
    const key = typeof first.data.key === "string" ? first.data.key : String(st?.key ?? "");
    let p = this.going.get(key);
    if (!p) {
      p = this.run(key, state, first.data, first.provenance.solverVersion);
      this.going.set(key, p);
      // (a failure is said for this demand; a new one, a new run or a new solver, tries again)
    }
    return p;
  }

  private emit(s: PfDemandStatus): PfDemandStatus {
    this.games.set(s.key, s);
    this.o.onStatus?.({ ...s });
    return s;
  }

  private async run(key: string, state: AdvisorState, first: AdvisorResponse, version: string): Promise<PfDemandStatus> {
    const st = pfStatusOf(first);
    const label = typeof first.game === "string" ? first.game : (st?.label ?? key);
    const estimate = typeof first.estimate_s === "number" ? first.estimate_s : 0;
    const s: PfDemandStatus = { key, label, state: "solving", it: st?.iterations ?? 0, mbb: st?.mbb ?? null, target: st?.target_mbb, max: st?.max_iterations, secs: 0, estimate, fraction: 0 };
    s.fraction = pfFraction({ done: false, mbb: s.mbb, target: s.target, it: s.it, max: s.max });
    const left = this.o.budgetS - this.usedS;
    const mb = typeof first.estimate_mb === "number" ? first.estimate_mb : 0;
    const maxMb = typeof first.max_mb === "number" ? first.max_mb : Infinity;
    if (mb > maxMb) return this.emit({ ...s, state: "skipped", why: `its tree needs about ${Math.round(mb).toLocaleString()} MB, more than a browser tab can hold (${Math.round(maxMb).toLocaleString()} MB)` });
    // (an unfinished solve the worker holds goes on whatever its estimate: it's part paid for)
    const fresh = first.study === "pf_unsolved";
    if (fresh && this.o.maxEstimateS !== undefined && estimate > this.o.maxEstimateS)
      return this.emit({ ...s, state: "skipped", why: `it would take about ${pfMinutes(estimate)} here, past the ${pfMinutes(this.o.maxEstimateS)} this solves beside a table; Study can solve it` });
    if (fresh && estimate > left)
      return this.emit({ ...s, state: "skipped", later: true, why: `it would take about ${pfMinutes(estimate)} here, more than the ${pfMinutes(Math.max(0, left))} left of this run's time budget` });
    this.emit(s);
    const t0 = this.now();
    let stops = 0;
    for (;;) {
      if (this.o.signal?.aborted) throw new SolverError("cancelled", "cancelled");
      if (stops > 3) return this.emit({ ...s, state: "failed", why: "the solver kept stopping it" });
      if (this.usedS >= this.o.budgetS) return this.emit({ ...s, state: "stopped", later: true });
      const c0 = this.now();
      let r: SolveResult;
      try {
        r = await this.ask({ ...state, preflop_solve: { run: this.o.chunkS ?? PF_CHUNK } });
      } catch (e) {
        if (this.o.signal?.aborted || (e instanceof SolverError && e.kind === "cancelled")) {
          if (this.o.signal?.aborted) throw e;
          // (the table's own stop can land on a chunk: the worker keeps the solve, so it goes on)
          stops++;
          continue;
        }
        return this.emit({ ...s, ...broke(e instanceof Error ? e.message : String(e)) });
      } finally {
        this.usedS += (this.now() - c0) / 1000;
        s.secs = (this.now() - t0) / 1000;
      }
      if (r.data.cancelled) {
        stops++;
        continue;
      }
      stops = 0;
      const p = r.data.study === "pf_progress" ? pfStatusOf(r.data) : null;
      if (!p) {
        const why = typeof r.data.reason === "string" ? r.data.reason : typeof r.data.error === "string" ? r.data.error : "the solve gave no progress";
        return this.emit({ ...s, ...broke(why) });
      }
      Object.assign(s, { it: p.iterations, mbb: p.mbb ?? null, target: p.target_mbb, max: p.max_iterations });
      s.fraction = pfFraction({ done: p.done, mbb: s.mbb, target: s.target, it: s.it, max: s.max });
      if (p.done) break;
      this.emit({ ...s });
    }
    // (kept in this browser for the next run and for Study: a cache, so a failure costs only a solve next time)
    try {
      const x = (await this.ask({ ...state, preflop_solve: { export: true } })).data;
      if (x.study === "pf_export" && typeof x.blob === "string" && typeof x.key === "string")
        await pfCache.put(pfCacheKey(version, x.key), { blob: x.blob, it: Number(x.iterations) || 0, mbb: typeof x.mbb === "number" ? x.mbb : null, at: Date.now(), game: { table: tableKey(state), tree: state.pf_tree ?? null } });
    } catch {
      /* (not kept: solved again next time) */
    }
    return this.emit({ ...s, state: "ready", how: "solved", fraction: 1 });
  }
}

/** The kept solve's state for a game a node came back from the store with, for the status line. */
export const keptStatus = (r: AdvisorResponse): PfDemandStatus | null => {
  const st = pfStatusOf(r);
  if (!st || !st.cached || !st.done) return null;
  return { key: st.key, label: st.label, state: "ready", how: "kept", it: st.iterations, mbb: st.mbb ?? null, secs: 0, estimate: 0, fraction: 1 };
};
