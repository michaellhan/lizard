import { beforeEach, describe, expect, it } from "vitest";
import type { AdvisorResponse, AdvisorState } from "@/solver/protocol";
import { SolverError, type Provenance, type SolveResult } from "@/solver/types";
import { pfCache, pfCacheKey } from "@/features/study/pfStore";
import { keptStatus, PfDemand, pfDemandWhy, type PfDemandStatus } from "./pfDemand";
import { tableKey } from "./pfPlan";

// A worker as engine/pf_solve.py answers the preflop-solve request (the protocol of features/study/pfSolve.ts): a game it
// holds no solve of is "pf_unsolved" with its estimate; {"run"} chunks a solve on, {"export"} packs it, {"load"} hands one
// back; a node of a held game carries the solve's status.
const KEY = "2max_33bb_ch";
const LABEL = "2 players, 33bb";
function worker(o: { estimate?: number; mb?: number; perChunk?: number; doneAt?: number; secsPerChunk?: number; refuse?: string } = {}) {
  const clock = { t: 0 };
  const held = new Map<string, { it: number; done: boolean; cached: boolean }>();
  const sent: AdvisorState[] = [];
  const doneAt = o.doneAt ?? 1000;
  const status = (k: string) => {
    const h = held.get(k)!;
    return { key: k, label: LABEL, iterations: h.it, done: h.done, stored: false, cached: h.cached, mbb: h.it ? 1000 / h.it : null, target_mbb: 1.5, max_iterations: 2000 };
  };
  const res = (data: AdvisorResponse): SolveResult => ({ data, provenance: { source: "preflop-solve", solverVersion: "test" } as Provenance });
  const ask = async (st: AdvisorState): Promise<SolveResult> => {
    sent.push(st);
    const pf = st.preflop_solve;
    const h = held.get(KEY);
    if (pf && typeof pf === "object") {
      const req = pf as { run?: number; export?: boolean; load?: string; iterations?: number };
      if (req.run !== undefined) {
        if (o.refuse) return res({ study: "pf_none", reason: o.refuse } as AdvisorResponse);
        clock.t += (o.secsPerChunk ?? req.run) * 1000;
        const c = h ?? { it: 0, done: false, cached: false };
        c.it += o.perChunk ?? 250;
        c.done = c.it >= doneAt;
        held.set(KEY, c);
        return res({ study: "pf_progress", pf_solve: status(KEY) } as AdvisorResponse);
      }
      if (req.export) return res({ study: "pf_export", blob: "UEZTMQ==", key: KEY, iterations: h?.it ?? 0, mbb: 1 } as AdvisorResponse);
      if (req.load !== undefined) {
        if (req.load !== "UEZTMQ==") return res({ study: "pf_unsolved", key: KEY } as AdvisorResponse);
        held.set(KEY, { it: req.iterations ?? 0, done: true, cached: true });
      }
    }
    if (!held.has(KEY)) return res({ study: "pf_unsolved", key: KEY, game: LABEL, estimate_s: o.estimate ?? 20, estimate_mb: o.mb ?? 40, max_mb: 2048 } as AdvisorResponse);
    return res({ study: "node", street: "preflop", actor: "SB", pot_bb: 1.5, pf_solve: status(KEY) } as AdvisorResponse);
  };
  return { ask, sent, held, clock, now: () => clock.t };
}
const STATE = { hero: "SB", hole: "AhKd", stack: 33, players: 2, preflop: [], study: true, preflop_solve: true } as unknown as AdvisorState;

beforeEach(async () => {
  await pfCache.del(pfCacheKey("test", KEY));
});

