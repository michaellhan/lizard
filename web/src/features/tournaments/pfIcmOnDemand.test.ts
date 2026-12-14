import { describe, expect, it, vi } from "vitest";
import type { AdvisorState } from "@/solver/protocol";
import type { Provenance, SolveResult } from "@/solver/types";
import { icmDemandRefusal, icmRoot, solveIcmSpot } from "./pfIcmOnDemand";

// (nothing kept in this browser: the cache is IndexedDB's, absent under the test's environment)
vi.mock("@/features/study/pfSolve", async (orig) => {
  const m = await orig<typeof import("@/features/study/pfSolve")>();
  return { ...m, pfCache: { get: async () => null, put: async () => {}, del: async () => {} } };
});

const prov = {} as Provenance;
const res = (data: Record<string, unknown>): SolveResult => ({ data: data as SolveResult["data"], provenance: prov });
const STATE: AdvisorState = { players: 6, stack: 20, ante: 0.12, payouts: [50, 30, 20], hero: "BB", hole: "AhKd", board: "", preflop: [{ pos: "UTG", action: "fold" }], pf_play: true };

describe("a tournament's preflop solved on demand", () => {
  it("refuses in words what the solve can't take, before asking", () => {
    expect(icmDemandRefusal(6, [20, 20, 20, 20, 20, 20], 0.12)).toBeNull();
    expect(icmDemandRefusal(10, Array(10).fill(20))).toBe("a tournament's preflop is solved for 2 to 9 players");
    expect(icmDemandRefusal(6, [20, 20, 20, 20, 20, 20], 0, true)).toBe("a tournament's preflop is solved without a straddle");
    expect(icmDemandRefusal(3, [1.6, 20, 20], 0.2)).toBe("a stack of 1.6bb is too short to solve: at least 1.5bb after the ante");
    expect(icmDemandRefusal(2, [300, 20])).toBe("the solve takes stacks up to 250bb (one has 300bb)");
  });

  it("asks the game's root with the line, run-out and pf_play dropped", () => {
    expect(icmRoot(STATE)).toEqual({ players: 6, stack: 20, ante: 0.12, payouts: [50, 30, 20], hero: "BB", hole: "AhKd", board: "", street: "preflop", preflop: [], study: true, preflop_solve: true });
  });

  it("takes a stored or held solve at once, and runs an unsolved one chunk by chunk to its end", async () => {
    const stored = vi.fn(async () => res({ study: "node", pf_solve: { key: "icm6_x", stored: true, iterations: 1500, mbb: 1.1, done: true } }));
    expect(await solveIcmSpot(stored, STATE, "v")).toEqual({ kind: "held", key: "icm6_x", stored: true, iterations: 1500, mbb: 1.1 });
    expect(stored).toHaveBeenCalledTimes(1);

    let it = 0;
    const asked: AdvisorState[] = [];
    const worker = vi.fn(async (s: AdvisorState) => {
      asked.push(s);
      const p = s.preflop_solve;
      if (p === true) return res({ study: "pf_unsolved", key: "icm6_y", estimate_s: 25 });
      if (p && typeof p === "object" && "run" in p) {
        it += 400;
        return res({ study: "pf_progress", pf_solve: { key: "icm6_y", iterations: it, done: it >= 1200, mbb: it >= 1200 ? 1.4 : 3, target_mbb: 1.5 } });
      }
      return res({ study: "pf_export", key: "icm6_y", blob: "Zm9v", iterations: it, mbb: 1.4 });
    });
    const seen: number[] = [];
    const out = await solveIcmSpot(worker, STATE, "v", { onUpdate: (r) => seen.push(r.it) });
    expect(out).toEqual({ kind: "held", key: "icm6_y", stored: false, iterations: 1200, mbb: 1.4 });
    expect(asked.filter((s) => !!s.preflop_solve && typeof s.preflop_solve === "object" && "run" in s.preflop_solve)).toHaveLength(3);
    expect(asked.at(-1)!.preflop_solve).toEqual({ export: true });
    expect(seen).toContain(800);
  });

  it("says the worker's refusal, a stop, and a failure", async () => {
    const big = async () => res({ study: "pf_none", reason: "this table's preflop is too big to solve in the browser" });
    expect(await solveIcmSpot(big, STATE, "v")).toEqual({ kind: "refused", why: "this table's preflop is too big to solve in the browser" });
    let n = 0;
    const slow = async (s: AdvisorState) =>
      s.preflop_solve === true ? res({ study: "pf_unsolved", key: "k" }) : res({ study: "pf_progress", pf_solve: { key: "k", iterations: ++n * 100, done: false } });
    const stopped = await solveIcmSpot(slow, STATE, "v", { stop: () => n >= 2 });
    expect(stopped.kind).toBe("stopped");
    const broken = async () => {
      throw new Error("the worker stopped");
    };
    expect(await solveIcmSpot(broken, STATE, "v")).toEqual({ kind: "failed", why: "the worker stopped" });
  });
});
