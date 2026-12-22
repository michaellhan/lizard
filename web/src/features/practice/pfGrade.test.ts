// A session graded by the preflop solve: what it reads of a node the real engine answered (test/fixtures/pf_nodes.json,
// from Advisor.advise on the stored solve, on the worker's own path), where it refuses, and how the grade goes on from
// there. The chart answers here are the engine's for the same spots.
import { describe, expect, it, vi } from "vitest";
import nodes from "@/test/fixtures/pf_nodes.json";
import untrained from "@/test/fixtures/pf_untrained.json";
import { keptHand } from "./keep";
import { adviceKey, needOf, pfKey } from "./flow";
import { chartFreqs, gradedOn, optionsAt, pfAgain, PF_MODEL, PF_OFF_PATH, PF_SIZE_TOL, PF_SIZES_READ, pfNodeRead, pfPlayed, pfRead, pfWords, plainReason, UNTRAINED_LOSS, UNTRAINED_POT, UNTRAINED_SHARE, untrainedMoves, type HeldAnswer, type PfAsked } from "./pfGrade";
import { dealNext, decide, following, gradeMix, newHand, optionsOf, pfBlocked, pfRunsHere, PF_SOLVE_FIRST, pfSolvable, pfState, rangeAt, setupOf, simOf, stateFor, studyOf, withVillain, type PracticeHand } from "./practice";
import { reviewed } from "./review";
import { afterDecision, freshSession, toRecord } from "./session";
import { retrySpot } from "./SessionRetry";
import { addCell, rowOf } from "@/features/history/history";
import { streetTotals } from "@/features/history/progress";
import { answerChange, handMistake, retried, spotKey } from "@/features/review/mistakes";
import { askAgain, askSolver } from "@/features/review/retry";
import { basisOf } from "@/grading/basis";
import { CHART_PARTS } from "@/grading/grade";
import { isBasis } from "@/data/shapes";
import { readSetup, scenarioWords } from "@/data/scenarios";
import { SolverClient } from "@/solver/client";
import type { Move } from "@/poker/table";
import type { AdvisorResponse } from "@/solver/protocol";
import { describe as words, provenanceOf } from "@/solver/provenance";
import { PF_FORCED_BUILT } from "@/solver/pfForcedBuilt";
import { PF_ANTE_DEPTHS, PF_ANTE_PLAYERS, PF_DEPTHS, PF_RING_PLAYERS, PF_STRADDLE_DEPTHS, PF_STRADDLE_PLAYERS, pfGameKey, pfStoredAnte } from "@/solver/pfStored";
import type { Provenance, SolveRequest, SolveResult, SolverTransport } from "@/solver/types";

const NODES = nodes as unknown as Record<"first" | "opened" | "offSize" | "other" | "unsolved", AdvisorResponse>;
const CHART_P: Provenance = { source: "charts", approximate: true, mode: "quick", transport: "worker", solverVersion: "1", partial: false, receivedAt: 0 };
const ctx = { mode: "fast" as const, transport: "worker" as const, solverVersion: "1", partial: false, now: 1 };
const asked = (data: AdvisorResponse): SolveResult => ({ data, provenance: provenanceOf(data, ctx) });

const CHART_FIRST: AdvisorResponse = { street: "preflop", pot_bb: 1.5, actions: [{ action: "raise", freq: 1, amount_bb: 2.5 }, { action: "fold", freq: 0 }] };
const CHART_OPENED: AdvisorResponse = { street: "preflop", pot_bb: 4, actions: [{ action: "fold", freq: 0.1 }, { action: "call", freq: 0.6 }, { action: "raise", freq: 0.3, amount_bb: 7.5 }] };
const CHART_BB: AdvisorResponse = { street: "preflop", pot_bb: 4, actions: [{ action: "raise", freq: 0.2, amount_bb: 10 }, { action: "call", freq: 0.7 }, { action: "fold", freq: 0.1 }] };

/** A hand with your seat and cards set, the line played. */
function spot(hero: string, hole: [string, string], line: Move[], opts = {}): PracticeHand {
  let h: PracticeHand = { ...newHand(6, 100, 0, 7, { pfSolve: true, ...opts }), hero };
  h = { ...h, hands: { ...h.hands, [hero]: hole } };
  for (const m of line) h = withVillain(h, m);
  return h;
}
const OPEN: Move[] = [{ pos: "UTG", action: "raise", to: 2.5 }, { pos: "HJ", action: "fold" }, { pos: "CO", action: "fold" }];
const toBb: Move[] = [...OPEN, { pos: "BTN", action: "fold" }, { pos: "SB", action: "fold" }];

const first = () => spot("UTG", ["7h", "2d"], []);
const btn = () => spot("BTN", ["Ah", "Kd"], OPEN);
const bb = () => spot("BB", ["Ah", "Kd"], toBb);