describe("a game no stored solve is of, solved for the grade", () => {
  it("is solved chunk by chunk, kept in this browser, and its node read once it's finished", async () => {
    const w = worker();
    const seen: PfDemandStatus[] = [];
    const d = new PfDemand(w.ask, { budgetS: 600, now: w.now, onStatus: (s) => seen.push(s) });
    const r = await d.node(STATE);
    if (!("data" in r)) throw new Error(r.unsolved);
    expect(r.data.study).toBe("node");
    expect(r.data.pf_solve).toMatchObject({ done: true, iterations: 1000 });
    // four 4 s chunks (Study's), then the export
    expect(w.sent.filter((s) => (s.preflop_solve as { run?: number }).run === 4)).toHaveLength(4);
    expect(seen.map((s) => s.state)).toEqual(["solving", "solving", "solving", "solving", "ready"]);
    expect(seen.at(-1)).toMatchObject({ how: "solved", fraction: 1, secs: 16, it: 1000 });
    expect(seen[1]!.fraction).toBeGreaterThan(0);
    expect(seen[1]!.fraction).toBeLessThan(1);
    expect(d.usedS).toBe(16);
    expect(await pfCache.get(pfCacheKey("test", KEY))).toMatchObject({ blob: "UEZTMQ==", it: 1000 });
  });
  it("solves a game once for all the decisions played in it", async () => {
    const w = worker();
    const d = new PfDemand(w.ask, { budgetS: 600, now: w.now });
    const [a, b] = await Promise.all([d.node(STATE), d.node({ ...STATE, hole: "7h2d" } as AdvisorState)]);
    expect("data" in a && "data" in b).toBe(true);
    await d.node(STATE);
    expect(w.sent.filter((s) => (s.preflop_solve as { run?: number }).run !== undefined)).toHaveLength(4);
  });
  it("hands a kept solve back to a worker that no longer holds it, and drops one that won't load", async () => {
    await new PfDemand(worker().ask, { budgetS: 600 }).node(STATE);
    const w = worker();
    const d = new PfDemand(w.ask, { budgetS: 600, now: w.now });
    const r = await d.node(STATE);
    if (!("data" in r)) throw new Error(r.unsolved);
    expect(r.data.pf_solve).toMatchObject({ done: true, cached: true });
    expect(w.sent.some((s) => (s.preflop_solve as { run?: number }).run !== undefined)).toBe(false);
    expect(keptStatus(r.data)).toMatchObject({ state: "ready", how: "kept", key: KEY });
    await pfCache.put(pfCacheKey("test", KEY), { blob: "another tree's", it: 1000, mbb: 1, at: 1 });
    const w2 = worker();
    await new PfDemand(w2.ask, { budgetS: 600, now: w2.now }).node(STATE);
    // (dropped, solved again and kept)
    expect(w2.sent.some((s) => (s.preflop_solve as { run?: number }).run !== undefined)).toBe(true);
    expect(await pfCache.get(pfCacheKey("test", KEY))).toMatchObject({ blob: "UEZTMQ==" });
  });
  it("keeps a game with its table and tree, so a later run finds those its hands' sizes fit, the newest first", async () => {
    const tree = { sizing: "chart", at: { sb_open: 2.5 } };
    const w = worker();
    const d = new PfDemand(w.ask, { budgetS: 600, now: w.now, version: "test" });
    expect(d.left()).toBe(600);
    await d.node({ ...STATE, pf_tree: tree } as AdvisorState);
    expect(d.left()).toBe(600 - 16);
    expect(await pfCache.get(pfCacheKey("test", KEY))).toMatchObject({ game: { table: tableKey(STATE), tree } });
    await pfCache.put(pfCacheKey("test", "older"), { blob: "x", it: 1, mbb: 1, at: 1, game: { table: "t", tree: { sizing: "chart" } } });
    // (a game Study solved says nothing of itself, another sizing isn't the grade's, another build's solve isn't this one's)
    await pfCache.put(pfCacheKey("test", "study"), { blob: "x", it: 1, mbb: 1, at: 2 });
    await pfCache.put(pfCacheKey("test", "solver"), { blob: "x", it: 1, mbb: 1, at: 3, game: { table: "t", tree: null } });
    await pfCache.put(pfCacheKey("other", "theirs"), { blob: "x", it: 1, mbb: 1, at: 4, game: { table: "t", tree: { sizing: "chart" } } });
    expect(await new PfDemand(w.ask, { budgetS: 600, version: "test" }).kept()).toEqual([{ table: tableKey(STATE), tree }, { table: "t", tree: { sizing: "chart" } }]);
    expect(await new PfDemand(w.ask, { budgetS: 600 }).kept()).toEqual([]);
    for (const k of [pfCacheKey("test", "older"), pfCacheKey("test", "study"), pfCacheKey("test", "solver"), pfCacheKey("other", "theirs")]) await pfCache.del(k);
  });
  it("doesn't start a game its time budget can't fit, and says a run with more can", async () => {
    const w = worker({ estimate: 400 });
    const d = new PfDemand(w.ask, { budgetS: 300, now: w.now });
    const r = await d.node(STATE);
    expect(r).toEqual({ unsolved: "This game's preflop (2 players, 33bb) wasn't solved: it would take about 7 min here, more than the 5 min left of this run's time budget.", later: true });
    expect(w.sent).toHaveLength(1);
  });
  it("stops at the time budget part way, and the worker's held solve goes on next run", async () => {
    const w = worker({ perChunk: 100, estimate: 8 });
    const d = new PfDemand(w.ask, { budgetS: 10, now: w.now });
    const r = await d.node(STATE);
    expect(r).toMatchObject({ later: true });
    expect("unsolved" in r && r.unsolved).toMatch(/^This game's preflop \(2 players, 33bb\) was being solved in this browser and stopped at this run's time budget of 10 s, \d+% of the way; it goes on from there next time\.$/);
    expect(d.games.get(KEY)).toMatchObject({ state: "stopped", it: 300 });
    // (a new run: the worker holds the solve, unfinished, so it goes on whatever the estimate)
    const d2 = new PfDemand(w.ask, { budgetS: 600, now: w.now, maxEstimateS: 1 });
    const r2 = await d2.node(STATE);
    expect("data" in r2 && r2.data.pf_solve).toMatchObject({ done: true, iterations: 1000 });
  });
  it("skips a tree too big for a tab, a game past what a table waits for, and says why the worker refused", async () => {
    expect(await new PfDemand(worker({ mb: 3000 }).ask, { budgetS: 600 }).node(STATE)).toEqual({ unsolved: "This game's preflop (2 players, 33bb) wasn't solved: its tree needs about 3,000 MB, more than a browser tab can hold (2,048 MB)." });
    expect(await new PfDemand(worker({ estimate: 3000 }).ask, { budgetS: Infinity, maxEstimateS: 1200 }).node(STATE)).toEqual({
      unsolved: "This game's preflop (2 players, 33bb) wasn't solved: it would take about 50 min here, past the 20 min this solves beside a table; Study can solve it.",
    });
    expect(await new PfDemand(worker({ refuse: "a 2-player tree has no straddle" }).ask, { budgetS: 600 }).node(STATE)).toEqual({ unsolved: "This game's preflop (2 players, 33bb) wasn't solved: a 2-player tree has no straddle." });
  });
  it("goes on through the table's own stops, and gives up on a solver that keeps stopping it", async () => {
    const w = worker();
    let stops = 2;
    const ask = async (st: AdvisorState) => {
      if ((st.preflop_solve as { run?: number }).run !== undefined && stops-- > 0) throw new SolverError("cancelled", "cancelled");
      return w.ask(st);
    };
    const r = await new PfDemand(ask, { budgetS: 600, now: w.now }).node(STATE);
    expect("data" in r).toBe(true);
    await pfCache.del(pfCacheKey("test", KEY));
    const never = async (st: AdvisorState) => {
      if ((st.preflop_solve as { run?: number }).run !== undefined) return { data: { cancelled: true } as AdvisorResponse, provenance: {} as Provenance };
      return worker().ask(st);
    };
    expect(await new PfDemand(never, { budgetS: 600 }).node(STATE)).toEqual({ unsolved: "This game's preflop (2 players, 33bb) wasn't solved: the solver kept stopping it." });
  });
  it("says in words that the worker ran out of memory, and leaves the game to a later run", async () => {
    const trace = "Traceback (most recent call last):\n    ^^^^^^^^\nnumpy._core._exceptions._ArrayMemoryError: Unable to allocate 27.3 MiB for an array with shape (9, 2344, 169) and data type float64";
    const broken = (how: (st: AdvisorState) => Promise<SolveResult>) => async (st: AdvisorState) => ((st.preflop_solve as { run?: number }).run !== undefined ? how(st) : worker().ask(st));
    const want = { unsolved: "This game's preflop (2 players, 33bb) wasn't solved: the solver ran out of the memory a browser tab can give it.", later: true };
    expect(await new PfDemand(broken(() => Promise.reject(new Error(trace))), { budgetS: 600 }).node(STATE)).toEqual(want);
    expect(await new PfDemand(broken(() => Promise.resolve({ data: { error: trace } as AdvisorResponse, provenance: {} as Provenance })), { budgetS: 600 }).node(STATE)).toEqual(want);
  });
  it("throws on its own signal's abort, so a stopped run grades nothing more", async () => {
    const w = worker();
    const ctl = new AbortController();
    const ask = async (st: AdvisorState) => {
      const r = await w.ask(st);
      if ((st.preflop_solve as { run?: number }).run !== undefined) ctl.abort();
      return r;
    };
    await expect(new PfDemand(ask, { budgetS: 600, now: w.now, signal: ctl.signal }).node(STATE)).rejects.toMatchObject({ kind: "cancelled" });
  });
});

