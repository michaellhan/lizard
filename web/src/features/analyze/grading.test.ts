/// <reference types="node" />
// Grading imported decisions on the classic fixtures (solver/tests/data/hh), against canned answers shaped as the
// Advisor's (advisor.py: the charts' preflop actions, a library flop's with EVs): the request at each decision as
// the classic page sends it, your move matched to the answer's actions as index.html gradeWith does, and what is
// kept, its provenance included.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { importHand, type ReplayedHand } from "@/hh/replay";
import nodes from "@/test/fixtures/pf_nodes.json";
import { practiceRecord } from "@/features/practice/history";
import { gradedOn, PF_MODEL, PF_SIZES_READ, type PfAsked } from "@/features/practice/pfGrade";
import { decide, finish, newHand, setupOf, withVillain, type PracticeHand, type TournamentOptions } from "@/features/practice/practice";
import { ALL_PRESETS, readDraft, stageDraft } from "@/features/practice/TournamentFields";
import { PF_ICM_STORED } from "@/features/practice/pfIcmStored";
import { CHIP_SET } from "@/features/tournaments/tournament";
// (every stored tournament spot taken as built: pfIcmBuilt.test.ts holds the real list to the files)
vi.mock("@/features/practice/pfIcmBuilt.json", () => ({ default: { model: "test", built: Array.from({ length: 5000 }, (_, i) => i) } }));
import { seatsOf } from "@/poker/seats";
import type { Move } from "@/poker/table";
import { SolverError, type Provenance } from "@/solver/types";
import type { AdvisorResponse, AdvisorState } from "@/solver/protocol";
import { provenanceOf } from "@/solver/provenance";
import type { DecisionRecord, HandRecord } from "@/data/db";
import {
  adviceStateAt,
  answeredIds,
  chipTreeOf,
  decisionsIn,
  deepened,
  earlierAt,
  fillEarlier,
  lacksEarlier,
  gradeAgainst,
  gradedMove,
  gradeDecision,
  gradeHands,
  jamOffTree,
  matchMove,
  offText,
  pfAnteNote,
  pfDepthAt,
  PF_DEPTH_TOL,
  PF_POT_DEEP,
  PF_WAIT_DEPTH,
  PF_WAIT_STACKS,
  PF_NO_RAKE_SOLVED,
  pfOut,
  pfOwnStacks,
  pfSiteGame,
  pfSolvable,
  pfSolvedNote,
  PF_SOLVE_DEPTHS,
  PF_WAITS,
  type PfOnDemand,
  roleOf,
  situationAt,
  type Ask,
} from "./grading";
import { PF_FORCED_BUILT } from "@/solver/pfForcedBuilt";

const HH = (f: string) => readFileSync(join(process.cwd(), "..", "solver", "tests", "data", "hh", f), "utf8");
const SRP = () => importHand(HH("stars_6max_srp.txt"));
const answer = (data: AdvisorResponse) => ({ data, provenance: provenanceOf(data, { mode: "fast", transport: "worker", solverVersion: "t", partial: false, now: 0 }) });
const CHART: AdvisorResponse = {
  street: "preflop",
  pot_bb: 1.5,
  actions: [{ action: "fold", freq: 0.1 }, { action: "raise", freq: 0.9, amount_bb: 2.5 }],
};
const LIB: AdvisorResponse = {
  street: "flop",
  pot_bb: 5.5,
  precomputed: { spot: "srp_btn_bb" },
  actions: [
    { action: "check", freq: 0.48, ev_bb: 3.1 },
    { action: "bet 33%", freq: 0.09, ev_bb: 3.0, amount_bb: 1.8 },
    { action: "bet 75%", freq: 0.43, ev_bb: 3.12, amount_bb: 4.1 },
  ],
};
// a hand of two seats, built by hand (only what the grading reads)
const hu = (stacks: Record<string, number>, preflop: ReplayedHand["lines"]["preflop"]): ReplayedHand =>
  ({
    hand: { players: 2, hero: "BB", hole: ["Ah", "Ad"], board: [], stack: stacks.BB, ante: 0, straddle: false },
    setup: { players: 2, stacks },
    lines: { preflop, flop: [], turn: [], river: [] },
    stopped: null,
    warnings: [],
  }) as unknown as ReplayedHand;

describe("the request at each of your decisions", () => {
  it("is the classic page's: your seat and stack, every seat's stack where they differ, the actions before it", () => {
    const r = SRP();
    expect(decisionsIn(r, "preflop")).toEqual([{ street: "preflop", i: 3 }]);
    // a decision made after Reveal in Practice isn't one to grade: the answer was seen
    expect(decisionsIn(r, "library", undefined, ["flop|1"])).toEqual([{ street: "preflop", i: 3 }]);
    expect(decisionsIn(r, "library")).toEqual([{ street: "preflop", i: 3 }, { street: "flop", i: 1 }]);
    const pre = adviceStateAt(r, "preflop", 3);
    expect(pre).toEqual({
      players: 6, hero: "BTN", hole: "AhQd", board: "", stack: 100,
      stacks: { UTG: 100, HJ: 143.27, CO: 100, BTN: 100, SB: 62.4, BB: 100 },
      preflop: [{ pos: "UTG", action: "fold" }, { pos: "HJ", action: "fold" }, { pos: "CO", action: "fold" }], flop: [], turn: [], river: [],
    });
    const flop = adviceStateAt(r, "flop", 1);
    expect([flop.board, flop.flop, flop.library_only, flop.preflop?.at(3)]).toEqual(["Qs8d3c", [{ pos: "BB", action: "check" }], true, { pos: "BTN", action: "raise", to: 2.5 }]);
    // a bet is sent as its amount; a turn isn't asked of the library
    const turn = adviceStateAt(r, "turn", 1);
    expect([turn.flop?.[1], turn.library_only]).toEqual([{ pos: "BTN", action: "bet", amount: 1.8 }, undefined]);
    // the ante and the straddle go with it
    expect(adviceStateAt(importHand(HH("stars_9max_mtt_ante.txt")), "preflop", 5).ante).toBe(0.1);
    expect(adviceStateAt(importHand(HH("gg_straddle.txt")), "preflop", 4).straddle).toBe(true);
    // a Practice hand's rake goes with the question; a history alone has none to send
    expect(adviceStateAt(r, "flop", 1, "library", { rake: 5, rakeCap: 3 })).toMatchObject({ rake: 0.05, rake_cap: 3 });
    expect(adviceStateAt(r, "flop", 1, "library", { rake: 4.5 })).toMatchObject({ rake: 0.045 });
    expect(adviceStateAt(r, "flop", 1, "library", { rake: 4.5 }).rake_cap).toBeUndefined();
    expect(adviceStateAt(r, "flop", 1).rake).toBeUndefined();
  });

  it("names the situation, and your role after the flop", () => {
    const r = SRP();
    expect(situationAt(r, "preflop", 3)).toEqual({ situation: "RFI", potType: "SRP", facing: true });
    expect(situationAt(r, "flop", 1)).toEqual({ situation: "SRP · IP · checked to", potType: "SRP", facing: false, ip: true, multi: false });
    expect(roleOf(r)).toBe("PFR");
    const tb = importHand(HH("stars_3bet_pot.txt"));
    expect(situationAt(tb, "preflop", 4).situation).toBe("BB defence");
    expect(situationAt(tb, "flop", 2)).toEqual({ situation: "3bet pot · OOP · facing bet", potType: "3bet pot", facing: true, ip: false, multi: false });
  });

  it("grades an all-in nobody can match in full as the call it is", () => {
    // BB's 50bb all-in facing a raise to 60: a call
    expect(gradedMove(hu({ SB: 100, BB: 50 }, [{ pos: "SB", action: "raise", to: 60 }, { pos: "BB", action: "all-in" }]), "preflop", 1)).toEqual({ pos: "BB", action: "call" });
    // facing a raise to 3 with 100bb each: an all-in
    expect(gradedMove(hu({ SB: 100, BB: 100 }, [{ pos: "SB", action: "raise", to: 3 }, { pos: "BB", action: "all-in" }]), "preflop", 1).action).toBe("all-in");
  });
});

describe("your move among the answer's actions", () => {
  it("preflop: the same action, the nearest raise, a move the chart leaves out played 0%", () => {
    expect(matchMove(CHART, { pos: "BTN", action: "raise", to: 2.5 })).toEqual({ actions: CHART.actions, index: 1 });
    expect(matchMove(CHART, { pos: "BTN", action: "raise", to: 3 })).toEqual({ actions: CHART.actions, index: 1 });
    expect(matchMove(CHART, { pos: "BTN", action: "raise", to: 4 })?.note).toBe("your raise to 4, graded as raise (2.5)");
    expect(matchMove(CHART, { pos: "BTN", action: "all-in" })).toMatchObject({ index: 1, note: "your all-in, graded as the chart's raise" });
    const limp = matchMove(CHART, { pos: "BTN", action: "call" })!;
    expect([limp.index, limp.actions.at(-1)]).toEqual([2, { action: "call", freq: 0 }]);
    // graded by frequency: no EV lost
    expect(gradeAgainst(CHART, { pos: "BTN", action: "call" })).toMatchObject({ grade: { verdict: "Mistake", byEv: false, loss: 0 }, matched: "call" });
    expect(gradeAgainst(CHART, { pos: "BTN", action: "fold" })!.grade.verdict).toBe("Correct");
  });

  it("after the flop: the nearest size, by EV; an all-in the answer has no all-in for is asked again", () => {
    const g = gradeAgainst(LIB, { pos: "BTN", action: "bet", to: 1.8 })!;
    // (0.12bb is 2.2% of the pot; 0.09bb of it past the noise floor, half a percent of the pot: an Inaccuracy)
    expect([g.matched, g.grade.verdict, g.grade.byEv, g.pot]).toEqual(["bet 33%", "Inaccuracy", true, 5.5]);
    expect(g.grade.loss).toBeCloseTo(0.12, 9);
    expect(g.grade.noise).toBeCloseTo(0.0275, 9);
    expect(gradeAgainst(LIB, { pos: "BTN", action: "bet", to: 4 })!.grade.verdict).toBe("Best");
    expect(matchMove(LIB, { pos: "BTN", action: "all-in" })).toBeNull();
    expect(jamOffTree(LIB, { pos: "BTN", action: "all-in" })).toBe(true);
    expect(jamOffTree(CHART, { pos: "BTN", action: "all-in" })).toBe(false);
  });
});