describe("where it can be set", () => {
  const plain = { seat: "moves", preflopOnly: false, pot: null, ante: 0, straddle: false, carry: false, sizes: null, rake: 0, rakeCap: 0 };

  it("is the stored games and nothing else", () => {
    expect(pfBlocked(6, 100, plain)).toBeNull();
    expect(pfBlocked(6, 100, { ...plain, preflopOnly: true })).toBeNull();
    expect(pfBlocked(6, 100, { ...plain, rake: 5, rakeCap: 3 })).toBeNull();
    // (Lizard's grid: 2 to 6 players at the stored depths, raked or not)
    for (const [p, s] of [[2, 100], [3, 20], [4, 40], [5, 200], [6, 60], [6, 125]] as const) {
      expect(pfBlocked(p, s, plain)).toBeNull();
      expect(pfBlocked(p, s, { ...plain, rake: 5, rakeCap: 3 })).toBeNull();
    }
    for (const [p, s, o] of [
      [7, 90, plain],
      [9, 65, plain],
      [6, 65, plain],
      [2, 250, plain],
      [9, 300, plain],
      [6, 12, plain],
      [6, 100, { ...plain, ante: 0.1 }],
      [6, 120, { ...plain, straddle: true }],
      [6, 100, { ...plain, ante: 0.17, straddle: true }],
      [6, 30, { ...plain, ante: 0.17, rake: 5, rakeCap: 3 }],
      [6, 100, { ...plain, rake: 5, rakeCap: 0 }],
      [6, 100, { ...plain, rake: 4, rakeCap: 3 }],
      [6, 100, { ...plain, carry: true }],
      [6, 100, { ...plain, sizes: { flop: [50] } }],
      [6, 100, { ...plain, pot: "srp" }],
      [6, 100, { ...plain, pot: "lib" }],
      [6, 100, { ...plain, tournament: { model: "chips", stacks: { UTG: 60 } } }],
      [6, 100, { ...plain, tournament: { model: "icm", payouts: [50, 30, 20], stacks: {} } }],
    ] as const) expect(pfBlocked(p, s, o as never)).toMatch(/\w+ \w+/);
  });
  it("says when a stack is past what this browser solves, and offers no solve", () => {
    expect(pfBlocked(9, 300, plain)).toMatch(/none can run in this browser: the solve takes stacks up to 250bb\.$/);
    expect(pfSolvable(9, 300, plain)).toBe(false);
    expect(pfSolvable(9, 240, plain)).toBe(true);
  });
  it("is the stored games with an ante or a straddle, as far as they're built", () => {
    // (pfStored.ts PF_FORCED_BUILT: a game is offered where its file at the charts' sizes is in engine/pf/)
    for (const n of PF_STRADDLE_PLAYERS)
      for (const d of PF_STRADDLE_DEPTHS)
        for (const raked of [false, true]) {
          const o = { ...plain, straddle: true, ...(raked ? { rake: 5, rakeCap: 3 } : {}) };
          const built = PF_FORCED_BUILT.includes(pfGameKey(n, d, { forced: "straddle", raked, chart: true }));
          expect(pfBlocked(n, d, o) === null, `${n} ${d} ${raked}`).toBe(built);
        }
    for (const n of PF_ANTE_PLAYERS)
      for (const d of PF_ANTE_DEPTHS) {
        const built = PF_FORCED_BUILT.includes(pfGameKey(n, d, { forced: "ante", chart: true }));
        expect(pfBlocked(n, d, { ...plain, ante: pfStoredAnte(n) }) === null, `${n} ${d}`).toBe(built);
      }
    // the full-ring games (7 to 9 players, neither): offered where the game at the charts' sizes is built
    for (const n of PF_RING_PLAYERS)
      for (const d of PF_DEPTHS)
        for (const raked of [false, true]) {
          const o = { ...plain, ...(raked ? { rake: 5, rakeCap: 3 } : {}) };
          const built = PF_FORCED_BUILT.includes(pfGameKey(n, d, { raked, chart: true }));
          expect(pfBlocked(n, d, o) === null, `${n} ${d} ${raked}`).toBe(built);
        }
  });
  it("is said in words that offer a solve in this browser, or send you to Study where Practice can't run one", () => {
    // (the full-ring games are built at every depth of the grid, so 7 to 9 players are said as the grid is)
    expect(pfBlocked(7, 90, plain)).toMatch(/^The preflop solve is stored for stacks of 20, 25, .* or 200bb only; the nearest is 80bb\. This game needs a solve first: ticked, Practice runs it in this browser beside the table, and the charts grade until it's done\.$/);
    expect(pfBlocked(7, 90, plain)!.endsWith(PF_SOLVE_FIRST)).toBe(true);
    expect(pfBlocked(10, 100, plain)).toMatch(/^The preflop solve is stored for 2 to 6 players without an ante or a straddle(, and at 10 players with .*)?\. This game needs a solve first/);
    // (carried chips, a tournament played out and your own sizes aren't solved beside the table; a tournament whose hands
    // restart from its stacks is, W18: in chips on the tournament tree, or in prize equity)
    expect(pfBlocked(6, 100, { ...plain, tournament: { model: "chips", stacks: { UTG: 60 } } })).toMatch(/^The preflop solve is stored for equal stacks only in chip EV.*\. This game needs a solve first: ticked/);
    expect(pfBlocked(6, 100, { ...plain, carry: true, tournament: { model: "chips", stacks: { UTG: 60 } } })).toMatch(/Practice doesn't start one with a tournament played out \(its stacks move from hand to hand\): Study can\.$/);
    expect(pfBlocked(6, 100, { ...plain, carry: true, tournament: { model: "icm", payouts: [50, 30, 20], stacks: { UTG: 60 } } })).toMatch(/^Played out/);
    expect(pfBlocked(6, 20, { ...plain, ante: 0.1, tournament: { model: "icm", payouts: [50, 30, 20], stacks: { UTG: 12 } } })).toMatch(/^A tournament's preflop solve is stored only for these spots.*\. This game needs a solve first: ticked/);
    // (a spot the solve can't take, said before anything's asked: tournaments/pfIcmOnDemand.ts)
    expect(pfBlocked(6, 300, { ...plain, tournament: { model: "icm", payouts: [50, 30, 20], stacks: {} } })).toMatch(/none can run in this browser: the solve takes stacks up to 250bb \(one has 300bb\)\.$/);
    expect(pfSolvable(6, 20, { ...plain, ante: 0.1, tournament: { model: "icm", payouts: [50, 30, 20], stacks: { UTG: 12 } } })).toBe(true);
    expect(pfSolvable(6, 100, { ...plain, tournament: { model: "chips", stacks: { UTG: 60 } } })).toBe(true);
    expect(pfSolvable(6, 20, { ...plain, ante: 0.1, carry: true, tournament: { model: "icm", payouts: [50, 30, 20], stacks: { UTG: 12 } } })).toBe(false);
    expect(pfSolvable(6, 300, { ...plain, tournament: { model: "icm", payouts: [50, 30, 20], stacks: {} } })).toBe(false);
    expect(pfBlocked(6, 90, { ...plain, carry: true })).toMatch(/Practice doesn't start one with carried chips: Study can\.$/);
    expect(pfBlocked(6, 90, { ...plain, sizes: { flop: [50] } })).toMatch(/Practice doesn't start one with your own bet sizes: Study can\.$/);
    expect(pfSolvable(6, 90, plain)).toBe(true);
    expect(pfSolvable(9, 90, { ...plain, ante: 0.3, straddle: true })).toBe(true);
    expect(pfSolvable(6, 100, plain)).toBe(false); // (stored)
    expect(pfSolvable(10, 100, plain)).toBe(false);
    expect(pfSolvable(6, 90, { ...plain, carry: true })).toBe(false);
    expect(pfSolvable(6, 90, { ...plain, pot: "srp" })).toBe(false);
    expect(pfBlocked(6, 100, { ...plain, ante: 0.1 })).toMatch(/^The preflop solve is stored for no ante, or a 0\.17bb ante a seat \(a 1bb big-blind ante's share at 6 players\)\. This game/);
    expect(pfBlocked(6, 100, { ...plain, ante: 0.17, straddle: true })).toMatch(/^The preflop solve is stored for an ante or a straddle, not both\./);
    expect(pfBlocked(6, 120, { ...plain, straddle: true })).toMatch(/^The preflop solve is stored for a straddle at 6 players (at stacks of .* only; the nearest is \d+bb|at no depth yet)\. This game/);
    expect(pfBlocked(6, 65, plain)).toMatch(/^The preflop solve is stored for stacks of 20, 25, 30, 40, 50, 60, 80, 100, 125, 150 or 200bb only; the nearest is 60bb\. This game needs a solve first/);
  });
  it("marks a hand only where the session can have it", () => {
    expect(newHand(6, 100, 0, 7, { pfSolve: true }).pfSolve).toBe(true);
    expect(newHand(6, 100, 0, 7, {}).pfSolve).toBeUndefined();
    expect(newHand(6, 100, 0, 7, { pfSolve: true, pot: "srp" }).pfSolve).toBeUndefined();
    expect(newHand(3, 100, 0, 7, { pfSolve: true }).pfSolve).toBe(true);
    expect(newHand(7, 100, 0, 7, { pfSolve: true }).pfSolve).toBe(true); // (a full-ring game)
    // (a game no stored solve is of, solved in this browser beside the table: practice.ts pfSolvable)
    expect(newHand(9, 90, 0, 7, { pfSolve: true }).pfSolve).toBe(true);
    expect(newHand(6, 90, 0, 7, { pfSolve: true }).pfSolve).toBe(true);
    expect(newHand(6, 90, 0, 7, { pfSolve: true, carry: true }).pfSolve).toBeUndefined();
    // (and the table knows to solve it: flow.ts needOf's pfRun, room.ts askPf)
    expect(pfRunsHere(newHand(6, 90, 0, 7, { pfSolve: true }))).toBe(true);
    expect(pfRunsHere(newHand(6, 100, 0, 7, { pfSolve: true }))).toBe(false);
    expect(pfRunsHere(newHand(6, 90, 0, 7, {}))).toBe(false);
    const ninety = { ...newHand(6, 90, 0, 7, { pfSolve: true }), hero: "UTG" };
    expect(needOf(ninety, "quick")).toMatchObject({ kind: "you", pfRun: true });
    expect(needOf({ ...newHand(6, 100, 0, 7, { pfSolve: true }), hero: "UTG" }, "quick")).not.toHaveProperty("pfRun");
  });
  it("solves a tournament's spot no stored solve is of in this browser, played on its tree (W18)", () => {
    const icm = { model: "icm" as const, payouts: [50, 30, 20], stacks: { UTG: 12, BB: 30 } };
    const h = { ...newHand(6, 20, 0, 7, { pfSolve: true, ante: 0.1, tournament: icm }), hero: "UTG" };
    expect([h.pfSolve, h.pfOptions, pfRunsHere(h)]).toEqual([true, true, true]);
    expect(needOf(h, "quick")).toMatchObject({ kind: "you", pfRun: true });
    // (asked in prize equity at the table's own stacks, the opponents' moves from the solve once it's done)
    const st = pfState(h);
    expect(st).toMatchObject({ payouts: [50, 30, 20], study: true, preflop_solve: true, stacks: { UTG: 12, BB: 30 } });
    expect(st).not.toHaveProperty("pf_tree");
    expect(stateFor(h)).toMatchObject({ pf_play: true, payouts: [50, 30, 20] });
    // (chip EV at stacks the cash grid doesn't store: the tournament tree for chips, one prize, as the stored chip set)
    const chips = { ...newHand(6, 100, 0, 7, { pfSolve: true, tournament: { model: "chips", stacks: { UTG: 60 } } }), hero: "UTG" };
    expect([chips.pfOptions, pfRunsHere(chips)]).toEqual([true, true]);
    expect(pfState(chips)).toMatchObject({ payouts: [1], stacks: { UTG: 60 } });
    expect(stateFor(chips)).toMatchObject({ pf_play: true, payouts: [1] });
    // (chip EV at equal stacks the grid stores: the cash game's stored solve, as before)
    const grid = { ...newHand(6, 100, 0, 7, { pfSolve: true, tournament: { model: "chips", stacks: {} } }), hero: "UTG" };
    expect([grid.pfSolve, grid.pfOptions, pfRunsHere(grid)]).toEqual([true, undefined, false]);
    expect(pfState(grid)).not.toHaveProperty("payouts");
    // (played out, a hand after the first never starts one, whatever its stacks)
    expect(pfRunsHere({ ...grid, stacks: { UTG: 60 }, tournament: { ...grid.tournament!, played: 3 } })).toBe(false);
    // (unticked, nothing)
    expect(newHand(6, 20, 0, 7, { ante: 0.1, tournament: icm }).pfSolve).toBeUndefined();
  });
});

describe("what's asked", () => {
  it("asks your preflop of both, under a key that's neither's", () => {
    const h = first();
    const need = needOf(h, "quick");
    if (need.kind !== "you") throw new Error(need.kind);
    // (at 2 to 6 players, the stored game at the charts' raise sizes: engine/pf_solve.py chart_sized)
    expect(need.pf).toEqual({ ...stateFor(h), study: true, preflop_solve: true, ...(h.players >= 2 && h.players <= 6 ? { pf_tree: { sizing: "chart" } } : {}) });
    expect(need.pf).not.toHaveProperty("run");
    expect(need.key).toBe(pfKey("quick", stateFor(h)));
    expect(need.key).not.toBe(adviceKey("quick", stateFor(h)));
  });
  it("asks nothing more of a session without it, or from the flop on", () => {
    const off = { ...first() };
    delete off.pfSolve;
    expect(needOf(off, "quick")).not.toHaveProperty("pf");
    const later = dealNext({ ...first(), lines: { preflop: [...OPEN, { pos: "BTN", action: "call" }, { pos: "SB", action: "fold" }, { pos: "BB", action: "fold" }], flop: [], turn: [], river: [] } }, "flop");
    const need = needOf({ ...later, hero: "UTG" }, "quick");
    expect(need).not.toHaveProperty("pf");
  });
});

describe("a node the solve can answer", () => {
  const read = (h: PracticeHand, chart: AdvisorResponse, node: PfAsked) => {
    const r = pfRead(h, chart, node);
    if ("why" in r) throw new Error(r.why);
    return r;
  };

  it("gives your class's numbers on your options, in your order", () => {
    const { data } = read(btn(), CHART_OPENED, asked(NODES.opened));
    const cell = NODES.opened.grid!.cells.AKo!;
    expect(optionsOf(data).map((a) => a.action)).toEqual(["fold", "call", "raise"]);
    expect(optionsOf(data).map((a) => a.freq)).toEqual([cell.f[2], cell.f[1], cell.f[0]]);
    expect(optionsOf(data).map((a) => a.ev_bb)).toEqual([cell.ev![2], cell.ev![1], cell.ev![0]]);
    expect(optionsOf(data)[2]!.amount_bb).toBe(7.5);
  });
  it("is labelled the preflop solve, the model named, and marked approximate however done the solve is", () => {
    const { provenance } = read(btn(), CHART_OPENED, asked(NODES.opened));
    expect(provenance.source).toBe("preflop-solve");
    expect(provenance.approximate).toBe(true);
    expect(words(provenance)).toContain("Preflop solve (class-level model)");
    expect(words(provenance)).toContain(PF_MODEL);
    expect(words(provenance)).toMatch(/mbb\/hand from equilibrium/);
    expect(words(provenance)).toContain("precomputed");
  });
  it("grades every option by EV, whichever you pick, and the move is the chart's", () => {
    const h = btn();
    const on = gradedOn(h, { data: CHART_OPENED, provenance: CHART_P, pf: asked(NODES.opened) });
    for (const i of [0, 1, 2]) {
      const r = decide(h, on.data, i, on.provenance, undefined, on.pfWhy);
      if ("error" in r) throw new Error(r.error);
      expect(r.decision.grade!.byEv).toBe(true);
      expect(r.decision.provenance!.source).toBe("preflop-solve");
      expect(r.decision.pfWhy).toBeUndefined();
    }
    const raise = decide(h, on.data, 2, on.provenance);
    if ("error" in raise) throw new Error(raise.error);
    expect(raise.decision.move).toEqual({ pos: "BTN", action: "raise", to: 7.5 });
    expect(raise.decision.study).toContain("pf=solver");
  });
  it("prices the EV it says was lost", () => {
    const h = first();
    const on = gradedOn(h, { data: CHART_FIRST, provenance: CHART_P, pf: asked(NODES.first) });
    const r = decide(h, on.data, 0, on.provenance);
    if ("error" in r) throw new Error(r.error);
    const cell = NODES.first.grid!.cells["72o"]!;
    expect(r.decision.grade!.loss).toBeCloseTo(Math.max(...cell.ev!) - cell.ev![0]!, 6);
  });
  it("shows the solve's range after the decision, not the chart's under the solve's name", () => {
    const h = btn();
    const on = gradedOn(h, { data: CHART_OPENED, provenance: CHART_P, pf: asked(NODES.opened) });
    expect(rangeAt(h, on.data, on.provenance)!.grid).toBe(NODES.opened.grid);
  });
  it("gets to the worker and back as a preflop-solve answer on the real client", async () => {
    const sent: unknown[] = [];
    const transport = { kind: "worker", request: async (st: unknown) => (sent.push(st), NODES.opened), stopCost: () => "cheap", onStatus: () => () => {}, status: () => ({ phase: "ready", transport: "worker", crossOriginIsolated: false }), dispose: () => {} } as unknown as SolverTransport;
    const r = await new SolverClient(transport, "v").solve({ state: pfState(btn()), mode: "quick", untimed: true });
    expect(sent[0]).toMatchObject({ study: true, preflop_solve: true, speed: "fast" });
    expect(sent[0]).not.toHaveProperty("run");
    expect(r.provenance.source).toBe("preflop-solve");
    expect(pfRead(btn(), CHART_OPENED, r)).toHaveProperty("data");
  });
});

describe("a node it can't", () => {
  const with_ = (over: Partial<AdvisorResponse>): SolveResult => asked({ ...NODES.opened, ...over });
  const why = (h: PracticeHand, chart: AdvisorResponse, node: PfAsked | undefined) => {
    const r = pfRead(h, chart, node);
    if (!("why" in r)) throw new Error("it answered");
    return r.why;
  };

  it("leaves a blind's chart 3-bet to the chart: 10bb is no 12bb, whichever you pick", () => {
    const h = bb();
    const held: HeldAnswer = { data: CHART_BB, provenance: CHART_P, pf: asked(NODES.offSize) };
    const on = gradedOn(h, held);
    expect(on.pfWhy).toMatch(/raise 10bb, call, fold.*raise 12bb, call, fold/);
    for (const i of [0, 1, 2]) {
      const r = decide(h, on.data, i, on.provenance, undefined, on.pfWhy);
      if ("error" in r) throw new Error(r.error);
      expect(r.decision.grade!.byEv).toBe(false);
      expect(r.decision.provenance).toBe(CHART_P);
      expect(r.decision.pfWhy).toBe(on.pfWhy);
      expect(r.decision.study).not.toContain("pf=solver");
      expect(r.decision.mix.every((a) => a.ev === null)).toBe(true);
    }
  });
  it("won't take a line the engine played at another size", () => {
    const line: Move[] = [...OPEN, { pos: "BTN", action: "raise", to: 9 }];
    const h = spot("SB", ["Ah", "Kd"], line);
    expect(why(h, { ...CHART_OPENED, pot_bb: 13 }, asked(NODES.other))).toMatch(/left the solve's sizes.*played as the solve's size/);
  });
  it("catches an all-in the tree took for its raise, which comes with no note, by the chips", () => {
    expect(why(btn(), CHART_OPENED, with_({ pot_bb: 9 }))).toMatch(/The chips in aren't the solve's: the pot is 4bb here and 9bb/);
    expect(why(btn(), CHART_OPENED, with_({ to_call_bb: 5 }))).toMatch(/The chips in/);
  });
  it("won't grade by a line the solve rarely plays", () => {
    expect(why(btn(), CHART_OPENED, with_({ rough: true }))).toMatch(/rarely plays/);
  });
  it("has no EV for a class it has folded", () => {
    const cells = { ...NODES.opened.grid!.cells };
    delete cells.AKo;
    expect(why(btn(), CHART_OPENED, with_({ grid: { ...NODES.opened.grid!, cells } }))).toMatch(/has folded AKo/);
  });
  it("won't take options of another kind, one more or one less", () => {
    expect(why(btn(), { ...CHART_OPENED, actions: CHART_OPENED.actions!.slice(0, 2) }, asked(NODES.opened))).toMatch(/options aren't yours/);
    expect(why(btn(), { ...CHART_OPENED, actions: [...CHART_OPENED.actions!.slice(0, 2), { action: "all-in", freq: 0.3, amount_bb: 100 }] }, asked(NODES.opened))).toMatch(/options aren't yours/);
  });
  it("says so where the solve wasn't to be had, and starts nothing", () => {
    expect(why(btn(), CHART_OPENED, undefined)).toMatch(/wasn't asked/);
    expect(why(btn(), CHART_OPENED, { failed: "the worker died" })).toMatch(/couldn't be read: the worker died/);
    // (a Python error says its own message, not the traceback or the line that raised it)
    const py = `Traceback (most recent call last):\n  File "pf_study.py", line 247, in unpack\n    raise ValueError("the stored preflop solve isn't this tree's")\nValueError: the stored preflop solve isn't this tree's`;
    expect(why(btn(), CHART_OPENED, { failed: py })).toBe("The preflop solve couldn't be read: the stored preflop solve isn't this tree's.");
    expect(plainReason(`raise ValueError("x") ValueError: the stored preflop solve isn't this tree's`)).toBe("the stored preflop solve isn't this tree's");
    expect(why(btn(), CHART_OPENED, asked(NODES.unsolved))).toMatch(/no decision here/);
    expect(why(btn(), CHART_OPENED, asked({ error: "UTG can't fold here" }))).toMatch(/tree doesn't hold this line: UTG can't fold here/);
    expect(why(btn(), CHART_OPENED, with_({ actor: "CO" }))).toMatch(/another seat/);
  });
  it("takes a finished solve of the game, stored or run in this browser, and nothing short of one", () => {
    const st = NODES.opened.pf_solve as object;
    // (a solve run in this browser and kept, finished: its numbers are the game's as a stored one's are)
    const kept = with_({ pf_solve: { ...st, stored: false, cached: true } });
    const read = pfRead(btn(), CHART_OPENED, kept);
    expect(read).toHaveProperty("data");
    expect(why(btn(), CHART_OPENED, with_({ pf_solve: { ...st, done: false } }))).toMatch(/wasn't the stored/);
    expect(why(btn(), CHART_OPENED, with_({ pf_solve: { ...st, stored: false, done: false } }))).toMatch(/hasn't finished/);
    // (a tournament's too, since W18: one solved in this browser in prize equity grades once it's finished)
    expect(pfRead(btn(), CHART_OPENED, { ...kept, provenance: { ...kept.provenance, tournament: "prize-equity solve (ICM)" } })).toHaveProperty("data");
  });
  it("is the chart's answer as ever without the option, and from the flop on", () => {
    const h = { ...btn() };
    delete h.pfSolve;
    const held: HeldAnswer = { data: CHART_OPENED, provenance: CHART_P };
    expect(gradedOn(h, held)).toBe(held);
  });
});

describe("a hand the solve's range never brings here", () => {
  // the BTN with AKo over an open, at a node whose range has folded AKo (cut from the stored node's cells), and the
  // worker's EVs of that class at the node (engine/offrange.py: its counterfactual values, the solve's best response after)
  const cut = (off?: object): AdvisorResponse => {
    const cells = { ...NODES.opened.grid!.cells };
    delete cells.AKo;
    return { ...NODES.opened, grid: { ...NODES.opened.grid!, cells }, ...(off ? { off_range: off } : {}) };
  };
  const OFF = { cls: "AKo", f: [0, 1, 0], ev: [2.9, 3.2, 0], w: 0, trained: true }; // (in the node's order: raise, call, fold)

  it("grades it by the class's own EVs, labelled off the solve's path", () => {
    const h = btn();
    const r = pfRead(h, CHART_OPENED, asked(cut(OFF)));
    if (!("data" in r)) throw new Error(r.why);
    expect(r.provenance.source).toBe("preflop-solve");
    expect(r.provenance.approximateLabel).toBe(`${PF_MODEL}; ${PF_OFF_PATH}`);
    expect(words(r.provenance)).toContain(PF_OFF_PATH);
    const on = gradedOn(h, { data: CHART_OPENED, provenance: CHART_P, pf: asked(cut(OFF)) });
    const fold = decide(h, on.data, on.data.actions!.findIndex((a) => a.action === "fold"), on.provenance, undefined, on.pfWhy);
    if ("error" in fold) throw new Error(fold.error);
    expect(fold.decision.grade!.byEv).toBe(true);
    expect(fold.decision.grade!.loss).toBeCloseTo(3.2, 6);
    expect(fold.decision.pfWhy).toBeUndefined();
  });
  it("leaves it to the chart, saying why, where the worker has no EVs for it or they don't fit the node", () => {
    const why = (node: AdvisorResponse) => {
      const r = pfRead(btn(), CHART_OPENED, asked(node));
      if (!("why" in r)) throw new Error("it answered");
      return r.why;
    };
    expect(why(cut())).toBe("The solve has folded AKo from this seat by here, so it holds no EV for it.");
    expect(why(cut({ cls: "AKo", none: "a seat still in is never brought here" }))).toBe("The solve has folded AKo from this seat by here, and its EVs for it here can't be read: a seat still in is never brought here.");
    expect(why(cut({ ...OFF, cls: "AQo" }))).toMatch(/so it holds no EV for it/);
    expect(why(cut({ ...OFF, ev: [0, 1] }))).toMatch(/so it holds no EV for it/);
    expect(why(cut({ ...OFF, ev: [0, null, 1] }))).toMatch(/so it holds no EV for it/);
  });
});

describe("a move the solve never makes", () => {
  // Real answers of the stored grid (scripts/pf/untrained_nodes.py: engine.pf_solve.answer, the worker's entry) and the
  // charts' answers at the same spots (Advisor.advise).
  type Spot = { state: { stack: number; hero: string; hole: string; preflop: Move[] }; solve: AdvisorResponse; chart: AdvisorResponse };
  const U = untrained as unknown as Record<"hj40" | "co100" | "utg40" | "rare60" | "sb3", Spot>;
  const hand = (s: Spot, opts = {}): PracticeHand => {
    let h: PracticeHand = { ...newHand(6, s.state.stack, 0, 7, { pfSolve: true, ...opts }), hero: s.state.hero };
    h = { ...h, hands: { ...h.hands, [s.state.hero]: [s.state.hole.slice(0, 2), s.state.hole.slice(2)] } };
    for (const m of s.state.preflop) h = withVillain(h, m);
    return h;
  };
  const held = (s: Spot): HeldAnswer => ({ data: s.chart, provenance: CHART_P, pf: asked(s.solve) });
  const choose = (h: PracticeHand, s: Spot, action: string) => {
    const on = gradedOn(h, held(s));
    const i = optionsOf(on.data).findIndex((a) => a.action === action);
    const r = decide(h, on.data, i, on.provenance, undefined, on.pfWhy);
    if ("error" in r) throw new Error(r.error);
    return { on, d: r.decision };
  };

  it("finds the moves whose EV is of folding to whatever comes next, and only those", () => {
    // the HJ over a 40bb UTG open: the solve never 3-bets, and prices AA's 3-bet as losing the 7.5bb, as 72o's
    const hj = U.hj40.solve;
    const cells = hj.grid!.cells;
    expect(hj.actions!.find((a) => a.action === "raise")!.freq).toBe(0);
    expect([cells.AA!.ev![0], cells["72o"]!.ev![0]]).toEqual([-7.491, -7.5]);
    expect(untrainedMoves(hj)).toEqual([{ action: "raise", amount_bb: 7.5, ev: -7.491, top: "AA" }]);
    // 6-max 100bb, the CO over an open and a 3-bet: it never cold 4-bets (AA's call +23.0, its 4-bet to 20 -20)
    expect(untrainedMoves(U.co100.solve)).toEqual([{ action: "raise", amount_bb: 20, ev: -20, top: "AA" }]);
    // a move a few hands make is learned: at 60bb the BTN calls a 4-bet all-in with 0.48% of its range, AA's call +58.7bb
    const rare = U.rare60.solve.actions!.find((a) => a.action === "call")!;
    expect(rare.freq).toBeLessThan(UNTRAINED_SHARE);
    expect(U.rare60.solve.grid!.cells.AA!.ev![0]).toBeGreaterThan(-UNTRAINED_LOSS);
    expect(untrainedMoves(U.rare60.solve)).toEqual([]);
    expect(untrainedMoves(U.utg40.solve)).toEqual([]);
    for (const n of Object.values(NODES)) expect(untrainedMoves(n)).toEqual([]);
  });
  it("finds a limp the solve never makes that has aces winning nothing, and leaves a rare move that pays them", () => {
    // a stored final table folded to a 4bb small blind: it jams 76% and never limps, and has AA's limp at -0.005bb of prize
    // equity against folding, its jam at 1.23
    const sb = U.sb3.solve;
    expect(untrainedMoves(sb)).toEqual([{ action: "call", ev: -0.005, top: "AA" }]);
    expect(pfNodeRead(asked(sb), "SB", "AhAd")).toEqual({ why: "The solve never plays call here, so its EV for it is untrained: it has even AA winning nothing by it." });
    const limp = (ev: number): AdvisorResponse => {
      const cells = { ...sb.grid!.cells, AA: { ...sb.grid!.cells.AA!, ev: [1.23, ev, 0] } };
      return { ...sb, grid: { ...sb.grid!, cells } };
    };
    expect(sb.pot_bb! * UNTRAINED_POT).toBeCloseTo(0.249, 6);
    expect(pfNodeRead(asked(limp(0.2)), "SB", "AhAd")).toHaveProperty("why", expect.stringContaining("it has even AA winning only 0.2bb by it."));
    expect(pfNodeRead(asked(limp(-0.2)), "SB", "AhAd")).toHaveProperty("why", expect.stringContaining("it has even AA losing 0.2bb by it."));
    expect(untrainedMoves(limp(0.25))).toEqual([]);
    // (nor where it's aces' best or near it: by a satellite's bubble little can be won)
    const little = (jam: number): AdvisorResponse => ({ ...sb, grid: { ...sb.grid!, cells: { AA: { ...sb.grid!.cells.AA!, ev: [jam, 0.1, 0] } } } });
    expect([untrainedMoves(little(0.1)), untrainedMoves(little(0.34)), untrainedMoves(little(0.36))]).toEqual([[], [], [{ action: "call", ev: 0.1, top: "AA" }]]);
    // (an all-in is caught by what it loses alone: it leaves the others nothing but to call or fold)
    const jam = { ...limp(1.5), actions: sb.actions!.map((a) => ({ ...a, freq: a.action === "all-in" ? 0 : 0.5 })) };
    jam.grid = { ...jam.grid!, cells: { ...jam.grid!.cells, AA: { ...jam.grid!.cells.AA!, ev: [0.1, 1.5, 0] } } };
    expect(untrainedMoves(jam)).toEqual([]);
  });
  it("grades a chart 3-bet with AA by the chart, not as a 14bb Blunder, and says why", () => {
    // (by the solve's numbers it was: -7.491 against the call's +6.765 in a 4bb pot)
    const aa = U.hj40.solve.grid!.cells.AA!;
    const bySolve = gradeMix(aa.ev!.map((ev, i) => ({ action: U.hj40.solve.grid!.actions[i]!, freq: aa.f[i]!, ev })), 4, 0, "preflop-solve");
    expect([bySolve.verdict, bySolve.loss]).toEqual(["Blunder", expect.closeTo(14.256, 3)]);
    const h = hand(U.hj40);
    const { on, d } = choose(h, U.hj40, "raise");
    expect(on.pfWhy).toBe("The solve never plays raise 7.5bb here, so its EV for it is untrained: it has even AA losing 7.5bb by it.");
    expect(on.provenance).toBe(CHART_P);
    expect(d.grade!.byEv).toBe(false);
    expect(d.grade!.verdict).toBe("Best");
    expect(d.pfWhy).toBe(on.pfWhy);
    expect(d.mix.every((a) => a.ev === null)).toBe(true);
    // the same for every option at the spot: it's settled before you choose
    expect(choose(h, U.hj40, "call").d.grade!.byEv).toBe(false);
    expect(choose(h, U.hj40, "fold").d.grade!.byEv).toBe(false);
  });
  it("still grades a real blunder by the solve: folding AA first in", () => {
    const h = hand(U.utg40);
    const { on, d } = choose(h, U.utg40, "fold");
    expect(on.pfWhy).toBeUndefined();
    expect(on.provenance.source).toBe("preflop-solve");
    expect(d.grade!.byEv).toBe(true);
    expect(d.grade!.verdict).toBe("Blunder");
    expect(d.grade!.loss).toBeCloseTo(6.394, 6);
  });
  it("still grades a spot whose rare move is a learned one by the solve", () => {
    const h = hand(U.rare60);
    const { on, d } = choose(h, U.rare60, "call");
    expect(on.pfWhy).toBeUndefined();
    expect(d.grade!.byEv).toBe(true);
    expect(d.grade!.verdict).toBe("Best");
  });
  it("won't offer the solve's size for a move it never makes either (the session's own sizes)", () => {
    // (the game at the charts' raise rule 4-bets to the chart's 20bb: the size lines up, its EV is untrained all the same)
    const h = hand(U.co100, { pfSizes: true });
    expect(gradedOn(h, held(U.co100)).pfWhy).toMatch(/^The solve never plays raise 20bb here, so its EV for it is untrained: it has even AA losing 20\.0bb by it\.$/);
    expect(optionsAt(h, held(U.co100)).find((a) => a.action === "raise")!.amount_bb).toBe(20);
  });
  it("is read the same in Analyze, in a drill and on a retry", () => {
    const h = hand(U.hj40);
    const spotOf = { hero: h.hero, hole: U.hj40.state.hole, sim: simOf(h), table: setupOf(h) };
    const played = pfPlayed(spotOf, { pos: "HJ", action: "raise", to: 7.5 }, asked(U.hj40.solve));
    expect(played).toHaveProperty("why");
    expect(pfNodeRead(asked(U.hj40.solve), "HJ", "AhAd")).toHaveProperty("why");
    expect(pfAgain(asked(U.hj40.solve), { hero: "HJ", hole: "AhAd" }, undefined, 4)).toHaveProperty("why");
    expect(pfNodeRead(asked(U.utg40.solve), "UTG", "AhAd")).toHaveProperty("data");
  });
});

describe("at the solve's raise sizes", () => {
  const sized = (hero: string, hole: [string, string], line: Move[]) => spot(hero, hole, line, { pfSizes: true });
  const CHART_SB: AdvisorResponse = { street: "preflop", pot_bb: 11.5, actions: [{ action: "fold", freq: 0.9 }, { action: "call", freq: 0.05 }, { action: "raise", freq: 0.05, amount_bb: 17 }] };
  const threeBet: Move[] = [...OPEN, { pos: "BTN", action: "raise", to: 7.5 }];

  it("comes with the option and only with it, and goes on from hand to hand", () => {
    expect(newHand(6, 100, 0, 7, { pfSizes: true }).pfSizes).toBeUndefined();
    expect(newHand(6, 100, 0, 7, { pfSolve: true }).pfSizes).toBeUndefined();
    expect(sized("BB", ["Ah", "Kd"], toBb).pfSizes).toBe(true);
    expect(following(sized("BB", ["Ah", "Kd"], toBb), 3, { pfSolve: true, pfSizes: true }).pfSizes).toBe(true);
    expect(following(sized("BB", ["Ah", "Kd"], toBb), 3, { pfSolve: true, pfSizes: true, pot: "lib" }).pfSizes).toBeUndefined();
  });
  it("puts the solve's 12bb on a blind's button, and grades the three moves by EV", () => {
    const h = sized("BB", ["Ah", "Kd"], toBb);
    const held: HeldAnswer = { data: CHART_BB, provenance: CHART_P, pf: asked(NODES.offSize) };
    expect(optionsAt(h, held).map((a) => [a.action, a.amount_bb])).toEqual([["raise", 12], ["call", undefined], ["fold", undefined]]);
    const on = gradedOn(h, held);
    expect(on.pfWhy).toBeUndefined();
    expect(on.provenance.source).toBe("preflop-solve");
    for (const i of [0, 1, 2]) {
      const r = decide(h, on.data, i, on.provenance);
      if ("error" in r) throw new Error(r.error);
      expect(r.decision.grade!.byEv).toBe(true);
    }
    const raise = decide(h, on.data, 0, on.provenance);
    if ("error" in raise) throw new Error(raise.error);
    expect(raise.decision.move).toEqual({ pos: "BB", action: "raise", to: 12 });
  });
  it("leaves the chart's 10bb on the button without the second box, as ever", () => {
    const h = bb();
    const held: HeldAnswer = { data: CHART_BB, provenance: CHART_P, pf: asked(NODES.offSize) };
    expect(optionsAt(h, held)[0]!.amount_bb).toBe(10);
    expect(gradedOn(h, held).pfWhy).toMatch(/raise 10bb/);
  });
  it("plays a raise the table's half big blind wouldn't reach at its own size, or it would leave the solve's tree", () => {
    const h = sized("SB", newHand(6, 100, 0, 7).hands.SB!, threeBet);
    const on = gradedOn(h, { data: CHART_SB, provenance: CHART_P, pf: asked({ ...NODES.other, notes: [] }) });
    expect(on.pfWhy).toBeUndefined();
    const r = decide(h, on.data, 2, on.provenance);
    if ("error" in r) throw new Error(r.error);
    expect(r.decision.move).toEqual({ pos: "SB", action: "raise", to: 17.25 });
    expect(r.decision.mix[2]!.amount).toBe(17.25);
    // the table carries on from it, and it's kept to the quarter
    const kept = keptHand(JSON.parse(JSON.stringify(r.hand)));
    expect(kept!.pfSizes).toBe(true);
    expect(kept!.decisions[0]!.move).toEqual({ pos: "SB", action: "raise", to: 17.25 });
    expect(simOf(r.hand).current).toBe("preflop");
  });
  it("rounds nothing it didn't size: a chart's answer at the same table still goes to the half big blind", () => {
    const h = sized("SB", ["Ah", "Kd"], threeBet);
    const r = decide(h, { ...CHART_SB, actions: [{ action: "raise", freq: 1, amount_bb: 17.25 }] }, 0, CHART_P);
    if ("error" in r) throw new Error(r.error);
    expect(r.decision.move.to).not.toBe(17.25);
  });
  it("offers the chart's size, and says why, wherever the solve doesn't grade the spot", () => {
    const h = sized("BB", ["Ah", "Kd"], toBb);
    const cells = Object.fromEntries(Object.entries(NODES.offSize.grid!.cells).filter(([k]) => k !== "AKo"));
    const gone: HeldAnswer = { data: CHART_BB, provenance: CHART_P, pf: asked({ ...NODES.offSize, grid: { ...NODES.offSize.grid!, cells } }) };
    expect(optionsAt(h, gone)[0]!.amount_bb).toBe(10);
    expect(gradedOn(h, gone).pfWhy).toMatch(/\w+ \w+/);
    const none: HeldAnswer = { data: CHART_BB, provenance: CHART_P };
    expect(optionsAt(h, none)[0]!.amount_bb).toBe(10);
    expect(gradedOn(h, none).provenance.source).toBe("charts");
  });
  it("won't line up a different set of moves whatever the sizes", () => {
    const h = sized("BB", ["Ah", "Kd"], toBb);
    const twoRaises: AdvisorResponse = { ...CHART_BB, actions: [...CHART_BB.actions!, { action: "raise", freq: 0, amount_bb: 20 }] };
    expect(gradedOn(h, { data: twoRaises, provenance: CHART_P, pf: asked(NODES.offSize) }).pfWhy).toMatch(/\w+ \w+/);
  });
  it("reads the same on a retry, at the size you had", () => {
    const h = sized("BB", ["Ah", "Kd"], toBb);
    const on = gradedOn(h, { data: CHART_BB, provenance: CHART_P, pf: asked(NODES.offSize) });
    const r = decide(h, on.data, 0, on.provenance);
    if ("error" in r) throw new Error(r.error);
    const again = pfAgain(asked(NODES.offSize), { hero: "BB", hole: "AhKd" }, r.decision.mix, r.decision.pot);
    if ("why" in again) throw new Error(again.why);
    expect(again.provenance.source).toBe("preflop-solve");
    expect(optionsOf(again.data)[0]!.amount_bb).toBe(12);
  });
  it("is kept on a hand and in a session's options, and reads no junk", () => {
    const kept = JSON.parse(JSON.stringify(sized("BB", ["Ah", "Kd"], toBb)));
    expect(keptHand(kept)?.pfSizes).toBe(true);
    expect(keptHand({ ...kept, pfSizes: "yes" })).toBeNull();
  });
});

describe("beside the charts", () => {
  // BTN facing a UTG open to 2.5 with AJo: the stored solve calls (raise to 7.5 -0.162bb, call 0.407, fold 0), and the
  // charts here fold 10%, call 60% and 3-bet 30%. Pot 4bb, the solve's noise 0.31bb.
  const ajo = (opts = {}) => spot("BTN", ["Ah", "Jd"], OPEN, opts);
  const at = (h: PracticeHand) => ({ hero: h.hero, hole: h.hands[h.hero]!.join(""), sim: simOf(h), table: setupOf(h) });
  const read = (r: ReturnType<typeof pfRead>) => {
    if ("why" in r) throw new Error(r.why);
    return r;
  };
  const graded = (h: PracticeHand, held: HeldAnswer, i: number) => {
    const on = gradedOn(h, held);
    const r = decide(h, on.data, i, on.provenance, undefined, on.pfWhy);
    if ("error" in r) throw new Error(r.error);
    return r.decision;
  };

  it("puts the charts' frequency of each of your options beside the solve's, and the grade reads it", () => {
    const h = ajo();
    const on = gradedOn(h, { data: CHART_OPENED, provenance: CHART_P, pf: asked(NODES.opened) });
    expect(optionsOf(on.data).map((a) => [a.action, a.freq, a.chart_freq])).toEqual([["fold", 0, 0.1], ["call", 1, 0.6], ["raise", 0, 0.3]]);
    expect(on.data.chart_source).toBe("charts");
    const b = basisOf(on.provenance, { res: on.data });
    expect(b).toMatchObject({ source: "preflop-solve", players: 6, chart: [0.1, 0.6, 0.3], chartSource: "charts" });
    // (kept with a mistake, the record's shape takes it, and refuses a chart that can't be one)
    expect(isBasis(b)).toBe(true);
    expect(isBasis({ ...b, chart: [0.1, null, 0.3] })).toBe(true);
    for (const chart of [[0.1, 1.2, 0.3], [0.1, -0.1], ["0.1"], [Number.NaN], 0.3]) expect(isBasis({ ...b, chart })).toBe(false);
    expect(isBasis({ ...b, chartSource: 3 })).toBe(false);
  });
  it("can't have the solve condemn the charts' 3-bet or their 10% fold: Inaccuracy, capped, with the loss as measured", () => {
    const h = ajo();
    const on = gradedOn(h, { data: CHART_OPENED, provenance: CHART_P, pf: asked(NODES.opened) });
    const pick = (i: number) => {
      const r = decide(h, on.data, i, on.provenance);
      if ("error" in r) throw new Error(r.error);
      return r.decision;
    };
    const raise = pick(2);
    expect(raise.grade).toMatchObject({ verdict: "Inaccuracy", capped: true });
    expect(raise.grade!.loss).toBeCloseTo(0.569, 6);
    expect(raise.grade!.capWhy).toContain(CHART_PARTS);
    expect(raise.grade!.capWhy).toContain("plays this 30.0% of the time here and the preflop solve 0.0%");
    expect(raise.basis!.chart).toEqual([0.1, 0.6, 0.3]);
    expect(pick(0).grade).toMatchObject({ verdict: "Inaccuracy", capped: true });
    expect(pick(1).grade!.verdict).toBe("Best");
    // where the charts play the 3-bet under 10% the solve grades it as ever
    const rare: AdvisorResponse = { ...CHART_OPENED, actions: [{ action: "fold", freq: 0.05 }, { action: "call", freq: 0.9 }, { action: "raise", freq: 0.05, amount_bb: 7.5 }] };
    const off = gradedOn(h, { data: rare, provenance: CHART_P, pf: asked(NODES.opened) });
    const r = decide(h, off.data, 2, off.provenance);
    if ("error" in r) throw new Error(r.error);
    expect([r.decision.grade!.verdict, r.decision.grade!.capped]).toEqual(["Mistake", undefined]);
  });
  it("does it at the solve's raise sizes too, the charts' raise to 10bb beside the solve's to 12bb", () => {
    const h = spot("BB", ["Ah", "5d"], toBb, { pfSizes: true });
    const on = gradedOn(h, { data: CHART_BB, provenance: CHART_P, pf: asked(NODES.offSize) });
    expect(optionsOf(on.data).map((a) => [a.action, a.amount_bb, a.chart_freq])).toEqual([["raise", 12, 0.2], ["call", undefined, 0.7], ["fold", undefined, 0.1]]);
    const r = decide(h, on.data, 0, on.provenance);
    if ("error" in r) throw new Error(r.error);
    // (A5o's raise to 12 gives up 1.00bb, 17.1% of the pot past the noise: a Blunder, short of a clear one)
    expect(r.decision.grade).toMatchObject({ verdict: "Inaccuracy", capped: true });
  });
  it("sets nothing beside a tournament preset's own options, nor beside prize equity", () => {
    const own = read(pfRead({ ...ajo(), pfOptions: true }, CHART_OPENED, asked(NODES.opened)));
    expect(optionsOf(own.data).some((a) => "chart_freq" in a)).toBe(false);
    expect(basisOf(own.provenance, { res: own.data }).chart).toBeUndefined();
    const solved = asked(NODES.opened);
    const prize = read(pfRead(ajo(), CHART_OPENED, { ...solved, provenance: { ...solved.provenance, evIn: "prize" } }));
    expect(optionsOf(prize.data).some((a) => "chart_freq" in a)).toBe(false);
  });
  it("reads a site's hand and a drill's node against the charts' answer there, by the move's kind and size", () => {
    const h = ajo();
    const played = read(pfPlayed(at(h), { pos: "BTN", action: "raise", to: 7.5 }, asked(NODES.opened), CHART_OPENED));
    expect(optionsOf(played.data).map((a) => [a.action, a.chart_freq])).toEqual([["raise", 0.3], ["call", 0.6], ["fold", 0.1]]);
    expect(optionsOf(read(pfPlayed(at(h), { pos: "BTN", action: "raise", to: 7.5 }, asked(NODES.opened))).data).some((a) => "chart_freq" in a)).toBe(false);
    const node = read(pfNodeRead(asked(NODES.opened), "BTN", "AhJd", CHART_OPENED));
    expect(optionsOf(node.data).map((a) => a.chart_freq)).toEqual([0.3, 0.6, 0.1]);
    expect(optionsOf(read(pfNodeRead(asked(NODES.opened), "BTN", "AhJd")).data).some((a) => "chart_freq" in a)).toBe(false);
  });
  it("matches a raise by size, one raise to one raise, and leaves an unmatched one unknown", () => {
    const moves = [{ action: "fold" }, { action: "call" }, { action: "raise", amount_bb: 12 }];
    expect(chartFreqs(CHART_BB, moves)).toEqual({ freqs: [0.1, 0.7, 0.2], source: "charts" });
    // two raises of the solve's against the charts' one: by size, the other unknown
    const two = [{ action: "fold" }, { action: "raise", amount_bb: 2.5 }, { action: "all-in", amount_bb: 20 }];
    const jam: AdvisorResponse = { street: "preflop", pot_bb: 1.5, actions: [{ action: "fold", freq: 0.4 }, { action: "all-in", freq: 0.6, amount_bb: 20 }] };
    expect(chartFreqs(jam, two)!.freqs).toEqual([0.4, null, 0.6]);
    // a move the charts don't have they play 0%; an answer with no frequencies gives nothing
    expect(chartFreqs({ street: "preflop", actions: [{ action: "fold", freq: 1 }] }, moves)!.freqs).toEqual([1, 0, 0]);
    expect(chartFreqs({ street: "preflop", error: "x", actions: [] }, moves)).toBeNull();
    expect(chartFreqs(undefined, moves)).toBeNull();
    // the charts' jam (where their 3-bet would commit the stack) is no frequency of the solve's sized 3-bet
    const jam40: AdvisorResponse = { street: "preflop", pot_bb: 4, actions: [{ action: "fold", freq: 0.5 }, { action: "call", freq: 0.2, amount_bb: 1.5 }, { action: "all-in", freq: 0.3, amount_bb: 40 }] };
    expect(chartFreqs(jam40, [{ action: "raise", amount_bb: 10 }, { action: "call" }, { action: "fold" }])!.freqs).toEqual([null, 0.2, 0.5]);
    expect(chartFreqs(jam40, [{ action: "all-in", amount_bb: 40 }, { action: "fold" }])!.freqs).toEqual([0.3, 0.5]);
    // a rules or equity fallback's frequencies are no chart's
    expect(chartFreqs({ ...CHART_BB, fallback: "rules" }, moves)).toBeNull();
    expect(chartFreqs({ ...CHART_BB, fallback: "equity" }, moves)).toBeNull();
  });
  it("puts no chart frequencies beside the solve where the table's answer is a fallback's", () => {
    const h = ajo();
    const on = gradedOn(h, { data: { ...CHART_OPENED, fallback: "rules" }, provenance: { ...CHART_P, source: "rules" }, pf: asked(NODES.opened) });
    expect(on.provenance.source).toBe("preflop-solve");
    expect(optionsOf(on.data).some((a) => "chart_freq" in a)).toBe(false);
    expect(basisOf(on.provenance, { res: on.data }).chart).toBeUndefined();
    // (and a basis that says its frequencies are a fallback's doesn't take them)
    expect(basisOf(on.provenance, { res: { ...NODES.opened, actions: NODES.opened.actions!.map((a) => ({ ...a, chart_freq: 0.5 })), chart_source: "rules" } }).chart).toBeUndefined();
  });
  it("keeps the charts' play with the decision, and a retry grades beside it again, as Practice did", async () => {
    const h = ajo();
    const d = graded(h, { data: CHART_OPENED, provenance: CHART_P, pf: asked(NODES.opened) }, 2);
    expect(d.grade).toMatchObject({ verdict: "Inaccuracy", capped: true });
    const m = handMistake("s", h, { ...d, grade: { ...d.grade!, ok: false } }, 1)!;
    if (m.ask.via !== "solver") throw new Error(m.ask.via);
    expect(m.basis?.chart).toEqual([0.1, 0.6, 0.3]);
    const answer = await askAgain(m, async () => ({ solve: async () => asked(NODES.opened) }));
    expect(answer.basis?.chart).toEqual([0.1, 0.6, 0.3]);
    expect(retried(m, answer, 2, 5).grade).toEqual(d.grade);
    // an answer that comes back without it keeps the play kept with the decision
    expect(retried(m, { ...answer, basis: undefined }, 2, 5).grade).toEqual(d.grade);
    // (by each move's name, so options that come back in another order keep their own frequencies)
    const turned = { ...answer, basis: undefined, mix: [...answer.mix].reverse() };
    expect(retried(m, turned, 0, 5).grade).toMatchObject({ verdict: d.grade!.verdict, capped: true, loss: d.grade!.loss });
    expect(retried(m, turned, 0, 5).grade.capWhy).toMatch(/plays this 30\.0% of the time/);
    // a decision kept before the charts' play was is graded again as it was
    const old = { ...m, basis: { source: "preflop-solve", players: 6 } };
    const again = await askAgain(old, async () => ({ solve: async () => asked(NODES.opened) }));
    expect(again.basis?.chart).toBeUndefined();
    expect(retried(old, again, 2, 5).grade.verdict).toBe("Mistake");
  });
});

describe("a site's raise near the solve's size", () => {
  // SB with AKo facing UTG's 2.5bb open and BTN's 3bet to 8bb, where the solve's 3bet is 7.5bb (6.7% off); and BTN's own
  // raises over the open, to 8bb (6.7% off the solve's 7.5bb) and to 9bb (20% off)
  const at = (h: PracticeHand) => ({ hero: h.hero, hole: h.hands[h.hero]!.join(""), sim: simOf(h), table: setupOf(h) });
  const moved = (want: number, over: Partial<AdvisorResponse> = {}): SolveResult =>
    asked({ ...NODES.other, notes: [`BTN's raise to ${want}bb is played as the solve's size, 7.5bb`], ...over });
  const sb = (to: number) => spot("SB", ["Ah", "Kd"], [...OPEN, { pos: "BTN", action: "raise", to }]);
  const CALL: Move = { pos: "SB", action: "call" };

  it("is measured, a tenth of the solve's size or so", () => {
    expect(PF_SIZE_TOL).toBeGreaterThan(0);
    expect(PF_SIZE_TOL).toBeLessThanOrEqual(0.2);
  });
  it("reads a line raised near the solve's size at it, and the label says which raise and how far", () => {
    const r = pfPlayed(at(sb(8)), CALL, moved(8));
    if ("why" in r) throw new Error(r.why);
    expect(r.provenance.source).toBe("preflop-solve");
    expect(r.provenance.approximateLabel).toContain(PF_MODEL);
    expect(r.provenance.approximateLabel).toContain(`${PF_SIZES_READ}: BTN's raise to 8bb as 7.5bb`);
    expect(words(r.provenance)).toContain("docs/ACCURACY.md section 41.5");
    const cell = NODES.other.grid!.cells.AKo!;
    expect(optionsOf(r.data).map((a) => a.ev_bb)).toEqual(cell.ev);
  });
  it("leaves a line raised farther off to the chart, and says how far is read", () => {
    const r = pfPlayed(at(sb(9)), CALL, moved(9));
    expect(r).toHaveProperty("why");
    expect((r as { why: string }).why).toMatch(/left the solve's sizes: BTN's raise to 9bb is played as the solve's size, 7.5bb, past the \d+% a raise is read within/);
  });
  it("never reads one at the table: Practice plays the solve's own sizes", () => {
    expect(pfRead(sb(8), { ...CHART_OPENED, pot_bb: 12 }, moved(8))).toHaveProperty("why");
  });
  it("still checks the chips, as far off as the sizes are", () => {
    // (the pot 12bb here and 11.5bb on the tree: within 6.7% of it; 15bb on the tree isn't)
    expect(pfPlayed(at(sb(8)), CALL, moved(8, { pot_bb: 15 }))).toMatchObject({ why: expect.stringMatching(/The chips in aren't the solve's/) });
    expect(pfPlayed(at(sb(8)), CALL, moved(8, { to_call_bb: 9 }))).toMatchObject({ why: expect.stringMatching(/The chips in/) });
    // and with no size moved, to the chip
    expect(pfPlayed(at(btn()), { pos: "BTN", action: "call" }, asked({ ...NODES.opened, pot_bb: 4.2 }))).toMatchObject({ why: expect.stringMatching(/The chips in/) });
  });
  it("reads your own raise near the solve's at its size, and one farther off by the chart", () => {
    const r = pfPlayed(at(btn()), { pos: "BTN", action: "raise", to: 8 }, asked(NODES.opened));
    if ("why" in r) throw new Error(r.why);
    expect(r.provenance.approximateLabel).toContain(`${PF_SIZES_READ}: your raise to 8bb as 7.5bb`);
    expect(optionsOf(r.data).map((a) => [a.action, a.amount_bb])).toEqual([["raise", 7.5], ["call", undefined], ["fold", undefined]]);
    expect(pfPlayed(at(btn()), { pos: "BTN", action: "raise", to: 9 }, asked(NODES.opened))).toMatchObject({ why: expect.stringMatching(/no such move here: you played raise 9bb.*past the \d+%/) });
    // (at the solve's size it says nothing of sizes)
    const same = pfPlayed(at(btn()), { pos: "BTN", action: "raise", to: 7.5 }, asked(NODES.opened));
    if ("why" in same) throw new Error(same.why);
    expect(same.provenance.approximateLabel).toBe(PF_MODEL);
  });
  it("reads the line's all-in at a stack near the game's as a raise near its size, and its chips as far off", () => {
    // BTN is all-in, for 4bb less than the solve's game has it: the walk says nothing of it, the page does
    // (grading/pfLineSizes.ts)
    const h = spot("SB", ["Ah", "Kd"], [...OPEN, { pos: "BTN", action: "all-in" }]);
    const here = at(h);
    const node = { ...NODES.other, notes: [], pot_bb: here.sim.pot + 4, to_call_bb: (here.sim.cur?.curBet ?? 0) - 0.5 + 4, actions: NODES.other.actions!.filter((a) => a.action !== "raise") } as AdvisorResponse;
    const off = { who: "BTN", want: here.sim.cur!.curBet, to: here.sim.cur!.curBet + 4 };
    expect(pfPlayed(here, CALL, asked(node))).toMatchObject({ why: expect.stringMatching(/The chips in/) });
    const r = pfPlayed(here, CALL, asked(node), undefined, { allins: [off] });
    if ("why" in r) throw new Error(r.why);
    expect(r.provenance.approximateLabel).toContain(`${PF_SIZES_READ}: BTN's raise to ${off.want}bb as ${off.to}bb`);
    // (your own all-in is your move, not the line's; one past the tolerance isn't read)
    expect(pfPlayed(here, CALL, asked(node), undefined, { allins: [{ ...off, who: "you" }] })).toHaveProperty("why");
    expect(pfPlayed(here, CALL, asked(node), undefined, { allins: [{ ...off, want: off.to * 0.85 }] })).toHaveProperty("why");
  });
  it("checks the chips as far off as the line's raises that the walk calls the same size", () => {
    // BTN's 3bet to 7.54bb, on a tree that has it to 7.5bb: no note, and 0.04bb less in the pot
    const here = at(sb(7.54));
    const node = asked({ ...NODES.other, notes: [] });
    expect(pfPlayed(here, CALL, node)).toMatchObject({ why: expect.stringMatching(/The chips in/) });
    const r = pfPlayed(here, CALL, node, undefined, { slip: 0.04 });
    if ("why" in r) throw new Error(r.why);
    expect(r.provenance.approximateLabel).toBe(PF_MODEL);
    // (never farther than the walk's own 0.05bb)
    expect(pfPlayed(here, CALL, asked({ ...NODES.other, notes: [], pot_bb: 10 }), undefined, { slip: 2 })).toHaveProperty("why");
  });
  it("won't take an all-in for a raise, however near", () => {
    expect(pfPlayed(at(btn()), { pos: "BTN", action: "all-in", to: 7.6 }, asked(NODES.opened))).toHaveProperty("why");
  });
});

describe("kept apart", () => {
  const graded = (h: PracticeHand, held: HeldAnswer, i = 1) => {
    const on = gradedOn(h, held);
    const r = decide(h, on.data, i, on.provenance, undefined, on.pfWhy);
    if ("error" in r) throw new Error(r.error);
    return r.decision;
  };
  const solveD = () => graded(btn(), { data: CHART_OPENED, provenance: CHART_P, pf: asked(NODES.opened) });
  const chartD = () => graded(bb(), { data: CHART_BB, provenance: CHART_P, pf: asked(NODES.offSize) });
  const session = () => {
    let s = freshSession(6, 100, { seat: "moves", preflopOnly: true, pot: null, ante: 0, straddle: false, carry: false, sizes: null, rake: 0, rakeCap: 0, pfSolve: true });
    s = afterDecision(s, btn(), solveD());
    return afterDecision(s, bb(), chartD());
  };

  it("counts each under its own source and basis", () => {
    const s = session();
    expect(s.sources).toEqual({ "preflop-solve": 1, charts: 1 });
    const cells = Object.values(s.cells!);
    expect(cells.map((c) => [c.source, c.byEv]).sort()).toEqual([["charts", false], ["preflop-solve", true]]);
    expect(s.score.ne).toBe(1);
  });
  it("says each with its own share, and the session is marked in History", () => {
    const words = pfWords(session().cells)!;
    expect(words).toMatch(/1 by the preflop solve, by EV/);
    expect(words).toMatch(/1 by the charts, by frequency, no EV/);
    expect(pfWords({})).toBeNull();
    const rec = toRecord(session());
    expect(rec.meta!.pfSolve).toBe(true);
    expect(rowOf(rec).what).toContain("preflop graded by the preflop solve");
  });
  it("gives a street graded both ways a row a way in History, and a street graded one way one row", () => {
    const rows = streetTotals([toRecord(session())]).rows;
    expect(rows.map((r) => [r.street, r.basis, r.n, r.ne])).toEqual([["preflop", "ev", 1, 1], ["preflop", "freq", 1, 0]]);
    let one = freshSession(6, 100);
    one = afterDecision(one, bb(), chartD());
    expect(streetTotals([toRecord(one)]).rows[0]).not.toHaveProperty("basis");
  });
  it("keeps the preflop solve's figures apart from the charts' and a postflop solve's in the session's row", () => {
    const row = rowOf(toRecord(session()));
    expect(row.split.ways.solve?.n).toBe(1);
    expect(row.split.ways.freq?.n).toBe(1);
    const cells = addCell(undefined, "flop", "live", { ok: true, loss: 0, lossPct: 0, byEv: true });
    expect(rowOf({ id: "x", kind: "practice", startedAt: 1, endedAt: 2, decisions: 1, evLossBb: 0, meta: { cells } }).split).toEqual({ ways: { ev: { n: 1, ok: 1, loss: 0, lossPct: 0 } }, apart: 0 });
  });

  it("files a miss by the solve apart from a miss by the chart on the same spot", () => {
    const h = btn();
    const solved = handMistake("s", h, { ...solveD(), grade: { ...solveD().grade!, ok: false } }, 1)!;
    const chart = decide(h, CHART_OPENED, 0, CHART_P);
    if ("error" in chart) throw new Error(chart.error);
    const charted = handMistake("s", h, { ...chart.decision, grade: { ...chart.decision.grade!, ok: false } }, 1)!;
    expect(solved.id).not.toBe(charted.id);
    expect(spotKey(solved)).not.toBe(spotKey(charted));
    expect(solved.provenance!.source).toBe("preflop-solve");
    expect(charted.grade.byEv).toBe(false);
  });

  it("retries a miss by the solve against the solve, like with like", async () => {
    const h = btn();
    const d = solveD();
    const m = handMistake("s", h, { ...d, grade: { ...d.grade!, ok: false } }, 1)!;
    expect(m.ask).toEqual({ via: "solver", state: pfState(h) });
    const solve = vi.fn(async (_: SolveRequest) => asked(NODES.opened));
    const answer = await askAgain(m, async () => ({ solve }));
    expect(solve.mock.calls[0]![0]).toMatchObject({ state: pfState(h), untimed: true });
    expect(answer.provenance.source).toBe("preflop-solve");
    expect(answer.mix.map((a) => a.action)).toEqual(["fold", "call", "raise"]);
    expect(answerChange(m, answer)).toEqual([]);
    const t = retried(m, answer, 2, 5);
    expect(t.grade.byEv).toBe(true);
    expect(t.tried).toMatchObject({ source: "preflop-solve", like: true, byEv: true });
    expect(t.first).toEqual(gradeMix(answer.mix, answer.pot, 1, "preflop-solve"));
  });
  it("retries a heads-up miss by the solve with its cap, as Practice graded it (grade.ts HEADS_UP_PF)", async () => {
    const h = btn();
    const d = solveD();
    const m = handMistake("s", h, { ...d, grade: { ...d.grade!, ok: false } }, 1)!;
    if (m.ask.via !== "solver") throw new Error(m.ask.via);
    const hu = { ...NODES.opened, players: 2 };
    const answer = await askSolver(m.ask, m.pot, async () => ({ solve: async () => asked(hu) }), "quick", undefined, m.mix);
    expect(answer.basis).toMatchObject({ source: "preflop-solve", players: 2 });
    // every pick graded on the retry as Practice grades it
    for (let k = 0; k < answer.mix.length; k++) expect(retried(m, answer, k, 5).grade).toEqual(gradeMix(answer.mix, answer.pot, k, basisOf(answer.provenance, { res: hu })));
    // the 65o limp of gradeAnswer.test.ts (the solve raises for 0.304bb, values the limp at 0.161bb in a 1.5bb pot): a
    // Mistake at 6-max, an Inaccuracy heads-up, on a retry as at the table
    const limp = { ...answer, mix: [{ action: "raise", freq: 1, ev: 0.304 }, { action: "call", freq: 0, ev: 0.161 }, { action: "fold", freq: 0, ev: 0 }], pot: 1.5 };
    expect(retried(m, limp, 1, 5).grade).toMatchObject({ verdict: "Inaccuracy", capped: true });
    // an answer that comes back without its table's size keeps the one the first grade knew
    const bare = { ...limp, basis: undefined };
    expect(retried({ ...m, basis: { source: "preflop-solve", players: 2 } }, bare, 1, 5).grade).toMatchObject({ verdict: "Inaccuracy", capped: true });
    expect(retried({ ...m, basis: { source: "preflop-solve", players: 6 } }, bare, 1, 5).grade.verdict).toBe("Mistake");
  });
  it("says it can't, in words, where the solve won't answer the same way", async () => {
    const h = btn();
    const d = solveD();
    const m = handMistake("s", h, { ...d, grade: { ...d.grade!, ok: false } }, 1)!;
    if (m.ask.via !== "solver") throw new Error(m.ask.via);
    const client = (data: AdvisorResponse) => async () => ({ solve: async () => asked(data) });
    await expect(askSolver(m.ask, m.pot, client({ ...NODES.opened, rough: true }), "quick", undefined, m.mix)).rejects.toThrow(/rarely plays/);
    await expect(askSolver(m.ask, m.pot, client(NODES.unsolved), "quick", undefined, m.mix)).rejects.toThrow(/no decision here/);
    await expect(askSolver(m.ask, m.pot, client({ ...NODES.opened, pot_bb: 9 }), "quick", undefined, m.mix)).rejects.toThrow(/pot here is 9bb now/);
    const other = { ...NODES.opened, actions: NODES.opened.actions!.map((a) => (a.action === "raise" ? { ...a, amount_bb: 9 } : a)) };
    await expect(askSolver(m.ask, m.pot, client(other), "quick", undefined, m.mix)).rejects.toThrow(/aren't the ones you had/);
  });
  it("retries a decision the chart graded against the chart, whatever the session was set to", async () => {
    const h = bb();
    const d = chartD();
    const e = reviewed(h, d, 1);
    expect(e.state).not.toHaveProperty("preflop_solve");
    const spotAsked = retrySpot(e)!;
    const solve = vi.fn(async () => ({ data: CHART_BB, provenance: CHART_P }));
    const answer = await askAgain(spotAsked, async () => ({ solve }));
    expect(answer.provenance.source).toBe("charts");
    expect(answer.mix.every((a) => a.ev === null)).toBe(true);
  });
  it("retries a decision of this session the solve graded, through what the session keeps", () => {
    const e = reviewed(btn(), solveD(), 1);
    expect(e.state).toEqual(pfState(btn()));
  });
  it("names the solve's spot in Study only for a decision it graded", () => {
    expect(studyOf(btn())).not.toContain("pf=solver");
    expect(studyOf(btn(), true)).toContain("pf=solver");
  });
  it("stays kept over a reload, and reads no junk", () => {
    const h = spot("BB", ["2h", "3d"], toBb);
    const dealt = Object.fromEntries(Object.entries(h.hands).filter(([p]) => p !== "BB"));
    const fit = { ...h, hands: { ...dealt, BB: ["2h", "3d"] } as PracticeHand["hands"] };
    const clean = fit.hands.BB!.some((c) => Object.values(dealt).flat().includes(c) || fit.board.includes(c)) ? { ...fit, hands: { ...fit.hands, BB: newHand(6, 100, 0, 7).hands.BB! } } : fit;
    const kept = JSON.parse(JSON.stringify({ ...clean, decisions: [chartD()] }));
    expect(keptHand(kept)).toMatchObject({ pfSolve: true });
    expect(keptHand(kept)!.decisions[0]!.pfWhy).toBe(chartD().pfWhy);
    expect(keptHand({ ...kept, pfSolve: "yes" })).toBeNull();
    expect(keptHand({ ...kept, decisions: [{ ...kept.decisions[0], pfWhy: 3 }] })).toBeNull();
  });
  it("keeps it in a saved setup, and no setup can carry it where there's no stored solve", () => {
    const opts = { pfSolve: true };
    const s = readSetup({ players: 6, stack: 100, opts })!;
    expect(s.opts.pfSolve).toBe(true);
    expect(scenarioWords(s)).toContain("preflop graded by the preflop solve");
    expect(readSetup({ players: 6, stack: 100, opts: {} })!.opts).not.toHaveProperty("pfSolve");
    // (a game no stored solve is of: solved in this browser beside the table, so it keeps the box)
    expect(readSetup({ players: 7, stack: 90, opts })!.opts.pfSolve).toBe(true);
    expect(readSetup({ players: 6, stack: 90, opts })!.opts.pfSolve).toBe(true);
    expect(readSetup({ players: 6, stack: 90, opts: { pfSolve: true, carry: true } })).toBeNull();
    expect(readSetup({ players: 6, stack: 100, opts: { pfSolve: true, pot: "srp" } })).toBeNull();
    expect(readSetup({ players: 6, stack: 100, opts: { pfSolve: 1 } })).toBeNull();
  });
});