describe("Practice's way: started beside the table, not waited for", () => {
  it("says the charts grade until it's done, then reads the node", async () => {
    const w = worker();
    const d = new PfDemand(w.ask, { budgetS: Infinity, chunkS: 1.5, now: w.now });
    const r = await d.nodeOrStart(STATE);
    expect(r).toEqual({ unsolved: "This game's preflop (2 players, 33bb) is being solved in this browser (0% of the way); until it finishes the charts grade." });
    await d.solve(STATE, await w.ask(STATE));
    expect(w.sent.filter((s) => (s.preflop_solve as { run?: number }).run === 1.5).length).toBeGreaterThan(0);
    const again = await d.nodeOrStart(STATE);
    expect("data" in again && again.data.pf_solve).toMatchObject({ done: true });
  });
  it("says a game it can't solve once, without starting it again", async () => {
    const w = worker({ estimate: 3000 });
    const d = new PfDemand(w.ask, { budgetS: Infinity, maxEstimateS: 1200, now: w.now });
    await d.nodeOrStart(STATE);
    await Promise.resolve();
    const r = await d.nodeOrStart(STATE);
    expect("unsolved" in r && r.unsolved).toMatch(/past the 20 min this solves beside a table/);
  });
});

describe("the words", () => {
  const s: PfDemandStatus = { key: KEY, label: LABEL, state: "ready", it: 1000, mbb: 1, secs: 30, estimate: 20, fraction: 1 };
  it("say what came of it", () => {
    expect(pfDemandWhy(s)).toBe("This game's preflop (2 players, 33bb) was solved in this browser.");
    expect(pfDemandWhy({ ...s, state: "stopped", fraction: 0.5 })).toMatch(/stopped at the time budget, 50% of the way/);
    expect(pfDemandWhy({ ...s, state: "failed" })).toBe("This game's preflop (2 players, 33bb) wasn't solved: no reason given.");
  });
});