describe("gradeDecision", () => {
  const asking = (answers: AdvisorResponse[]) => {
    const asked: AdvisorState[] = [];
    const ask: Ask = async (s) => {
      asked.push(s);
      return answer(answers[asked.length - 1] ?? { error: "no answer" });
    };
    return { ask, asked };
  };

  it("keeps the grade with what it stands on: the charts by frequency, the library by EV", async () => {
    const r = SRP();
    // (the charts, the stored solve, which has nothing here, and the library)
    const { ask } = asking([CHART, { error: "no file" }, LIB]);
    const pre = await gradeDecision({ id: "h1" }, r, "preflop", 3, ask, 7);
    expect(pre).toMatchObject({
      id: "h1|preflop|3", handId: "h1", street: "preflop", i: 3, pos: "BTN", action: "raise to 2.5", situation: "RFI", potType: "SRP",
      verdict: "Best", evLossBb: null, lossPct: null, byEv: false, freq: 0.9, matched: "raise", best: "raise", bestFreq: 0.9, pot: 1.5,
      source: "charts", label: "Preflop charts · approximate", gradedAt: 7,
    });
    const flop = await gradeDecision({ id: "h1" }, r, "flop", 1, ask, 7);
    // (the library's EVs are stored in steps of 1% of the flop's pot, 5.5bb: 0.12bb lost is 0.01bb past two of them)
    expect(flop).toMatchObject({ verdict: "Inaccuracy", evLossBb: 0.12, lossPct: 2.2, noise: 0.11, past: 0.01, byEv: true, matched: "bet 33%", best: "check", bestFreq: 0.48, source: "library", situation: "SRP · IP · checked to", facing: false, ip: true, multi: false, role: "PFR" });
    expect(flop.basis).toEqual({ source: "library", flopPot: 5.5 });
    expect(flop.label).toMatch(/^Precomputed solution · srp_btn_bb/);
    expect(flop.mix).toEqual([["check", 0.48, 3.1], ["bet 33%", 0.09, 3], ["bet 75%", 0.43, 3.12]]);
  });

  it("stamps a grade with what graded it, and says nothing where it can't tell", async () => {
    const r = SRP();
    const on = (data: AdvisorResponse, p: Partial<ReturnType<typeof answer>["provenance"]> = {}): Ask => async () => {
      const a = answer(data);
      return { ...a, provenance: { ...a.provenance, ...p } };
    };
    // (the charts come with the solver build)
    expect((await gradeDecision({ id: "h" }, r, "preflop", 3, on(CHART))).version).toBe("build:t");
    const stored = await gradeDecision({ id: "h" }, r, "flop", 1, on(LIB, { libraryVersion: "library:srp_btn_bb:11112222:Qs8d3c:abc" }));
    expect(stored.version).toBe("library:srp_btn_bb:11112222:Qs8d3c:abc");
    // a stored answer whose index couldn't be read has no build to stand in for it; nor does a local server or a dev build
    expect((await gradeDecision({ id: "h" }, r, "flop", 1, on(LIB))).version).toBeUndefined();
    expect((await gradeDecision({ id: "h" }, r, "preflop", 3, on(CHART, { transport: "http" }))).version).toBeUndefined();
    expect((await gradeDecision({ id: "h" }, r, "preflop", 3, on(CHART, { solverVersion: "dev" }))).version).toBeUndefined();
    expect(await gradeDecision({ id: "h" }, r, "flop", 1, on({ skipped: "not a flop-library spot" }))).not.toHaveProperty("version");
  });

  it("says why a decision isn't graded: not a library flop, an answer by the rules, an error", async () => {
    const r = SRP();
    const skip = await gradeDecision({ id: "h" }, r, "flop", 1, asking([{ skipped: "not a flop-library spot" }]).ask);
    expect([skip.verdict, skip.why, skip.evLossBb]).toEqual(["Not graded", "not a flop-library spot", null]);
    const rules = await gradeDecision({ id: "h" }, r, "flop", 1, asking([{ ...LIB, precomputed: undefined, fallback: "rules", fallback_reason: "x" }]).ask);
    expect([rules.verdict, rules.source]).toEqual(["Not graded", "rules"]);
    expect(rules.why).toMatch(/^answered by Heuristic rules \(not a solve\)/);
    const err = await gradeDecision({ id: "h" }, r, "preflop", 3, asking([{ error: "boom" }]).ask);
    expect(err.why).toBe("the solver couldn't answer (boom)");
    await expect(gradeDecision({ id: "h" }, r, "preflop", 3, asking([{ cancelled: true }]).ask)).rejects.toThrow("cancelled");
  });

  it("asks again with jam where your all-in isn't in the answer", async () => {
    // the hero's flop bet made an all-in
    const r = SRP();
    r.lines.flop[1] = { pos: "BTN", action: "all-in" };
    const jam = { ...LIB, actions: [...LIB.actions!, { action: "all-in", freq: 0, ev_bb: 1.5, amount_bb: 97.5 }] };
    const { ask, asked } = asking([LIB, jam]);
    const d = await gradeDecision({ id: "h" }, r, "flop", 1, ask);
    expect(asked.map((s) => s.jam)).toEqual([undefined, true]);
    expect([d.verdict, d.matched, d.evLossBb]).toEqual(["Blunder", "all-in", 1.62]);
  });

  it("a rough or cut-short solve can't condemn a line: it stops at an Inaccuracy, its EV kept", async () => {
    const r = SRP();
    const solve = (solver: AdvisorResponse["solver"]): AdvisorResponse => ({
      street: "flop",
      pot_bb: 5.5,
      solver,
      actions: [{ action: "check", freq: 0.98, ev_bb: 3 }, { action: "bet 33%", freq: 0.02, ev_bb: 2.5, amount_bb: 1.8 }],
    });
    const scoped = (a: AdvisorResponse) => gradeDecision({ id: "h" }, r, "flop", 1, asking([a]).ask, 7, "all");
    const settled = await scoped(solve({ iterations: 300, exploitability_pct: 2 }));
    // (its noise is twice its measured distance, 0.22bb: of the 0.5bb lost 0.28bb is past it, 5.1% of the pot)
    expect([settled.verdict, settled.capped, settled.evLossBb, settled.past]).toEqual(["Mistake", undefined, 0.5, 0.28]);
    // (fair isn't rough: under 10% of the pot it may still condemn a gap past its noise, 18% of the pot here)
    const far = (solver: AdvisorResponse["solver"]) => ({ ...solve(solver), actions: [{ action: "check", freq: 0.98, ev_bb: 3 }, { action: "bet 33%", freq: 0.02, ev_bb: 0.5, amount_bb: 1.8 }] });
    expect((await scoped(far({ iterations: 300, exploitability_pct: 9 }))).verdict).toBe("Blunder");
    expect((await scoped(solve({ iterations: 300, exploitability_pct: 9 }))).verdict).toBe("Correct");
    // (a rough solve can't condemn even a gap past its noise)
    const rough = await scoped(far({ iterations: 300, exploitability_pct: 14 }));
    expect([rough.verdict, rough.capped, rough.evLossBb, rough.band]).toEqual(["Inaccuracy", true, 2.5, "rough"]);
    const short = await scoped(solve({ iterations: 40, exploitability_pct: 2, approximate: true }));
    expect([short.verdict, short.capped, short.band]).toEqual(["Inaccuracy", true, "approximate"]);
    // (a grade already milder stays what it is)
    const mild = { ...solve({ iterations: 300, exploitability_pct: 14 }), actions: [{ action: "check", freq: 0.5, ev_bb: 3 }, { action: "bet 33%", freq: 0.5, ev_bb: 2.5, amount_bb: 1.8 }] };
    const correct = await scoped(mild);
    expect([correct.verdict, correct.capped]).toEqual(["Correct", undefined]);
  });

  it("keeps the pot of a decision it couldn't grade", async () => {
    const d = await gradeDecision({ id: "h" }, SRP(), "flop", 1, asking([{ error: "boom" }]).ask);
    expect([d.verdict, d.pot]).toEqual(["Not graded", 5.5]);
  });

  it("doesn't grade by EV an answer that gives no pot: every loss would read as an Inaccuracy", async () => {
    const r = SRP();
    const answer = (pot: Partial<AdvisorResponse>): AdvisorResponse => ({ street: "flop", solver: { iterations: 300, exploitability_pct: 2 }, ...pot, actions: [{ action: "check", freq: 0.98, ev_bb: 30 }, { action: "bet 33%", freq: 0.02, ev_bb: 2, amount_bb: 1.8 }] });
    for (const a of [answer({}), answer({ pot_bb: 0 })]) {
      expect(gradeAgainst(a, { pos: "BTN", action: "bet", to: 1.8 })).toBeNull();
      const d = await gradeDecision({ id: "h" }, r, "flop", 1, asking([a]).ask, 7, "all");
      expect([d.verdict, d.evLossBb, d.lossPct, d.why]).toEqual(["Not graded", null, null, "the answer gave no pot to measure the EV lost against"]);
    }
    // (by frequency an answer needs no pot; with one it grades by EV as ever)
    expect(gradeAgainst({ ...answer({}), actions: [{ action: "check", freq: 1 }, { action: "bet 33%", freq: 0, amount_bb: 1.8 }] }, { pos: "BTN", action: "bet", to: 1.8 })?.grade.byEv).toBe(false);
    expect(gradeAgainst(answer({ pot_bb: 5.5 }), { pos: "BTN", action: "bet", to: 1.8 })?.grade.verdict).toBe("Blunder");
  });

  it("says what stands behind the ranges, a rare line solved again from there included", () => {
    const o = { why: "rare", pos: "BB", action: "raise", street: "flop", share: 1.2 };
    expect(offText({ off_solution: [o] })).toBe("BB's raise on the flop is only 1.2% in the solve, so their range from there is the betting rules'");
    expect(offText({ off_solution: [{ ...o, resolved: true }] })).toBe("BB's raise on the flop is only 1.2% in the solve, so their range from there is the betting rules' and the play after it is solved again from there");
  });
});

