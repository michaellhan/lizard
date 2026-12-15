// Which preflop games a run solves and in what order (pfPlan.ts): decisions whose sizes don't contradict each other share
// a game, one this browser kept is read before any is solved, and the rest go by the decisions they answer for their time.
import { describe, expect, it } from "vitest";
import type { AdvisorState } from "@/solver/protocol";
import type { AtSizes } from "./pfLineSizes";
import { guessSeconds, planGames, tableKey, type Waiting } from "./pfPlan";

const state = (o: object = {}) => ({ hero: "BTN", hole: "AhKd", stack: 100, players: 6, preflop: [{ pos: "UTG", action: "fold" }], study: true, preflop_solve: true, pf_tree: { sizing: "chart" }, ...o }) as unknown as AdvisorState;
const w = (id: string, levels: AtSizes, o: object = {}, limpers: string[] = []): Waiting & { id: string } => ({ id, state: state(o), need: { levels, limpers, flop3: false } });
const ids = (gs: ReturnType<typeof planGames<Waiting & { id: string }>>) => gs.map((g) => g.items.map((x) => x.id).sort());

describe("a game's table", () => {
  it("is the same whoever asks and whatever the line, and another at other stacks, players, antes or rake", () => {
    const a = tableKey(state());
    expect(tableKey(state({ hero: "BB", hole: "7c2d", preflop: [], pf_tree: { sizing: "chart", at: { open: 3 } }, preflop_solve: { run: 4 }, triage: true }))).toBe(a);
    for (const o of [{ stack: 80 }, { players: 5 }, { ante: 0.17 }, { rake: 0.05, rake_cap: 3 }, { straddle: true }, { payouts: [3, 2] }]) expect(tableKey(state(o)), JSON.stringify(o)).not.toBe(a);
    // (with a stack a seat, `stack` is the asker's own)
    const seats = { UTG: 100, HJ: 60 };
    expect(tableKey(state({ stacks: seats, stack: 100 }))).toBe(tableKey(state({ stacks: { HJ: 60, UTG: 100 }, stack: 60 })));
    expect(tableKey(state({ stacks: seats }))).not.toBe(tableKey(state({ stacks: { ...seats, HJ: 61 } })));
  });
});

describe("the games of a run", () => {
  it("are as few as the decisions' sizes allow: what one line leaves open another settles", () => {
    const gs = planGames([w("a", { open: 3 }), w("b", { sb_open: 2.1, bvb_3bet: "chart" }), w("c", { open: 3, ip_3bet: 3.5, four_x: "chart" }), w("d", { open: "chart", ip_3bet: 2.5 })]);
    expect(ids(gs)).toEqual([["a", "b", "c"], ["d"]]);
    expect(gs[0]!.tree).toEqual({ sizing: "chart", at: { open: 3, sb_open: 2.1, ip_3bet: 3.5 } });
    expect(gs[1]!.tree).toEqual({ sizing: "chart", at: { ip_3bet: 2.5 } });
  });
  it("never put two tables, two sizes of a level, or limps and none in one", () => {
    expect(planGames([w("a", { open: 3 }), w("b", { open: 3 }, { stack: 60 }), w("c", { open: 3.5 }), w("d", { iso: "chart" }, {}, ["CO"])])).toHaveLength(4);
    expect(ids(planGames([w("d", { iso: "chart" }, {}, ["CO"]), w("e", {}, {}, ["CO", "SB"])]))).toEqual([["d", "e"]]);
  });
  it("at a small table are each line's own, the charts' sizes past it: they solve in seconds", () => {
    const hu = (id: string, levels: AtSizes) => w(id, levels, { players: 2, hero: "SB" });
    const waits = [hu("a", { sb_open: 2.5 }), hu("b", { sb_open: 2.5, bvb_3bet: 4 }), hu("c", { sb_open: 2.5 })];
    expect(ids(planGames(waits)).sort()).toEqual([["a", "c"], ["b"]]);
    // (a kept game answers the lines at its own sizes, and none that leave one of them open)
    const at = { sb_open: 2.5, bvb_3bet: 4 };
    const gs = planGames(waits, [{ table: tableKey(waits[0]!.state), tree: { sizing: "chart", at } }]);
    expect(gs.map((g) => [g.kept, g.items.map((x) => x.id), g.tree])).toEqual([[true, ["b"], { sizing: "chart", at }], [false, ["a", "c"], { sizing: "chart", at: { sb_open: 2.5 } }]]);
  });
  it("go by the decisions each answers for its time, the hands' order among equals", () => {
    const hu = (id: string) => w(id, { sb_open: 2.5 }, { players: 2, hero: "SB" });
    const gs = planGames([w("a", { open: 3 }), w("b", { open: 3.5 }), w("c", { open: 3.5 }), hu("h")]);
    expect(ids(gs)).toEqual([["h"], ["b", "c"], ["a"]]);
    expect(guessSeconds(state({ players: 2 }))).toBeLessThan(guessSeconds(state()) / 10);
    expect(guessSeconds(state({ stack: 200 }))).toBeGreaterThan(guessSeconds(state()));
    // (a small open's game takes longer, so it goes after one at a bigger size that answers as many)
    expect(ids(planGames([w("a", { open: 2.1 }), w("b", { open: 3 })]))).toEqual([["b"], ["a"]]);
  });
  it("read a game this browser kept first, where it holds the line's sizes", () => {
    const kept = [{ table: tableKey(state()), tree: { sizing: "chart" as const, at: { open: 3, four_x: 2.75 } } }];
    const gs = planGames([w("a", { open: 3.5 }), w("b", { open: 3.5 }), w("c", { open: 3 }), w("d", { open: 3, ip_3bet: "chart", four_x: 1.9 }), w("e", { open: 3 }, { stack: 60 })], kept);
    expect(gs[0]).toMatchObject({ kept: true, tree: kept[0]!.tree });
    expect(ids(gs)[0]).toEqual(["c"]);
    expect(gs.slice(1).every((g) => !g.kept)).toBe(true);
    expect(ids(gs).slice(1).flat().sort()).toEqual(["a", "b", "d", "e"]);
  });
  it("leave a request with no sizes of its own its own tree, one game for those alike", () => {
    const p = (id: string, tree: object): Waiting & { id: string } => ({ id, state: state({ pf_tree: tree, stack: 90 }) });
    const gs = planGames([p("a", { sizing: "chart" }), p("b", { sizing: "chart" }), p("c", { sizing: "chart", limps: true })]);
    expect(ids(gs)).toEqual([["a", "b"], ["c"]]);
    expect(gs.map((g) => g.tree)).toEqual([{ sizing: "chart" }, { sizing: "chart", limps: true }]);
  });
});
