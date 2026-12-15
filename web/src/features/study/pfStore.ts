// The preflop solves kept in this browser and the words for a solve's state: Study's Solver source (pfSolve.ts) and the
// grade's solves on demand (grading/pfDemand.ts) share them. Apart from pfSolve.ts so the grade's chunk doesn't carry
// Study's page state.
import { openDB, type IDBPDatabase } from "idb";
import type { AdvisorResponse } from "@/solver/protocol";

/** seconds a chunk runs; the iterations a 6-max solve takes to its target (the bar before the first measure) */
export const PF_CHUNK = 4;
export const PF_ITERS = 1000;
/** finished solves kept in the browser (~0.3 MB each at 6-max), the oldest dropped: Study's and the grade's (an Analyze
 * run solves ten or so, at its hands' own raise sizes, and a later import reads them again) */
export const PF_KEEP = 40;

/** A solve's status (pf_study.Solve.status). */
export interface PfStatus {
  key: string;
  label: string;
  iterations: number;
  done: boolean;
  stalled?: boolean;
  max_iterations?: number;
  /** mbb/hand a seat; 0 for a small tree, which runs to max_iterations */
  target_mbb?: number;
  /** precomputed and shipped with the site */
  stored?: boolean;
  /** solved earlier in this browser and handed back */
  cached?: boolean;
  /** mbb/hand a seat gains by best-responding, on average (null before the first measure) */
  mbb?: number | null;
  seconds?: number;
}

export const pfStatusOf = (r: AdvisorResponse | undefined): PfStatus | null =>
  r && r.pf_solve && typeof r.pf_solve === "object" ? (r.pf_solve as PfStatus) : null;

/** Finished above its target, getting no nearer (its status's "stalled"; one kept in the browser by its iterations
 * short of the cap). */
export const pfStalled = (p: PfStatus | null): boolean =>
  Boolean(
    p &&
      p.done &&
      !p.stored &&
      (p.stalled || (p.cached && (p.target_mbb ?? 0) > 0 && (p.mbb ?? 0) > (p.target_mbb ?? 0) && p.iterations < (p.max_iterations ?? Infinity))),
  );

/** "about 5 s", "about 3 min" */
export const pfMinutes = (s: number) => (s < 90 ? `${Math.max(5, Math.round(s / 5) * 5)} s` : `${Math.round(s / 60)} min`);

// ---- the solves kept in the browser: IndexedDB "lizard-pf" (a cache apart from the app's database: droppable, never
// in a backup), keyed by the solver build and the game (pf_study's Spec.key): a pack fits only the tree it was run on
export interface PfKept {
  blob: string;
  it: number;
  mbb: number | null;
  at: number;
  /** a game the grade solved: its table and its tree as they were asked (grading/pfPlan.ts), so a later run finds the
   * kept games its hands' sizes fit. None on one Study solved, or kept before 2026-12-15 */
  game?: { table: string; tree: unknown };
}

let dbP: Promise<IDBPDatabase> | null = null;
function pfDb(): Promise<IDBPDatabase> | null {
  if (typeof indexedDB === "undefined") return null;
  dbP ??= openDB("lizard-pf", 1, { upgrade: (d) => void d.createObjectStore("solves") });
  return dbP;
}

export const pfCacheKey = (version: string, key: string) => `${version || "dev"}/${key}`;

export const pfCache = {
  async get(k: string): Promise<PfKept | null> {
    try {
      return ((await (await pfDb())?.get("solves", k)) as PfKept | undefined) ?? null;
    } catch {
      return null;
    }
  },
  /** Every kept solve of a solver build that says its game, the newest first, without its solve. */
  async games(version: string): Promise<NonNullable<PfKept["game"]>[]> {
    try {
      const d = await pfDb();
      if (!d) return [];
      const range = pfCacheKey(version, "");
      const got: [number, NonNullable<PfKept["game"]>][] = [];
      for (let c = await d.transaction("solves").store.openCursor(); c; c = await c.continue()) {
        const v = c.value as PfKept;
        if (v.game && String(c.key).startsWith(range)) got.push([v.at, v.game]);
      }
      return got.sort((a, b) => b[0] - a[0]).map(([, g]) => g);
    } catch {
      return [];
    }
  },
  async del(k: string): Promise<void> {
    try {
      await (await pfDb())?.delete("solves", k);
    } catch {
      /* (a cache: nothing lost) */
    }
  },
  async put(k: string, v: PfKept): Promise<void> {
    try {
      const d = await pfDb();
      if (!d) return;
      await d.put("solves", v, k);
      const keys = (await d.getAllKeys("solves")) as string[];
      const vals = (await d.getAll("solves")) as PfKept[];
      const old = keys.map((x, i) => [x, vals[i]?.at ?? 0] as const).sort((a, b) => b[1] - a[1]).slice(PF_KEEP);
      for (const [x] of old) await d.delete("solves", x);
    } catch {
      /* (a cache: nothing lost) */
    }
  },
};

/** How far along the bar is: exploitability falls about as 1/iterations^1.2, so from the last measure the share of the
 * way to the target; before it (or for a small tree, which has no target) the iterations against the usual count. */
export function pfFraction(run: { done: boolean; mbb: number | null; target?: number; it: number; max?: number }): number {
  if (run.done) return 1;
  if (run.mbb != null && run.target) return Math.min(0.97, Math.pow(Math.min(1, run.target / run.mbb), 1 / 1.2));
  return Math.min(0.97, run.it / (run.target === 0 && run.max ? run.max : PF_ITERS));
}