describe("turns and rivers", () => {
  const LIVE: AdvisorResponse = {
    street: "turn",
    pot_bb: 9.1,
    solver: { iterations: 300, exploitability_pct: 0.8 },
    actions: [{ action: "check", freq: 0.7, ev_bb: 3 }, { action: "bet 33%", freq: 0.1, ev_bb: 2.9, amount_bb: 3 }, { action: "bet 75%", freq: 0.2, ev_bb: 2.5, amount_bb: 6.8 }],
  };
  const tri = (source: string, confidence: "high" | "medium" | "low", label = source) => ({ triage: { source, confidence, label } });
  const once = (data: AdvisorResponse): Ask => async () => answer(data);
  const hand = { id: "h" };

  it("every street is in the wider scopes, and each scope asks its own way", () => {
    const r = SRP();
    expect(decisionsIn(r, "library").map((d) => d.street)).toEqual(["preflop", "flop"]);
    for (const scope of ["triage", "all", "accurate"] as const) expect(decisionsIn(r, scope)).toEqual([{ street: "preflop", i: 3 }, { street: "flop", i: 1 }, { street: "turn", i: 1 }, { street: "river", i: 1 }]);
    for (const [street, i] of [["preflop", 3], ["flop", 1], ["turn", 1], ["river", 1]] as const) {
      expect(adviceStateAt(r, street, i, "triage")).toMatchObject({ triage: true });
      expect(adviceStateAt(r, street, i, "triage").library_only).toBeUndefined();
      expect(adviceStateAt(r, street, i, "all").triage).toBeUndefined();
      expect(adviceStateAt(r, street, i, "all").library_only).toBeUndefined();
      expect(adviceStateAt(r, street, i, "accurate")).not.toHaveProperty("library_only");
      expect(adviceStateAt(r, street, i, "accurate")).not.toHaveProperty("triage");
    }
    expect(adviceStateAt(r, "turn", 1).board).toBe("Qs8d3c7h");
  });

  it("a Quick solve grades by EV and says it's Quick, how settled, and how far to trust it", async () => {
    const d = await gradeDecision(hand, SRP(), "turn", 1, once({ ...LIVE, ...tri("quick", "medium", "a Quick solve (300 iterations, 0.8% of the pot from equilibrium)") }), 0, "triage");
    expect([d.verdict, d.source, d.confidence, d.triageSource, d.byEv, d.pot]).toEqual([d.verdict, "live", "medium", "quick", true, 9.1]);
    expect(d.verdict).not.toBe("Not graded");
    expect(d.label).toBe("Live solve (Quick) · 0.80% pot from equilibrium in the solved game (converged) · 300 iterations · medium confidence");
    expect(d.band).toBe("converged");
    expect(d.approximate).toBeUndefined();
    // at Fast the same answer has no triage mark at all
    const fast = await gradeDecision(hand, SRP(), "turn", 1, once(LIVE), 0, "all");
    expect([fast.confidence, fast.triageSource]).toEqual([undefined, undefined]);
    expect(fast.label).toBe("Live solve · 0.80% pot from equilibrium in the solved game (converged) · 300 iterations");
  });

  it("the rest of a triage's reads: a stored turn and a read at once by frequency where they have no EVs, the rules never", async () => {
    const noEv = LIVE.actions!.map((a) => ({ ...a, ev_bb: null }));
    const stored = await gradeDecision(hand, SRP(), "turn", 1, once({ ...LIVE, solver: undefined, actions: noEv, approximate: { source: "store", label: "the flop's stored turn" }, ...tri("approx", "medium") }), 0, "triage");
    expect([stored.source, stored.byEv, stored.evLossBb, stored.confidence, stored.approximate]).toEqual(["library-turn", false, null, "medium", true]);
    expect(stored.label).toContain("Stored turn from the flop library · the flop's stored turn · approximate · medium confidence");
    const near = await gradeDecision(hand, SRP(), "turn", 1, once({ ...LIVE, solver: undefined, actions: noEv, approximate: { source: "near", label: "the nearest stored flops" }, ...tri("approx", "low") }), 0, "triage");
    expect([near.source, near.confidence, near.evLossBb]).toEqual(["instant", "low", null]);
    for (const data of [{ ...LIVE, fallback: "rules", ...tri("rules", "low") }, { ...LIVE, solver: undefined, multiway: true, solved: false, ...tri("rules", "low") }]) {
      const d = await gradeDecision(hand, SRP(), "turn", 1, once(data), 0, "triage");
      expect([d.verdict, d.source, d.evLossBb, d.mix]).toEqual(["Not graded", "rules", null, undefined]);
      expect(d.why).toContain("which isn't graded against");
    }
    const equity = await gradeDecision(hand, SRP(), "turn", 1, once({ ...LIVE, fallback: "equity" }), 0, "all");
    expect([equity.verdict, equity.source]).toEqual(["Not graded", "equity"]);
    // nor may a scope that solves nothing stand on a solve
    const narrow = await gradeDecision(hand, SRP(), "flop", 1, once({ ...LIVE, street: "flop" }), 0, "library");
    expect([narrow.verdict, narrow.source]).toEqual(["Not graded", "live"]);
    expect(narrow.why).toContain("not the charts or the library");
  });

  it("an error at triage is a low read to check; a skip isn't a read", async () => {
    const err = await gradeDecision(hand, SRP(), "turn", 1, once({ error: "boom" }), 0, "triage");
    expect([err.verdict, err.source, err.confidence, err.triageSource]).toEqual(["Not graded", "", "low", undefined]);
    const skip = await gradeDecision(hand, SRP(), "flop", 1, once({ skipped: "not in the library" }), 0, "library");
    expect([skip.verdict, skip.confidence]).toEqual(["Not graded", undefined]);
  });

  it("keeps what the turn's frequencies need, a rough EV and ranges that aren't the solve's", async () => {
    const r = SRP();
    const d = await gradeDecision(hand, r, "turn", 1, once({ ...LIVE, actions: LIVE.actions!.map((a) => ({ ...a, rough_ev: true })), off_solution: [{ why: "rules", street: "flop" }] }), 0, "all");
    expect([d.flopAggr, d.roughEv, d.off]).toEqual([true, true, "the flop is narrowed by the betting rules, not solved"]);
    const flop = await gradeDecision(hand, r, "flop", 1, once({ ...LIVE, street: "flop" }), 0, "all");
    expect(flop.flopAggr).toBeUndefined();
    expect(offText({})).toBeNull();
    expect(offText({ off_solution: [{ pos: "BB", action: "call", street: "flop", why: "rare", share: 0 }, { street: "turn", trust: 40 }] })).toBe(
      "BB's call on the flop is never in the solve, so their range from there is the betting rules'; the turn solve hadn't settled, so ranges follow it 40% and the betting rules the rest",
    );
  });

  it("keeps the mix and the pot on a turn and a river at Quick and at Fast, so a drill can deal them, and which EVs are rough", async () => {
    const r = SRP();
    for (const street of ["turn", "river"] as const)
      for (const [mode, data] of [["triage", { ...LIVE, street, ...tri("quick", "medium") }], ["all", { ...LIVE, street }]] as const) {
        const d = await gradeDecision(hand, r, street, 1, once(data), 0, mode);
        expect(d.mix).toEqual([["check", 0.7, 3], ["bet 33%", 0.1, 2.9], ["bet 75%", 0.2, 2.5]]);
        expect(d.pot).toBe(9.1);
      }
    const rough = await gradeDecision(hand, r, "turn", 1, once({ ...LIVE, actions: [{ ...LIVE.actions![0]!, rough_ev: true }, ...LIVE.actions!.slice(1)] }), 0, "all");
    expect(rough.roughEvs).toEqual(["check"]);
    expect((await gradeDecision(hand, r, "turn", 1, once(LIVE), 0, "all")).roughEvs).toBeUndefined();
  });

  it("what's asked again, and a check at Fast", async () => {
    const graded = { id: "a", verdict: "Best", source: "charts" } as DecisionRecord;
    const rules = { id: "b", verdict: "Not graded", source: "rules" } as DecisionRecord;
    const skipped = { id: "c", verdict: "Not graded", source: "" } as DecisionRecord;
    expect([...answeredIds([graded, rules, skipped])]).toEqual(["a", "b"]);
    const read = { id: "r", verdict: "Mistake", source: "instant", label: "read", confidence: "low", triageSource: "approx", evLossBb: null, freq: 0.01 } as DecisionRecord;
    const fast = { id: "r", verdict: "Best", source: "live", label: "Live solve", evLossBb: 0 } as DecisionRecord;
    expect(deepened(read, fast)).toEqual({ ...fast, read: { verdict: "Mistake", source: "instant", label: "read", confidence: "low", triageSource: "approx", evLossBb: null, freq: 0.01, mix: read.mix } });
    // an answer at Fast that can't grade the move doesn't take the read's place
    // (and when it was asked, or restoring a backup keeps the copy without the note)
    expect(deepened(read, { ...fast, verdict: "Not graded", why: "no answer", gradedAt: 9 })).toEqual({ ...read, notChecked: "no answer", gradedAt: 9 });
  });

  it("grades nothing Practice played for you: not in a scope, a run or a preflop-only one", async () => {
    const text = HH("stars_6max_srp.txt");
    const r = importHand(text);
    expect(decisionsIn(r, "preflop", "preflop")).toEqual([]);
    expect(decisionsIn(r, "library", "preflop")).toEqual([{ street: "flop", i: 1 }]);
    expect(decisionsIn(r, "all", "preflop").map((d) => d.street)).toEqual(["flop", "turn", "river"]);

    const h = { id: "h", text, playedFor: "preflop" } as HandRecord;
    const asked: AdvisorState[] = [];
    const ask: Ask = async (s) => {
      asked.push(s);
      return answer(LIVE);
    };
    const pause = async () => {};
    expect(await gradeHands([h], "preflop", new Set(), ask, { pause })).toEqual({ graded: 0, hands: 1, stopped: false });
    expect(asked).toEqual([]);
    const run = await gradeHands([h], "all", new Set(), ask, { pause });
    expect(run.graded).toBe(3);
    expect(asked.every((s) => s.board)).toBe(true);
  });

  it("a run checks only the reads it's given, in the order played, and leaves the rest", async () => {
    const r = HH("stars_6max_srp.txt");
    const h = { id: "h", text: r } as HandRecord;
    const asked: AdvisorState[] = [];
    const ask: Ask = async (s) => {
      asked.push(s);
      return answer(LIVE);
    };
    const read = { id: "h|river|1", handId: "h", street: "river", verdict: "Mistake", source: "live", label: "Quick", confidence: "low", evLossBb: 1 } as DecisionRecord;
    const turn = { ...read, id: "h|turn|1", street: "turn" };
    const out: DecisionRecord[] = [];
    const run = await gradeHands([h], "all", new Set(), ask, { deepen: new Map([[read.id, read], [turn.id, turn]]), onHand: (_k, _n, ds) => void out.push(...ds), pause: async () => {} });
    expect(run).toEqual({ graded: 2, hands: 1, stopped: false });
    expect(asked.map((s) => [s.board?.length, s.triage])).toEqual([[8, undefined], [10, undefined]]);
    expect(out.map((d) => [d.id, d.read?.verdict])).toEqual([["h|turn|1", "Mistake"], ["h|river|1", "Mistake"]]);
  });
});

describe("preflop by the stored solve", () => {
  const NODES = nodes as unknown as Record<"first" | "opened" | "offSize" | "other" | "unsolved", AdvisorResponse>;
  const CHART_OPENED: AdvisorResponse = { street: "preflop", pot_bb: 4, actions: [{ action: "fold", freq: 0.1 }, { action: "call", freq: 0.6 }, { action: "raise", freq: 0.3, amount_bb: 7.5 }] };
  const CHART_BB: AdvisorResponse = { street: "preflop", pot_bb: 4, actions: [{ action: "raise", freq: 0.2, amount_bb: 10 }, { action: "call", freq: 0.7 }, { action: "fold", freq: 0.1 }] };
  const CHART_P: Provenance = { source: "charts", approximate: true, mode: "quick", transport: "worker", solverVersion: "1", partial: false, receivedAt: 0 };
  const OPEN: Move[] = [{ pos: "UTG", action: "raise", to: 2.5 }, { pos: "HJ", action: "fold" }, { pos: "CO", action: "fold" }];
  const TO_BB: Move[] = [{ pos: "BTN", action: "fold" }, { pos: "SB", action: "fold" }];
  const BEHIND: Move[] = [{ pos: "SB", action: "fold" }, { pos: "BB", action: "fold" }, { pos: "UTG", action: "fold" }];

  /** the chart, then the node; what was asked; a throw or an answer in place of the node */
  const pair = (chart: AdvisorResponse, node: AdvisorResponse | Error) => {
    const asked: AdvisorState[] = [];
    const ask: Ask = async (s) => {
      asked.push(s);
      if (!s.preflop_solve) return answer(chart);
      if (node instanceof Error) throw node;
      return answer(node);
    };
    return { ask, asked };
  };
  const table = (hero: string, line: Move[], opts = {}): PracticeHand => {
    let h: PracticeHand = { ...newHand(6, 100, 0, 7, { pfSolve: true, ...opts }), hero };
    for (const m of line) h = withVillain(h, m);
    return h;
  };
  /** the hand as the table played it, your move by the option `i` of what graded it, then kept as Practice keeps it */
  const kept = (h: PracticeHand, chart: AdvisorResponse, node: AdvisorResponse, i: number, rest: Move[] = []) => {
    const on = gradedOn(h, { data: chart, provenance: CHART_P, pf: answer(node) });
    const r = decide(h, on.data, i, on.provenance, undefined, on.pfWhy);
    if ("error" in r) throw new Error(r.error);
    const after = rest.reduce<PracticeHand>((x, m) => withVillain(x, m), r.hand);
    const rec = practiceRecord({ ...after, result: finish(after) }, { id: "s", startedAt: 1 }, new Date(2));
    return { rec, replayed: importHand(rec.text), table: r.decision, on };
  };
  const yours = (r: ReplayedHand) => r.lines.preflop.findIndex((m) => m.pos === r.hand.hero);
  // a site's hand of the stored game (only what the grading reads)
  const site = (line: Move[], hero = "BTN", stacks?: Record<string, number>): ReplayedHand =>
    ({
      hand: { players: 6, hero, hole: ["Ah", "Kd"], board: [], stack: stacks?.[hero] ?? 100, ante: 0, straddle: false },
      setup: { ...setupOf(newHand(6, 100, 0, 7)), ...(stacks ? { stacks } : {}) },
      lines: { preflop: line, flop: [], turn: [], river: [] },
      stopped: null,
      warnings: [],
    }) as unknown as ReplayedHand;

  it("gives a kept Practice hand the grade the table gave it", async () => {
    const { rec, replayed, table: d } = kept(table("BTN", OPEN), CHART_OPENED, NODES.opened, 2, BEHIND);
    const { ask, asked } = pair(CHART_OPENED, NODES.opened);
    const g = await gradeDecision(rec, replayed, "preflop", yours(replayed), ask);
    expect(g).toMatchObject({ source: "preflop-solve", byEv: true, pot: d.pot, verdict: d.grade!.verdict, evLossBb: Math.round(d.grade!.loss * 100) / 100 });
    expect(g.mix!.map((m) => m[0])).toEqual(d.mix.map((m) => m.action));
    expect(g.mix!.map((m) => m[2])).toEqual(d.mix.map((m) => m.ev));
    expect(g.pfWhy).toBeUndefined();
    expect(g.note).toBeUndefined();
    // read, never run, and never a chart under its name
    expect(asked[1]).toMatchObject({ study: true, preflop_solve: true });
    expect(asked[1]).not.toHaveProperty("run");
    expect(asked[1]).not.toHaveProperty("triage");
    expect(g.label).toContain("Preflop solve (class-level model)");
    expect(g.label).toContain(PF_MODEL);
  });
  it("asks a raked hand's own stored game", async () => {
    const { rec, replayed } = kept(table("BTN", OPEN, { rake: 5, rakeCap: 3 }), CHART_OPENED, NODES.opened, 2, BEHIND);
    const { ask, asked } = pair(CHART_OPENED, NODES.opened);
    await gradeDecision(rec, replayed, "preflop", yours(replayed), ask);
    expect(asked[1]).toMatchObject({ preflop_solve: true, rake: 0.05, rake_cap: 3 });
  });
  it("leaves a spot the table left to the chart to the chart, labelled so, and says why", async () => {
    const { rec, replayed, table: d, on } = kept(table("BB", [...OPEN, ...TO_BB]), CHART_BB, NODES.offSize, 2);
    expect(d.provenance!.source).toBe("charts");
    const { ask } = pair(CHART_BB, NODES.offSize);
    const g = await gradeDecision(rec, replayed, "preflop", yours(replayed), ask);
    expect(g).toMatchObject({ source: "charts", byEv: false, evLossBb: null, verdict: d.grade!.verdict, pfWhy: on.pfWhy });
    expect(g.label).toBe("Preflop charts · approximate");
  });
  it("reads a hand kept at the solve's sizes as the table did, at them", async () => {
    const { rec, replayed, table: d } = kept(table("BB", [...OPEN, ...TO_BB], { pfSizes: true }), CHART_BB, NODES.offSize, 0, [{ pos: "UTG", action: "fold" }]);
    expect(d.move).toEqual({ pos: "BB", action: "raise", to: 12 });
    expect(rec.setup).toEqual({ pfSizes: true });
    const { ask } = pair(CHART_BB, NODES.offSize);
    const g = await gradeDecision(rec, replayed, "preflop", yours(replayed), ask);
    expect(g).toMatchObject({ source: "preflop-solve", byEv: true, verdict: d.grade!.verdict, matched: "raise" });
    expect(g.pfWhy).toBeUndefined();
  });
  it("reads a site's hand of the stored game by the move made, and says what it took for the rake", async () => {
    const { ask } = pair(CHART_OPENED, NODES.opened);
    const g = await gradeDecision({ id: "x", site: "PokerStars" }, site([...OPEN, { pos: "BTN", action: "raise", to: 7.5 }]), "preflop", 3, ask);
    expect(g).toMatchObject({ source: "preflop-solve", byEv: true, matched: "raise" });
    expect(g.note).toContain("stored game with no rake");
  });
  it("keeps a site's raise the solve has no such size for by the chart, and says why", async () => {
    const { ask } = pair(CHART_OPENED, NODES.opened);
    const g = await gradeDecision({ id: "x", site: "PokerStars" }, site([...OPEN, { pos: "BTN", action: "raise", to: 9 }]), "preflop", 3, ask);
    expect(g.source).toBe("charts");
    expect(g.byEv).toBe(false);
    expect(g.pfWhy).toMatch(/no such move here.*raise 9bb.*raise 7\.5bb/);
  });
  it("reads a site's raise near the solve's size at it, and the label says so", async () => {
    const { ask } = pair(CHART_OPENED, NODES.opened);
    const g = await gradeDecision({ id: "x", site: "PokerStars" }, site([...OPEN, { pos: "BTN", action: "raise", to: 8 }]), "preflop", 3, ask);
    expect(g).toMatchObject({ source: "preflop-solve", byEv: true, matched: "raise" });
    expect(g.label).toContain(`${PF_SIZES_READ}: your raise to 8bb as 7.5bb`);
  });
  it("reads a site's hand at other stacks against the stored game nearest them, and says which", async () => {
    const even = (v: number) => Object.fromEntries(["UTG", "HJ", "CO", "BTN", "SB", "BB"].map((p) => [p, v]));
    const line = [...OPEN, { pos: "BTN", action: "raise", to: 7.5 } as Move];
    // everyone at 87bb: nearer 80bb than 100bb by ratio (87/80 = 1.09, 100/87 = 1.15), so the 80bb game, every seat 9% off
    const { ask, asked } = pair(CHART_OPENED, NODES.opened);
    const g = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", even(87)), "preflop", 3, ask);
    expect(asked[1]).toMatchObject({ preflop_solve: true, stack: 80 });
    expect(asked[1]).not.toHaveProperty("stacks");
    expect(g).toMatchObject({ source: "preflop-solve", byEv: true, pfDepth: 80 });
    expect(g.note).toContain("read against the stored 80bb game, the nearest your stacks: you have 87bb effective, and every seat still in is within 9% of 80bb");
    expect(g.note).toContain("stored game with no rake");
    // unequal: the seats folded before you don't count, and a seat's effective stack is at most the deepest other's
    const mixed = { UTG: 104, HJ: 30, CO: 250, BTN: 96, SB: 100, BB: 110 };
    const two = pair(CHART_OPENED, NODES.opened);
    const m = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", mixed), "preflop", 3, two.ask);
    expect(two.asked[1]).toMatchObject({ preflop_solve: true, stack: 100 });
    expect(two.asked[1]).not.toHaveProperty("stacks");
    expect(m).toMatchObject({ source: "preflop-solve", pfDepth: 100 });
    // (UTG 104 and the big blind's 110 are 104 effective, the small blind 100, you 96: each within 4% of 100bb)
    expect(m.note).toContain("you have 96bb effective, and every seat still in is within 4% of 100bb");
    // a game at the stored stacks says nothing of them
    const exact = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", even(100)), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask);
    expect(exact).not.toHaveProperty("pfDepth");
    expect(exact.note).not.toContain("the nearest your stacks");
  });
  it("takes a seat still to act at other stacks as at the depth, and says whose and how deep it is", async () => {
    // (docs/ACCURACY.md section 50: the 62.4bb small blind and the 180bb big blind have yet to act at your 3bet; the 250bb
    // raiser covers everyone, so it's as deep as the big blind)
    const mixed = { UTG: 190, HJ: 30, CO: 250, BTN: 100, SB: 62.4, BB: 180 };
    const { ask, asked } = pair(CHART_OPENED, NODES.opened);
    const g = await gradeDecision({ id: "x", site: "PokerStars" }, site([...OPEN, { pos: "BTN", action: "raise", to: 7.5 }], "BTN", mixed), "preflop", 3, ask);
    expect(asked[1]).toMatchObject({ preflop_solve: true, stack: 100 });
    expect(asked[1]).not.toHaveProperty("stacks");
    expect(g).toMatchObject({ source: "preflop-solve", byEv: true, pfDepth: 100 });
    expect(g.note).toContain("read against the stored 100bb game, the nearest your stacks: you have 100bb effective, and the UTG (190bb), the SB (62.4bb, still to act) and the BB (180bb, still to act) are read there as if at 100bb");
    expect(g.note).not.toContain("every seat still in");
  });
  it("leaves a site's decision to the chart where a seat still in is too far from every stored game, and says how far", async () => {
    const short = { UTG: 100, HJ: 100, CO: 100, BTN: 100, SB: 100, BB: 30 };
    const { ask, asked } = pair(CHART_OPENED, NODES.opened);
    const g = await gradeDecision({ id: "x", site: "PokerStars" }, site([...OPEN, { pos: "BTN", action: "raise", to: 7.5 }], "BTN", short), "preflop", 3, ask);
    expect(asked).toHaveLength(1);
    expect(g).toMatchObject({ source: "charts", byEv: false });
    expect(g.pfWhy).toBe("The stacks are too far from the stored games' (20, 25, 30, 40, 50, 60, 80, 100, 125, 150 or 200bb): the nearest to your 100bb effective is 100bb, and BB, still to act, has 30bb, under 40% of it.");
  });
  it("reads a site's big-blind ante as the stored game's ante, and asks that game", async () => {
    // (a 1bb big-blind ante at 6 players averages 0.1667bb a seat; the stored game has 0.17, its share to the cent)
    expect(pfSiteGame(6, 1 / 6, false)).toMatchObject({ forced: "ante", ante: 0.17 });
    expect(pfSiteGame(8, 0.125, false)).toMatchObject({ forced: "ante", ante: 0.13 });
    expect(pfSiteGame(6, 0.1, false)).toMatchObject({ forced: null, ante: 0.1, depths: [] });
    expect(pfSiteGame(6, 0, true).forced).toBe("straddle");
    expect(PF_FORCED_BUILT).toContain("lz4_6max_100bb_a0.17_ch");
    expect(pfSiteGame(6, 1 / 6, false).depths).toContain(100);
    const anted = site([...OPEN, { pos: "BTN", action: "raise", to: 7.5 }]);
    const h = { ...anted, hand: { ...anted.hand, ante: 0.1667 } } as ReplayedHand;
    expect(pfOut({ site: "PokerStars" }, h)).toBeNull();
    const { ask, asked } = pair(CHART_OPENED, NODES.opened);
    await gradeDecision({ id: "x", site: "PokerStars" }, h, "preflop", 3, ask);
    expect(asked[1]).toMatchObject({ preflop_solve: true, stack: 100, ante: 0.17, pf_tree: { sizing: "chart" } });
    expect(asked[1]).not.toHaveProperty("stacks");
    expect(pfAnteNote(0.17, 0.1667)).toBe("read against the stored game's 0.17bb ante a seat (a 1bb big-blind ante's share, to the cent); this hand's antes average 0.1667bb a seat");
    // graded by the stored game, with the hand's antes in as the replay sets them (1bb in all) against the stored game's
    // 6 x 0.17 = 1.02bb: the chips in are checked with the stored ante, not left to the chart for the 0.02bb
    const played = { ...h, setup: { ...h.setup, ante: 1 / 6 }, hand: { ...h.hand, ante: 1 / 6 } } as ReplayedHand;
    const node = { ...NODES.opened, pot_bb: (NODES.opened.pot_bb ?? 0) + 6 * 0.17 };
    const on = pair(CHART_OPENED, node);
    const g = await gradeDecision({ id: "x", site: "PokerStars" }, played, "preflop", 3, on.ask);
    expect(on.asked[1]).toMatchObject({ preflop_solve: true, stack: 100, ante: 0.17 });
    expect(g).toMatchObject({ source: "preflop-solve", byEv: true, matched: "raise" });
    expect(g.pfWhy).toBeUndefined();
    expect(g.note).toContain(pfAnteNote(0.17, 1 / 6));
    // (a node whose pot is the hand's own ante's, not the stored game's, isn't the stored game's tree)
    const off = await gradeDecision({ id: "x", site: "PokerStars" }, played, "preflop", 3, pair(CHART_OPENED, { ...NODES.opened, pot_bb: (NODES.opened.pot_bb ?? 0) + 1 }).ask);
    expect(off).toMatchObject({ source: "charts", byEv: false });
    expect(off.pfWhy).toMatch(/chips in aren't the solve's/);
    // an ante no stored game has stays with the chart, saying the ante it's stored for
    const other = { ...anted, hand: { ...anted.hand, ante: 0.25 } } as ReplayedHand;
    expect(pfOut({ site: "PokerStars" }, other)).toMatch(/stored for no ante, or a 0\.17bb ante a seat/);
  });
  it("finds the stored depth and how far each seat still in is from it", () => {
    expect(PF_DEPTH_TOL).toBe(0.15);
    const st = { UTG: 40, HJ: 100, CO: 100, BTN: 200, SB: 100, BB: 100 };
    // the 200bb button covers everyone: its effective stack is the deepest other's, 100bb
    expect(pfDepthAt(st, ["HJ", "CO", "BTN", "SB", "BB"], "BTN", [], true)).toEqual({ depth: 100, eff: 100, dev: 0, exact: false });
    // heads-up between the 40bb seat and a deeper one: 40bb each, the 40bb game
    expect(pfDepthAt(st, ["UTG", "BB"], "BB", [], true)).toEqual({ depth: 40, eff: 40, dev: 0, exact: false });
    // the depths by ratio: 35bb is nearer 40 than 30; past 200bb, 230bb is 15% off and the 200bb game takes it, 240bb not
    expect(pfDepthAt({ A: 35, B: 35 }, ["A", "B"], "A", [], true)).toMatchObject({ depth: 40 });
    expect(pfDepthAt({ A: 230, B: 230 }, ["A", "B"], "A", [], true)).toMatchObject({ depth: 200 });
    expect(pfDepthAt({ A: 240, B: 240 }, ["A", "B"], "A", [], true)).toEqual({ why: expect.stringMatching(/the nearest to your 240bb effective is 200bb, and yours is 20% off it, past the 15% your stack or that of a seat in the pot may be\.$/) });
  });
  it("takes the seats in the pot near the depth, and those still to act further from it, with no ante or straddle", () => {
    expect([PF_WAIT_STACKS, PF_POT_DEEP, PF_WAIT_DEPTH]).toEqual([[0.4, 2.5], 2, 40]);
    const at = (stacks: Record<string, number>, line: Move[], plain = true) => pfDepthAt(stacks, Object.keys(stacks), "BTN", line, plain);
    const open: Move[] = [{ pos: "CO", action: "raise", to: 2.5 }];
    const why = (words: string) => ({ why: expect.stringContaining(words) });
    // first in: the nearest your stack, the blinds from 40% of it to 2.5 times it
    expect(at({ CO: 250, BTN: 100, SB: 40, BB: 250 }, [])).toEqual({ depth: 100, eff: 100, dev: 0, exact: false, apart: [{ pos: "CO", bb: 250, waits: true }, { pos: "SB", bb: 40, waits: true }, { pos: "BB", bb: 250, waits: true }] });
    // (one seat deeper than every other is as deep as the next)
    expect(at({ BTN: 100, SB: 40, BB: 900 }, [])).toEqual({ depth: 100, eff: 100, dev: 0, exact: false, apart: [{ pos: "SB", bb: 40, waits: true }] });
    expect(at({ BTN: 100, SB: 90, BB: 900 }, [])).toEqual({ depth: 100, eff: 100, dev: expect.closeTo(0.1, 9), exact: false });
    expect(at({ BTN: 100, SB: 39, BB: 100 }, [])).toEqual(why("SB, still to act, has 39bb, under 40% of it."));
    expect(at({ BTN: 100, SB: 251, BB: 252 }, [])).toEqual(why("SB, still to act, has 251bb, past 2.5 times it."));
    // facing a raise: what you and the seats in the pot can play for
    expect(at({ CO: 50, BTN: 100, SB: 100, BB: 100 }, open)).toMatchObject({ depth: 50, eff: 50, apart: [{ pos: "SB", bb: 100, waits: true }, { pos: "BB", bb: 100, waits: true }] });
    // two seats in the pot: each near the depth as far as it can play with you, neither past twice it
    const two: Move[] = [...open, { pos: "HJ", action: "call" }];
    expect(at({ HJ: 60, CO: 100, BTN: 100, SB: 100, BB: 100 }, two)).toEqual(why("the nearest to your 100bb effective is 100bb, and HJ's 60bb effective is 40% off it, past the 15% your stack or that of a seat in the pot may be."));
    expect(at({ HJ: 190, CO: 200, BTN: 100, SB: 100, BB: 100 }, two)).toMatchObject({ depth: 100, eff: 100, apart: [{ pos: "HJ", bb: 190, waits: false }, { pos: "CO", bb: 200, waits: false }] });
    expect(at({ HJ: 201, CO: 250, BTN: 100, SB: 100, BB: 100 }, two)).toEqual(why("HJ, in the pot, has 201bb, past 2 times it."));
    // playing for under 40bb (a short stack facing deeper ones parted too often): every seat still in within 15%
    expect(at({ CO: 150, BTN: 25, SB: 300, BB: 25 }, open)).toEqual(why("the nearest to your 25bb effective is 25bb, and CO's 150bb effective is 500% off it, past the 15% any seat's may be where you play for under 40bb."));
    expect(at({ CO: 27, BTN: 25, SB: 24, BB: 25 }, open)).toMatchObject({ depth: 25, eff: 25 });
    // with an ante or a straddle (not measured there): every seat still in within 15%, as before
    expect(at({ BTN: 100, SB: 62, BB: 100 }, [], false)).toEqual(why("SB's 62bb effective is 38% off it, past the 15% any seat's may be."));
    expect(at({ BTN: 100, SB: 90, BB: 100 }, [], false)).toMatchObject({ depth: 100 });
  });
  it("changes nothing for a hand that isn't one of the stored games: one question, the chart's answer, no word of the solve", async () => {
    // (heads-up with an ante: the stored games have none)
    const plain = hu({ SB: 90, BB: 90 }, [{ pos: "SB", action: "raise", to: 2.5 }, { pos: "BB", action: "fold" }] as never);
    const heads = { ...plain, hand: { ...plain.hand, ante: 0.1 } } as ReplayedHand;
    const { ask, asked } = pair({ ...CHART, pot_bb: 3 }, NODES.opened);
    const g = await gradeDecision({ id: "x", site: "PokerStars" }, heads, "preflop", 1, ask);
    expect(asked).toHaveLength(1);
    expect(g.source).toBe("charts");
    expect(g).not.toHaveProperty("pfWhy");
    const { ask: ask2, asked: asked2 } = pair(CHART, NODES.first);
    const srp = await gradeDecision({ id: "h1", tournament: "x" } as never, site([...OPEN, { pos: "BTN", action: "raise", to: 7.5 }]), "preflop", 3, ask2);
    expect(asked2).toHaveLength(1);
    expect(srp).not.toHaveProperty("pfWhy");
  });
  it("keeps the chart's grade, and why, where the solve can't be read, and stops on a stop", async () => {
    const line = site([...OPEN, { pos: "BTN", action: "call" }]);
    const failed = await gradeDecision({ id: "x", site: "PokerStars" }, line, "preflop", 3, pair(CHART_OPENED, new Error("the file didn't come")).ask);
    expect(failed).toMatchObject({ source: "charts", byEv: false });
    expect(failed.pfWhy).toContain("the file didn't come");
    const unsolved = await gradeDecision({ id: "x", site: "PokerStars" }, line, "preflop", 3, pair(CHART_OPENED, NODES.unsolved).ask);
    expect(unsolved).toMatchObject({ source: "charts", byEv: false });
    expect(unsolved.pfWhy).toMatch(/\w+ \w+/);
    await expect(gradeDecision({ id: "x", site: "PokerStars" }, line, "preflop", 3, pair(CHART_OPENED, new SolverError("cancelled", "cancelled")).ask)).rejects.toThrow();
  });
  it("asks again once a chart's grade kept from before, in a stored game, and only those", async () => {
    const { rec } = kept(table("BTN", OPEN), CHART_OPENED, NODES.opened, 2, BEHIND);
    const other = { ...rec, id: "t", tournament: "Practice" };
    const chart = (handId: string, o: Partial<DecisionRecord> = {}): DecisionRecord => ({ id: `${handId}|preflop|3`, handId, street: "preflop", pos: "BTN", action: "raise to 7.5", verdict: "Correct", evLossBb: null, lossPct: null, source: "charts", label: "Preflop charts · approximate", gradedAt: 0, ...o });
    const ds = [chart(rec.id), chart(other.id), { ...chart(rec.id), id: "said", pfWhy: "why" }, { ...chart(rec.id), id: "solve", source: "preflop-solve" }];
    const ids = answeredIds(ds, [rec, other]);
    expect(ids.has(ds[0]!.id)).toBe(false);
    expect([ds[1]!, ds[2]!, ds[3]!].every((x) => ids.has(x.id))).toBe(true);
    // (without the hands, as ever)
    expect(answeredIds(ds).has(ds[0]!.id)).toBe(true);
  });

  describe("a game no stored solve answers, solved in this browser (grading/pfDemand.ts)", () => {
    // the node of a game run here: finished, not stored
    const RUN = { ...NODES.opened, pf_solve: { ...(NODES.opened.pf_solve as object), key: "lz4_6max_s100-100-100-100-100-30_ch", stored: false, cached: false, done: true } } as AdvisorResponse;
    const solving = (got: PfAsked & { later?: true }) => {
      const asked: AdvisorState[] = [];
      const demand: PfOnDemand = { node: async (s) => (asked.push(s), got) };
      return { demand, asked };
    };
    const line = [...OPEN, { pos: "BTN", action: "raise", to: 7.5 } as Move];
    const even = (v: number) => Object.fromEntries(["UTG", "HJ", "CO", "BTN", "SB", "BB"].map((p) => [p, v]));
    const short = { UTG: 100, HJ: 100, CO: 100, BTN: 100, SB: 100, BB: 30 };

    it("solves a site's hand too far from every stored game at its own stacks, and grades it by EV, said so", async () => {
      const { ask, asked } = pair(CHART_OPENED, NODES.opened);
      const s = solving(answer(RUN));
      const g = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, ask, 0, "library", s.demand);
      expect(asked).toHaveLength(1);
      expect(s.asked).toHaveLength(1);
      expect(s.asked[0]).toMatchObject({ study: true, preflop_solve: true, pf_tree: { sizing: "chart" }, stacks: pfOwnStacks(short), stack: 100 });
      expect(s.asked[0]).not.toHaveProperty("triage");
      expect(g).toMatchObject({ source: "preflop-solve", byEv: true, matched: "raise" });
      expect(g.pfWhy).toBeUndefined();
      expect(g.pfSolve).toBe("solved");
      expect(g.note).toContain(pfSolvedNote(null));
      expect(g.note).toContain(PF_NO_RAKE_SOLVED);
      expect(g.label).toContain("run in this browser");
      expect(g.version).toBe("build:t+pf:lz4_6max_s100-100-100-100-100-30_ch:solved");
    });
    it("solves a site's game with an ante no stored game has at the nearest solve depth, as the stored games are met", async () => {
      const anted = (stacks: Record<string, number>) => {
        const r = site(line, "BTN", stacks);
        return { ...r, hand: { ...r.hand, ante: 0.1 } } as ReplayedHand;
      };
      expect(pfOut({ site: "PokerStars" }, anted(even(90)))).toMatch(/^The preflop solve is stored for no ante, or a 0\.17bb ante a seat .*\.$/);
      expect(pfOut({ site: "PokerStars" }, anted(even(90)))).not.toContain("Practice");
      const s = solving(answer(RUN));
      const g = await gradeDecision({ id: "x", site: "PokerStars" }, anted(even(90)), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", s.demand);
      expect(s.asked[0]).toMatchObject({ preflop_solve: true, stack: 90, ante: 0.1 });
      expect(s.asked[0]).not.toHaveProperty("stacks");
      expect(g).toMatchObject({ source: "preflop-solve", byEv: true });
      expect(g.note).toBe(PF_NO_RAKE_SOLVED);
      // (87bb: the 90bb game, said how far)
      const s2 = solving(answer(RUN));
      const g2 = await gradeDecision({ id: "x", site: "PokerStars" }, anted(even(87)), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", s2.demand);
      expect(s2.asked[0]).toMatchObject({ stack: 90 });
      expect(g2).toMatchObject({ pfDepth: 90 });
      expect(g2.note).toContain("read against the 90bb game solved in this browser, the nearest your stacks: you have 87bb effective, and every seat still in is within 3% of 90bb");
      expect(PF_SOLVE_DEPTHS).toContain(90);
    });
    it("keeps the chart's grade where the game wasn't solved, and marks whether a run with more time can", async () => {
      const later = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", solving({ unsolved: "past the budget", later: true }).demand);
      expect(later).toMatchObject({ source: "charts", byEv: false, pfWhy: "past the budget", pfSolve: "later" });
      const tried = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", solving({ unsolved: "too big" }).demand);
      expect(tried).toMatchObject({ source: "charts", pfWhy: "too big", pfSolve: "sized" });
      // (a node short of finished is no grade: pfGrade.ts readNode)
      const part = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", solving(answer({ ...RUN, pf_solve: { ...(RUN.pf_solve as object), done: false } })).demand);
      expect(part).toMatchObject({ source: "charts", pfSolve: "sized" });
      expect(part.pfWhy).toMatch(/hasn't finished/);
      // (a run with its budget off says so, and a run that solves asks it again)
      const off = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", null);
      expect(off).toMatchObject({ source: "charts", pfSolve: "later" });
      expect(off.pfWhy).toMatch(/^The stacks are too far from the stored games' .* This run solves no preflop game \(its time budget is off\)\.$/);
      // (a stop stops the run)
      const stop: PfOnDemand = { node: async () => Promise.reject(new SolverError("cancelled", "cancelled")) };
      await expect(gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", stop)).rejects.toThrow();
    });
    it("never solves a site's tournament hand (it keeps no prizes), and changes nothing where no demand is given", async () => {
      const s = solving(answer(RUN));
      const t = await gradeDecision({ id: "h1", tournament: "x" } as never, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", s.demand);
      expect(s.asked).toHaveLength(0);
      expect(t.source).toBe("charts");
      const plain = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask);
      expect(plain.pfSolve).toBeUndefined();
      expect(pfSolvable({ tournament: "x" } as never, site(line))).toBe(false);
      expect(pfSolvable({ setup: { sizes: { flop: [50] } } } as never, site(line))).toBe(false);
      expect(pfSolvable({}, site(line))).toBe(true);
    });
    it("solves a Practice hand's own game as Practice asks it", async () => {
      // (90bb: no stored game, as Practice keeps exact depths)
      let h: PracticeHand = { ...newHand(6, 90, 0, 7, { pfSolve: true }), hero: "BTN" };
      for (const m of OPEN) h = withVillain(h, m);
      const { rec, replayed } = kept(h, CHART_OPENED, RUN, 2, BEHIND);
      expect(pfOut(rec, replayed)).toMatch(/stored for stacks of/);
      const s = solving(answer(RUN));
      const g = await gradeDecision(rec, replayed, "preflop", yours(replayed), pair(CHART_OPENED, NODES.opened).ask, 0, "library", s.demand);
      expect(s.asked[0]).toMatchObject({ preflop_solve: true, stack: 90, pf_tree: { sizing: "chart" } });
      expect(g).toMatchObject({ source: "preflop-solve", byEv: true });
      expect(g.note).toBeUndefined();
    });
    it("asks again, in a run that solves, a chart's grade its budget stopped, and one from before runs solved", () => {
      let h: PracticeHand = { ...newHand(6, 90, 0, 7, { pfSolve: true }), hero: "BTN" };
      for (const m of OPEN) h = withVillain(h, m);
      const { rec } = kept(h, CHART_OPENED, RUN, 2, BEHIND);
      const stored = { ...kept(table("BTN", OPEN), CHART_OPENED, NODES.opened, 2, BEHIND).rec, id: "stored" };
      const chart = (id: string, handId: string, o: Partial<DecisionRecord> = {}): DecisionRecord => ({ id, handId, street: "preflop", pos: "BTN", action: "raise to 7.5", verdict: "Correct", evLossBb: null, lossPct: null, source: "charts", label: "Preflop charts · approximate", gradedAt: 0, ...o });
      const ds = [
        chart("later", rec.id, { pfWhy: "past the budget", pfSolve: "later" }),
        chart("tried", rec.id, { pfWhy: "too big", pfSolve: "tried" }),
        chart("old", rec.id, { pfWhy: "The preflop solve is stored for stacks of 20, 25 ... only; the nearest is 80bb." }),
        chart("storedWhy", stored.id, { pfWhy: "The line has left the solve's sizes." }),
        chart("flop", rec.id, { street: "flop", pfWhy: "x" }),
      ];
      const plain = answeredIds(ds, [rec, stored]);
      expect(ds.every((d) => plain.has(d.id))).toBe(true);
      const run = answeredIds(ds, [rec, stored], true);
      expect(["later", "old"].filter((x) => !run.has(x))).toEqual(["later", "old"]);
      expect(["tried", "storedWhy", "flop"].every((x) => run.has(x))).toBe(true);
    });
    it("asks again, in any run, a site's chart grade refused for a raise off the solve's size before a raise within 10% was read at it", () => {
      const practice = { ...kept(table("BTN", OPEN), CHART_OPENED, NODES.opened, 2, BEHIND).rec, id: "practice" };
      const site = { ...practice, id: "site", site: "PokerStars" };
      const chart = (id: string, handId: string, pfWhy: string): DecisionRecord => ({ id, handId, street: "preflop", pos: "BTN", action: "raise to 11", verdict: "Correct", evLossBb: null, lossPct: null, source: "charts", label: "Preflop charts · approximate", gradedAt: 0, pfWhy });
      const ds = [
        chart("line", "site", "The line has left the solve's sizes: CO's raise to 2.6bb is played as the solve's size, 2.5bb."),
        chart("own", "site", "The solve has no such move here: you played raise 11bb, and it has raise 10bb, call, fold."),
        chart("far", "site", "The line has left the solve's sizes: CO's raise to 7bb is played as the solve's size, 5bb, past the 10% a raise is read within."),
        chart("farOwn", "site", "The solve has no such move here: you played raise 9bb, and it has raise 7.5bb, call, fold, past the 10% a raise is read within."),
        chart("kind", "site", "The solve has no move of that kind here: you played all-in, and it has raise 7.5bb, call, fold."),
        chart("table", "practice", "The line has left the solve's sizes: BTN's raise to 9bb is played as the solve's size, 7.5bb."),
      ];
      for (const solving of [false, true]) {
        const ids = answeredIds(ds, [practice, site], solving);
        expect(["line", "own"].filter((x) => ids.has(x))).toEqual([]);
        expect(ids.has("table")).toBe(true);
        // (a raise past the 10%, a move the charts' tree hasn't: asked again once by a run that solves games at a hand's own
        // sizes, and never after one did)
        expect(["far", "farOwn", "kind"].every((x) => ids.has(x))).toBe(!solving);
        const asked = answeredIds(ds.map((d) => ({ ...d, pfSolve: "sized" as const })), [practice, site], solving);
        expect(["far", "farOwn", "kind", "table"].every((x) => asked.has(x))).toBe(true);
      }
    });

    it("asks again once, in any run, a site's chart grade refused for a seat's stack before the seats still to act were taken apart", async () => {
      const practice = { ...kept(table("BTN", OPEN), CHART_OPENED, NODES.opened, 2, BEHIND).rec, id: "practice" };
      const poker = { ...practice, id: "site", site: "PokerStars" };
      const chart = (id: string, handId: string, pfWhy: string, o: Partial<DecisionRecord> = {}): DecisionRecord => ({ id, handId, street: "preflop", pos: "BTN", action: "raise to 7.5", verdict: "Correct", evLossBb: null, lossPct: null, source: "charts", label: "Preflop charts · approximate", gradedAt: 0, pfWhy, ...o });
      const before = "The stacks are too far from the stored games' (20, 25, 30, 40, 50, 60, 80, 100, 125, 150 or 200bb): the nearest to your 100bb effective is 100bb, and BB's 60bb effective is 40% off it, past the 15% the grade takes.";
      const now = (await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask)).pfWhy!;
      const ds = [chart("old", "site", before), chart("oldTried", "site", `${before} A game at this hand's own stacks and sizes can't be solved either: x.`, { pfSolve: "sized" }), chart("new", "site", now), chart("table", "practice", before)];
      for (const solving of [false, true]) expect([...answeredIds(ds, [practice, poker], solving)]).toEqual(["new", "table"]);
    });
    it("asks again once, in a run that solves, a Mistake or worse by a game solved here before its solves tried every action", async () => {
      const practice = { ...kept(table("BTN", OPEN), CHART_OPENED, NODES.opened, 2, BEHIND).rec, id: "practice" };
      const poker = { ...practice, id: "site", site: "PokerStars" };
      const g = await gradeDecision({ id: "x", site: "PokerStars" }, site(line, "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", solving(answer(RUN)).demand);
      const old = (id: string, handId: string, o: Partial<DecisionRecord>): DecisionRecord => ({ ...g, id, handId, pfSolve: undefined, verdict: "Blunder", ...o });
      const ds = [old("blunder", "site", {}), old("mistake", "practice", { verdict: "Mistake" }), old("fine", "site", { verdict: "Inaccuracy" }), old("since", "site", { pfSolve: "solved" }),
        old("stored", "site", { version: "build:t+pf:lz4_6max_100bb_ch:stored" }), old("gone", "deleted", {})];
      expect([...answeredIds(ds, [practice, poker], false)]).toEqual(ds.map((d) => d.id));
      expect([...answeredIds(ds, [practice, poker], true)]).toEqual(["fine", "since", "stored", "gone"]);
    });
    it("leaves the seats that folded first out of a game it solves, at 6 players or fewer, and says so", async () => {
      // (you open the button; the 30bb big blind is too short for the 100bb game)
      const folded: Move[] = [...["UTG", "HJ", "CO"].map((pos): Move => ({ pos, action: "fold" })), { pos: "BTN", action: "raise", to: 2.5 }];
      const s = solving({ unsolved: "past the budget", later: true });
      await gradeDecision({ id: "x", site: "PokerStars" }, site(folded, "BTN", { ...short, UTG: 250, HJ: 250, SB: 120 }), "preflop", 3, pair(CHART, NODES.first).ask, 0, "library", s.demand);
      // (each stack capped at the deepest of the seats left)
      expect(s.asked[0]).toMatchObject({ players: 3, hero: "BTN", stack: 100, stacks: { BTN: 100, SB: 100, BB: 30 }, preflop: [] });
      const first = { ...NODES.first, actor: "BTN", pf_solve: RUN.pf_solve } as AdvisorResponse;
      const g = await gradeDecision({ id: "x", site: "PokerStars" }, site(folded, "BTN", short), "preflop", 3, pair(CHART, NODES.first).ask, 0, "library", solving(answer(first)).demand);
      expect(g, JSON.stringify(g)).toMatchObject({ source: "preflop-solve", byEv: true });
      expect(g.note).toContain("read at the 3-handed game left after the UTG, the HJ and the CO folded first, without the little their folds say of the cards left");
      expect(g.note).toContain(pfSolvedNote(null));
      // (one fold is enough)
      const five = solving({ unsolved: "past the budget", later: true });
      await gradeDecision({ id: "x", site: "PokerStars" }, site([...folded.slice(0, 1), { pos: "HJ", action: "raise", to: 2.5 }, { pos: "CO", action: "fold" }, { pos: "BTN", action: "raise", to: 7.5 }], "BTN", short), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask, 0, "library", five.demand);
      expect(five.asked[0]).toMatchObject({ players: 5, stacks: { HJ: 100, CO: 100, BTN: 100, SB: 100, BB: 30 } });
    });

    describe("at the hand's own raise sizes (docs/ACCURACY.md section 46)", () => {
      /** the node of the game solved at a 3bet of 3.5 times the open, 8.75bb, where the stored game's is to 7.5bb */
      const OWN_KEY = "lz4_6max_100bb_ch_at-t3.5";
      const own = (o: object = {}) => ({ ...RUN, actions: NODES.opened.actions!.map((a) => (a.action === "raise" ? { ...a, amount_bb: 8.75 } : a)), pf_solve: { ...(RUN.pf_solve as object), key: OWN_KEY }, ...o }) as AdvisorResponse;
      const raised = (to: number) => [...OPEN, { pos: "BTN", action: "raise", to } as Move];
      const grade = (r: ReplayedHand, node: AdvisorResponse, demand: PfOnDemand | null | undefined, stored: AdvisorResponse = NODES.opened) =>
        gradeDecision({ id: "x", site: "PokerStars" }, r, "preflop", 3, pair(CHART_OPENED, stored).ask, 0, "library", demand === undefined ? solving(answer(node)).demand : demand);

      it("solves the stored game's table with the line's raises in it, grades by EV, and says the sizes it was solved at", async () => {
        const s = solving(answer(own()));
        const g = await grade(site(raised(9)), own(), s.demand);
        expect(s.asked).toHaveLength(1);
        expect(s.asked[0]).toMatchObject({ study: true, preflop_solve: true, stack: 100, pf_tree: { sizing: "chart", at: { ip_3bet: 3.5 } } });
        expect(s.asked[0]).not.toHaveProperty("stacks");
        expect(g).toMatchObject({ source: "preflop-solve", byEv: true, matched: "raise" });
        expect(g.evLossBb).not.toBeNull();
        expect(g).not.toHaveProperty("pfWhy");
        expect(g.label).toContain("run in this browser");
        expect(g.label).toContain(`${PF_SIZES_READ}: your raise to 9bb as 8.75bb`);
        expect(g.note).toContain("solved in this browser at this hand's own sizes: a 3bet to 8.75bb (your only raise there, so what its size costs isn't graded)");
        expect(g.note).toContain(PF_NO_RAKE_SOLVED);
        expect(g.version).toBe(`build:t+pf:${OWN_KEY}:solved`);
      });
      it("leaves a decision the stored game takes to it, and asks nothing of the demand", async () => {
        const s = solving(answer(own()));
        const g = await grade(site(raised(8)), own(), s.demand);
        expect(s.asked).toHaveLength(0);
        expect(g).toMatchObject({ source: "preflop-solve", version: expect.not.stringContaining("solved") });
        // (and one the stored game refuses for another reason than its sizes: no game of its own would take it either)
        const rough = await grade(site(raised(8)), own(), s.demand, { ...NODES.opened, rough: true } as AdvisorResponse);
        expect(s.asked).toHaveLength(0);
        expect(rough).toMatchObject({ source: "charts", pfSolve: "sized", pfWhy: expect.stringContaining("rarely plays") });
      });
      it("solves nothing for a line the solver's tree can't hold, and says which raise or call it is", async () => {
        const s = solving(answer(own()));
        const g = await grade(site(raised(20)), own(), s.demand);
        expect(s.asked).toHaveLength(0);
        expect(g).toMatchObject({ source: "charts", byEv: false, evLossBb: null, pfSolve: "sized" });
        expect(g.label).toBe("Preflop charts · approximate");
        expect(g.pfWhy).toBe(
          "The solve has no such move here: you played raise 20bb, and it has raise 7.5bb, call, fold, past the 10% a raise is read within. A game at this hand's own sizes can't be solved either: your raise to 20bb is past the sizes it takes for a 3bet (2 to 5 times the raise).",
        );
        // (a line the stored game's tree lacks, in the solver's words, is a sentence too)
        const none = await grade(site(raised(20)), own(), s.demand, { ...NODES.opened, error: "it has no raise for BTN here" } as AdvisorResponse);
        expect(none.pfWhy).toMatch(/^The solve's tree doesn't hold this line: it has no raise for BTN here\. A game at this hand's own sizes can't be solved either/);
        // (the same at the hand's own stacks, no stored game's)
        const t = await grade(site(raised(20), "BTN", short), own(), s.demand);
        expect(s.asked).toHaveLength(0);
        expect(t.pfWhy).toMatch(/^The stacks are too far .* A game at this hand's own stacks and sizes can't be solved either: your raise to 20bb is past/);
      });
      it("marks what the run left: for one with more time, asked and refused, the budget off", async () => {
        const later = await grade(site(raised(9)), own(), solving({ unsolved: "past the budget.", later: true }).demand);
        expect(later).toMatchObject({ source: "charts", pfSolve: "later" });
        expect(later.pfWhy).toMatch(/^The solve has no such move here.* past the budget\.$/);
        const refused = await grade(site(raised(9)), own(), solving({ unsolved: "too big." }).demand);
        expect(refused).toMatchObject({ source: "charts", pfSolve: "sized", pfWhy: expect.stringMatching(/too big\.$/) });
        const off = await grade(site(raised(9)), own(), null);
        expect(off).toMatchObject({ source: "charts", pfSolve: "later", pfWhy: expect.stringContaining("This run solves no preflop game (its time budget is off).") });
        const none = await gradeDecision({ id: "x", site: "PokerStars" }, site(raised(9)), "preflop", 3, pair(CHART_OPENED, NODES.opened).ask);
        expect(none.pfSolve).toBeUndefined();
      });
      it("asks a hand's own stacks and its own sizes in one game", async () => {
        const s = solving(answer(own()));
        const g = await grade(site(raised(9), "BTN", short), own(), s.demand);
        expect(s.asked[0]).toMatchObject({ stacks: pfOwnStacks(short), pf_tree: { sizing: "chart", at: { ip_3bet: 3.5 } } });
        expect(g).toMatchObject({ source: "preflop-solve", byEv: true });
        expect(g.note).toContain(pfSolvedNote(null));
        expect(g.note).toContain("at this hand's own sizes: a 3bet to 8.75bb");
      });
      it("leaves a Practice hand to its own game: its sizes are the table's", async () => {
        const { rec, replayed } = kept(table("BB", [...OPEN, ...TO_BB]), CHART_BB, NODES.offSize, 2);
        const s = solving(answer(own()));
        const g = await gradeDecision(rec, replayed, "preflop", yours(replayed), pair(CHART_BB, NODES.offSize).ask, 0, "library", s.demand);
        expect(s.asked).toHaveLength(0);
        expect(g.source).toBe("charts");
      });
    });

    describe("a run's games, solved for together", () => {
      const hand = (n: number, size: string) =>
        [
          `PokerStars Hand #${n}: Hold'em No Limit ($0.50/$1.00 USD) - 2026/12/01 10:00:00 ET`,
          "Table 'T' 6-max Seat #4 is the button",
          ...["Ann", "Bob", "Cat", "Hero", "Dan", "Eve"].map((p, i) => `Seat ${i + 1}: ${p} ($100 in chips)`),
          "Dan: posts small blind $0.50",
          "Eve: posts big blind $1",
          "*** HOLE CARDS ***",
          "Dealt to Hero [Ah Kd]",
          "Ann: raises $1.50 to $2.50",
          "Bob: folds",
          "Cat: folds",
          `Hero: raises $${(Number(size) - 2.5).toFixed(2)} to $${size}`,
          "Dan: folds",
          "Eve: folds",
          "Ann: folds",
          "*** SUMMARY ***",
          "Total pot $6.50 | Rake $0",
        ].join("\n");
      const hands = ["9", "7.50", "8.60", "20", "6"].map((s, i) => ({ id: `h${i}`, site: "PokerStars", text: hand(i + 1, s) }) as HandRecord);
      const at = (st: AdvisorState) => ((st.pf_tree as { at?: { ip_3bet?: number } }).at?.ip_3bet ?? 3) * 2.5;
      const node = (to: number) => ({ ...RUN, actions: NODES.opened.actions!.map((a) => (a.action === "raise" ? { ...a, amount_bb: to } : a)) }) as AdvisorResponse;
      const run = async (o: { left?: number; abortAt?: number; kept?: { table: string; tree: { sizing: "chart" } }[] } = {}) => {
        const asked: AdvisorState[] = [];
        const first: DecisionRecord[] = [];
        const again: [number, number, DecisionRecord[]][] = [];
        const games: [number, number, number][] = [];
        const ctl = new AbortController();
        const demand: PfOnDemand = {
          node: async (st) => {
            asked.push(st);
            if (asked.length === o.abortAt) {
              ctl.abort();
              throw new SolverError("cancelled", "cancelled");
            }
            return answer(node(at(st)));
          },
          kept: async () => o.kept ?? [],
          ...(o.left !== undefined ? { left: () => o.left! } : {}),
        };
        const r = await gradeHands(hands, "preflop", new Set(), pair(CHART_OPENED, NODES.opened).ask, {
          pause: async () => {},
          signal: ctl.signal,
          demand,
          onHand: (_k, _n, ds) => void first.push(...ds),
          onGame: (...a) => void games.push(a),
          onSolved: (k, n, ds) => void again.push([k, n, ds]),
        });
        return { r, asked, first, again, games };
      };

      it("grades every hand first, then solves the fewest games, the one most decisions wait for before the others", async () => {
        const { r, asked, first, again, games } = await run();
        expect(r).toEqual({ graded: 5, hands: 5, stopped: false });
        // (each hand at once: by the stored game, by the charts with why, or by the charts until its game is solved)
        expect(first.map((d) => [d.source, d.pfSolve])).toEqual([["charts", "later"], ["preflop-solve", undefined], ["charts", "later"], ["charts", "sized"], ["charts", "later"]]);
        expect(first[0]!.pfWhy).toContain(PF_WAITS);
        // (9bb and 8.6bb are one game, 8.75bb's; 6bb another)
        expect(games).toEqual([[1, 2, 2], [2, 2, 1]]);
        expect(asked.map((s) => s.pf_tree)).toEqual([3.5, 3.5, 2.5].map((x) => ({ sizing: "chart", at: { ip_3bet: x } })));
        expect(again.map(([k, n, ds]) => [k, n, ds.map((d) => [d.id, d.source, d.byEv])])).toEqual([
          [1, 2, [["h0|preflop|3", "preflop-solve", true], ["h2|preflop|3", "preflop-solve", true]]],
          [2, 2, [["h4|preflop|3", "preflop-solve", true]]],
        ]);
      });
      it("leaves the games its budget has no time for to the charts, and counts them", async () => {
        const { r, asked, again } = await run({ left: 0 });
        expect(r).toEqual({ graded: 5, hands: 5, stopped: false, unsolved: 2 });
        expect([asked, again]).toEqual([[], []]);
      });
      it("keeps what a stopped run had solved", async () => {
        const { r, again } = await run({ abortAt: 2 });
        expect(r.stopped).toBe(true);
        expect(again.map(([, , ds]) => ds.map((d) => d.id))).toEqual([["h0|preflop|3"]]);
      });
      it("without a place to put them, solves each as it's met", async () => {
        const s = solving(answer(node(8.75)));
        const out: DecisionRecord[] = [];
        await gradeHands([hands[0]!], "preflop", new Set(), pair(CHART_OPENED, NODES.opened).ask, { pause: async () => {}, demand: s.demand, onHand: (_k, _n, ds) => void out.push(...ds) });
        expect(s.asked).toHaveLength(1);
        expect(out[0]).toMatchObject({ source: "preflop-solve", byEv: true });
      });
    });
  });
});

describe("a Practice hand of a stored tournament spot", () => {
  /** a hand of a session set to this preset, everyone folding to the big blind, kept as Practice keeps it */
  const keptHand = (name: string, bounty?: TournamentOptions["bounty"]) => {
    const st = ALL_PRESETS.find((p) => p.name === name)!;
    const { players, stack, ante, draft } = stageDraft(st);
    const tournament = { ...readDraft(draft, players, stack, 250).value!, ...(bounty ? { bounty } : {}) };
    let h = newHand(players, stack, 0, 7, { ante, tournament, pfSolve: true });
    for (const p of seatsOf(players).slice(0, -1)) h = withVillain(h, { pos: p, action: "fold" });
    const rec = practiceRecord({ ...h, result: finish(h) }, { id: "s", startedAt: 1 }, new Date(2));
    return { rec, replayed: importHand(rec.text), stack };
  };

  it("keeps its prizes, asks its answers in prize equity, and is graded by the stored solve", () => {
    for (const name of ["Sit & go bubble", "Final table", "Final table, 6 left, 20bb average, chip leader on the button", "Final-table bubble, PKO 2.5 a head", "Satellite, 2 seats for 4 left, 10bb average, equal stacks"]) {
      const { rec, replayed } = keptHand(name);
      expect(rec.setup?.tournament?.payouts, name).toBeTruthy();
      expect(pfOut(rec, replayed), name).toBeNull();
      const st = adviceStateAt(replayed, "preflop", 0, "preflop", rec.setup);
      expect(st.payouts, name).toEqual(rec.setup!.tournament!.payouts);
    }
  });

  it("isn't graded by a solve where its game isn't the one stored, and says which are", () => {
    const ko = keptHand("Sit & go bubble", { format: "ko", seats: { CO: 10, BTN: 10, SB: 10, BB: 10 }, field: 10 });
    expect(pfOut(ko.rec, ko.replayed)).toMatch(/stored only for these spots.*final-table set/);
    const old = keptHand("Sit & go bubble");
    const setup = { ...old.rec.setup! };
    delete setup.tournament;
    expect(pfOut({ ...old.rec, setup }, old.replayed)).toMatch(/aren't kept with this hand/);
  });

  it("is solved in prize equity in this browser where no stored solve is of it, as Practice solves it (W18)", async () => {
    const ko = keptHand("Sit & go bubble", { format: "ko", seats: { CO: 10, BTN: 10, SB: 10, BB: 10 }, field: 10 });
    expect(pfSolvable(ko.rec, ko.replayed)).toBe(true);
    const asked: AdvisorState[] = [];
    const demand: PfOnDemand = { node: async (s) => (asked.push(s), { unsolved: "This game's preflop is being solved in this browser." }) };
    const ask: Ask = async (s) => answer(s.preflop_solve ? { study: "pf_unsolved", street: "preflop", key: "icm4_x" } : CHART);
    const i = ko.replayed.lines.preflop.findIndex((m) => m.pos === ko.replayed.hand.hero);
    const g = await gradeDecision(ko.rec, ko.replayed, "preflop", i, ask, 0, "library", demand);
    expect(asked[0]).toMatchObject({ preflop_solve: true, payouts: ko.rec.setup!.tournament!.payouts, bounties: { format: "ko" } });
    expect(g).toMatchObject({ source: "charts", pfSolve: "tried", pfWhy: "This game's preflop is being solved in this browser." });
    // (one kept before its prizes were, or a site's, can't be: no prizes to solve it in)
    const setup = { ...ko.rec.setup! };
    delete setup.tournament;
    expect(pfSolvable({ ...ko.rec, setup }, ko.replayed)).toBe(false);
    expect(pfSolvable({ ...ko.rec, site: "PokerStars" }, ko.replayed)).toBe(false);
  });

  it("in chip EV is graded as Practice grades it: a stored chip EV spot or one solved on demand on the tournament tree for chips, the grid's at equal stacks (W18)", async () => {
    /** a chip EV hand at these stacks, everyone folding to the big blind, kept */
    const chipHand = (players: number, stack: number, ante: number, stacks: Record<string, number>) => {
      let h = newHand(players, stack, 0, 7, { ante, tournament: { model: "chips", stacks }, pfSolve: true });
      for (const p of seatsOf(players).slice(0, -1)) h = withVillain(h, { pos: p, action: "fold" });
      const rec = practiceRecord({ ...h, result: finish(h) }, { id: "s", startedAt: 1 }, new Date(2));
      return { rec, replayed: importHand(rec.text) };
    };
    const ask = (asked: AdvisorState[]): Ask => async (s) => (asked.push(s), answer(s.preflop_solve ? { study: "pf_unsolved", street: "preflop", key: "x" } : CHART));
    // (a stored chip EV spot: the tournament tree, asked with one prize)
    const st = CHIP_SET.find((p) => PF_ICM_STORED.includes(p))!;
    const { players, stack, ante, draft } = stageDraft(st);
    const stored = chipHand(players, stack, ante, readDraft({ ...draft, model: "chips" }, players, stack, 250).value!.stacks);
    expect(stored.rec.setup?.chipEv).toBe(true);
    expect(pfOut(stored.rec, stored.replayed)).toBeNull();
    expect(chipTreeOf(stored.rec, stored.replayed)).toBe(true);
    const a1: AdvisorState[] = [];
    await gradeDecision(stored.rec, stored.replayed, "preflop", stored.replayed.lines.preflop.findIndex((m) => m.pos === stored.replayed.hand.hero), ask(a1));
    expect(a1.find((x) => x.preflop_solve)).toMatchObject({ payouts: [1] });
    // (stacks no stored solve has: solved on demand, on the tournament tree for chips)
    const odd = chipHand(6, 100, 0, { UTG: 60 });
    expect(pfOut(odd.rec, odd.replayed)).toMatch(/^The preflop solve is stored for equal stacks only in chip EV/);
    expect([pfSolvable(odd.rec, odd.replayed), chipTreeOf(odd.rec, odd.replayed)]).toEqual([true, true]);
    const a2: AdvisorState[] = [];
    const demand: PfOnDemand = { node: async (s) => (a2.push(s), { unsolved: "being solved" }) };
    await gradeDecision(odd.rec, odd.replayed, "preflop", odd.replayed.lines.preflop.findIndex((m) => m.pos === odd.replayed.hand.hero), ask([]), 0, "library", demand);
    expect(a2[0]).toMatchObject({ payouts: [1], stacks: { UTG: 60 } });
    // (equal stacks the cash grid stores: the cash game's solve, with no prize)
    const grid = chipHand(6, 100, 0, {});
    expect([pfOut(grid.rec, grid.replayed), chipTreeOf(grid.rec, grid.replayed)]).toEqual([null, false]);
    const a3: AdvisorState[] = [];
    await gradeDecision(grid.rec, grid.replayed, "preflop", grid.replayed.lines.preflop.findIndex((m) => m.pos === grid.replayed.hand.hero), ask(a3));
    expect(a3.find((x) => x.preflop_solve)).not.toHaveProperty("payouts");
  });
});

describe("what you'd done earlier in the hand", () => {
  // Hero opens the cutoff, calls the button's 3-bet, checks the flop and raises its bet, then bets the turn and river
  const TEXT = [
    "PokerStars Hand #9: Hold'em No Limit ($0.50/$1.00 USD) - 2026/11/09 10:00:00 ET",
    "Table 'T' 4-max Seat #2 is the button",
    "Seat 1: Hero ($100 in chips)",
    "Seat 2: Ann ($100 in chips)",
    "Seat 3: Bob ($100 in chips)",
    "Seat 4: Cat ($100 in chips)",
    "Bob: posts small blind $0.50",
    "Cat: posts big blind $1",
    "*** HOLE CARDS ***",
    "Dealt to Hero [Ah Kh]",
    "Hero: raises $1.50 to $2.50",
    "Ann: raises $5.50 to $8",
    "Bob: folds",
    "Cat: folds",
    "Hero: calls $5.50",
    "*** FLOP *** [Kd 7s 2c]",
    "Hero: checks",
    "Ann: bets $5",
    "Hero: raises $10 to $15",
    "Ann: calls $10",
    "*** TURN *** [Kd 7s 2c] [5h]",
    "Hero: bets $20",
    "Ann: calls $20",
    "*** RIVER *** [Kd 7s 2c 5h] [9s]",
    "Hero: bets $30",
    "Ann: folds",
    "Uncalled bet ($30) returned to Hero",
    "Hero collected $87.50 from pot",
    "*** SUMMARY ***",
    "Total pot $87.50 | Rake $0",
  ].join("\n");

  it("keeps your first preflop decision, a check before a flop raise, and your flop and turn bets before the river", () => {
    const r = importHand(TEXT);
    const at = (street: "preflop" | "flop" | "turn" | "river") => r.lines[street].flatMap((m, i) => (m.pos === r.hand.hero ? [earlierAt(r, street, i)] : []));
    expect(at("preflop")).toEqual([{ firstIn: true, callers: 0 }, { firstIn: false, callers: 0 }]);
    expect(at("flop")).toEqual([{ ownCheck: false }, { ownCheck: true }]);
    expect(at("turn")).toEqual([{ flopAggr: true }]);
    expect(at("river")).toEqual([{ flopAggr: true, turnAggr: true }]);
  });

  it("counts the calls of the open before a blind's decision, so its squeeze is one", () => {
    const r = importHand(
      [
        "PokerStars Hand #10: Hold'em No Limit ($0.50/$1.00 USD) - 2026/11/10 10:00:00 ET",
        "Table 'T' 4-max Seat #2 is the button",
        "Seat 1: Ann ($100 in chips)",
        "Seat 2: Bob ($100 in chips)",
        "Seat 3: Cat ($100 in chips)",
        "Seat 4: Hero ($100 in chips)",
        "Cat: posts small blind $0.50",
        "Hero: posts big blind $1",
        "*** HOLE CARDS ***",
        "Dealt to Hero [Qs Qd]",
        "Ann: folds",
        "Bob: raises $1.50 to $2.50",
        "Cat: calls $2",
        "Hero: raises $10.50 to $13",
        "Bob: folds",
        "Cat: folds",
        "Uncalled bet ($10.50) returned to Hero",
        "Hero collected $6 from pot",
        "*** SUMMARY ***",
        "Total pot $6 | Rake $0",
      ].join("\n"),
    );
    expect(situationAt(r, "preflop", 3).situation).toBe("BB defence");
    expect(earlierAt(r, "preflop", 3)).toEqual({ firstIn: true, callers: 1 });
  });

  it("gives a grade kept before then its facts from the hand's history, and leaves one that has them", async () => {
    const r = importHand(TEXT);
    const kept = (street: string, i: number, o: Partial<DecisionRecord> = {}): DecisionRecord =>
      ({ id: `h9|${street}|${i}`, handId: "h9", street, i, pos: r.lines[street as "flop"][i]!.pos, action: "x", verdict: "Best", evLossBb: 0, lossPct: 0, source: "live", label: "", gradedAt: 0, ...o }) as DecisionRecord;
    const old = [kept("preflop", 4), kept("flop", 2), kept("river", 0), kept("turn", 0), kept("flop", 0, { ownCheck: false })];
    // (an id from before `i` was kept: its last part)
    const noI = { ...kept("preflop", 0), i: undefined };
    const filled = await fillEarlier([...old, noI], new Map([["h9", { text: TEXT }]]));
    expect(filled.map((d) => [d.street, d.i, d.firstIn, d.ownCheck, d.flopAggr, d.turnAggr])).toEqual([
      ["preflop", 4, false, undefined, undefined, undefined],
      ["flop", 2, undefined, true, undefined, undefined],
      ["river", 0, undefined, undefined, true, true],
      ["preflop", undefined, true, undefined, undefined, undefined],
    ]);
    expect(filled.every((d) => !lacksEarlier(d))).toBe(true);
    // a hand not kept, or one that no longer reads, is left as it was
    expect(await fillEarlier(old, new Map())).toEqual([]);
    expect(await fillEarlier(old, new Map([["h9", { text: "not a hand" }]]))).toEqual([]);
  });
});
