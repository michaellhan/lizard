// The game a hand's own raise sizes need, worked out on the page as the solver's tree would have it: held to lines the
// engine's trees hold (pfLineSizes.fixture.json, scripts/pf/line_sizes_fixture.py), its limits to engine/pf_solve.py's.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PF_SIZE_TOL } from "@/features/practice/pfGrade";
import type { Move } from "@/poker/table";
import { seatsOf } from "@/poker/seats";
import { AT_KEYS, lineSizes, mergeSizes, needsOwn, PF_SIZE_GRID, PF_SIZE_LIMITS, sizesHold, treeOf, type AtSizes, type LineSizes } from "./pfLineSizes";

const ROOT = resolve(import.meta.dirname, "../../..");
interface Case {
  players: number;
  depth: number;
  ante: number;
  straddle: boolean;
  at: AtSizes;
  limpers: string[];
  line: [string, Move["action"], number?][];
}
const cases = JSON.parse(readFileSync(resolve(import.meta.dirname, "pfLineSizes.fixture.json"), "utf8")) as Case[];
const table = (players: number, depth: number, o: { ante?: number; straddle?: boolean } = {}) => ({ players, stacks: Object.fromEntries(seatsOf(players).map((p) => [p, depth])), ...o });
const move = (s: string): Move => {
  const [pos, action, to] = s.split(" ");
  return { pos: pos!, action: action as Move["action"], ...(to ? { to: Number(to) } : {}) };
};
const ask = (players: number, depth: number, line: string, own: string, hand = table(players, depth), o = {}) =>
  lineSizes(table(players, depth, o), hand, line ? line.split(", ").map(move) : [], move(own));
const got = (r: LineSizes | { why: string }): LineSizes => {
  if ("why" in r) throw new Error(r.why);
  return r;
};

describe("the walk", () => {
  it("is the engine's, raise by raise, at the charts' sizes and a hand's own", () => {
    let near = 0;
    for (const c of cases) {
      const t = table(c.players, c.depth, { ante: c.ante, straddle: c.straddle });
      const line = c.line.map(([pos, action, to]): Move => ({ pos, action, ...(to !== undefined && action === "raise" ? { to } : {}) }));
      const r = lineSizes(t, t, line.slice(0, -1), line.at(-1)!);
      const name = JSON.stringify(c);
      expect("why" in r ? r.why : "", name).toBe("");
      const s = got(r);
      // (a grid size the rounding puts within the tolerance of the charts' reads as the charts', its later sizes theirs)
      const keys = AT_KEYS.filter((k) => s.levels[k] !== undefined);
      if (keys.some((k) => s.levels[k] === "chart" && typeof c.at[k] === "number")) {
        near++;
        if (Math.max(...s.tos.map((x, i) => Math.abs(x / c.line.filter((m) => m[2] !== undefined)[i]![2]! - 1))) > 1e-4) continue;
      }
      const want = c.line.flatMap((m) => (m[2] !== undefined ? [m[2]] : []));
      expect(s.tos.length, name).toBe(want.length);
      s.tos.forEach((x, i) => expect(Math.abs(x - want[i]!), `${name} ${s.tos}`).toBeLessThan(0.011));
      // (each level it asks is the one the tree was built at, or an all-in there)
      for (const k of keys) if (typeof s.levels[k] === "number") expect(s.levels[k], name).toBe(c.at[k]);
      for (const p of s.limpers) if (p !== line.at(-1)!.pos) expect(c.limpers, name).toContain(p);
      if (!c.limpers.length && c.players > 2) expect(s.limpers).toEqual([]);
    }
    expect(near / cases.length).toBeLessThan(0.25);
  });

  it("keeps the charts' size within the tolerance, and takes the grid's past it", () => {
    expect(got(ask(6, 100, "UTG raise 2.3, HJ fold, CO fold, BTN fold, SB fold", "BB call")).levels).toEqual({ open: "chart" });
    const s = got(ask(6, 100, "UTG raise 3, HJ fold, CO fold, BTN fold, SB fold", "BB raise 13"));
    expect(s.levels).toEqual({ open: 3, blind_3bet: "chart" });
    expect(s.tos).toEqual([3, 12]);
    expect(needsOwn(s)).toBe(true);
    expect(treeOf(s)).toEqual({ sizing: "chart", at: { open: 3 } });
    // (a later level reads against the bet as the game has it: 25bb over a 3bet to 8.8bb, 8.75bb on the tree)
    expect(got(ask(6, 100, "UTG raise 2.5, HJ fold, CO fold, BTN raise 8.8, SB fold, BB fold", "UTG raise 25"))).toMatchObject({ levels: { open: "chart", ip_3bet: 3.5, four_x: 2.75 }, tos: [2.5, 8.75, 24.06] });
  });

  it("sizes a squeeze by its multiple of the open with the callers' chips on top", () => {
    const s = got(ask(6, 100, "UTG raise 2.5, HJ call, CO fold, BTN fold, SB fold", "BB raise 17"));
    expect(s.levels).toEqual({ open: "chart", blind_3bet: 5.8 });
    expect(s.tos[1]).toBeCloseTo(17, 1);
    expect(got(ask(6, 100, "UTG raise 2.5, HJ call, CO fold, BTN fold, SB fold", "BB raise 12.5")).levels).toEqual({ open: "chart", blind_3bet: "chart" });
  });

  it("puts the seats that limp in the tree, and yours where you face a limp", () => {
    const s = got(ask(6, 100, "UTG call, HJ fold, CO fold", "BTN raise 5"));
    expect(s.limpers).toEqual(["UTG", "BTN"]);
    expect(s.levels).toEqual({ iso: 4.1 });
    expect(got(ask(6, 100, "UTG call, HJ fold, CO fold, BTN fold, SB call", "BB check")).limpers).toEqual(["UTG", "SB"]);
    expect(got(ask(6, 100, "UTG fold, HJ fold, CO fold, BTN fold", "SB call")).limpers).toEqual(["SB"]);
    // (heads-up the small blind's limp is always in the tree)
    expect(needsOwn(got(ask(2, 100, "SB call", "BB check")))).toBe(false);
  });

  it("takes an all-in as the level's size, and reads one at stacks near the game's", () => {
    const s = got(ask(6, 100, "UTG raise 2.5, HJ fold, CO fold, BTN all-in, SB fold, BB fold", "UTG call", table(6, 96)));
    expect(s.levels).toEqual({ open: "chart", ip_3bet: "jam" });
    expect(s.allins).toEqual([{ who: "BTN", want: 96, to: 100 }]);
    expect(ask(6, 100, "UTG raise 2.5, HJ fold, CO fold, BTN all-in, SB fold, BB fold", "UTG call", table(6, 88))).toEqual({ why: "BTN's all-in is 88bb here and 100bb in it, past the 10% a raise is read within" });
    // (the charts' own all-in: a 4bet at 40bb, where they 3bet all-in from a blind too, so a 3bet to 10bb is a size of its own)
    expect(got(ask(6, 40, "UTG raise 2.5, HJ fold, CO fold, BTN fold, SB raise 10, BB fold", "UTG all-in")).levels).toEqual({ open: "chart", blind_3bet: 4, four_x: "chart" });
  });

  it("says how far off the line's raises are that the engine's walk calls the same size", () => {
    expect(got(ask(2, 100, "SB raise 2.5, BB raise 10.21", "SB fold"))).toMatchObject({ levels: { sb_open: 2.5, bvb_3bet: 4.1 }, slip: expect.closeTo(0.04, 9) });
    expect(got(ask(2, 100, "SB raise 3, BB raise 10", "SB fold")).slip).toBe(0);
    // (a raise the walk notes isn't one, nor is yours)
    expect(got(ask(2, 100, "SB raise 2.8, BB raise 10", "SB fold")).slip).toBe(0);
    expect(got(ask(2, 100, "SB raise 3", "BB raise 10.04")).slip).toBe(0);
  });

  it("says in words what the solver's tree can't hold", () => {
    const why = (...a: Parameters<typeof ask>) => (ask(...a) as { why: string }).why;
    expect(why(6, 100, "UTG raise 6", "HJ call")).toBe("UTG's raise to 6bb is past the sizes it takes for an open (2 to 5bb)");
    expect(why(6, 100, "UTG raise 2.5", "HJ raise 15")).toBe("your raise to 15bb is past the sizes it takes for a 3bet (2 to 5 times the raise)");
    expect(why(6, 100, "UTG call, HJ call, CO call", "BTN fold")).toBe("its tree lets at most three players see a limped flop");
    expect(why(6, 100, "UTG raise 2.5, HJ call, CO call, BTN call", "SB fold")).toBe("its tree lets at most three players see a flop");
    expect(why(6, 100, "UTG raise 2.5, HJ raise 8, CO call", "BTN call")).toBe("its tree lets at most two players see a 3bet pot's flop");
    expect(why(9, 100, "UTG raise 2.5, UTG1 raise 8", "UTG2 raise 20")).toBe("at 7 to 9 players its tree has nobody 4betting cold");
    expect(why(6, 100, "BTN call", "SB call", undefined, { straddle: true })).toBe("its tree has no limp over a straddle");
    expect(why(2, 250, "SB raise 3, BB raise 10, SB raise 23, BB raise 53", "SB raise 120")).toBe("its tree's 6bet is all-in, and your raise to 120bb isn't");
  });

  it("asks for 3-way flops at 7 to 9 players only where the line has one", () => {
    expect(got(ask(9, 60, "UTG raise 2.5, UTG1 call", "UTG2 fold")).flop3).toBe(false);
    expect(got(ask(9, 60, "UTG raise 2.5, UTG1 call", "UTG2 call")).flop3).toBe(true);
    expect(got(ask(6, 60, "UTG raise 2.5, HJ call", "CO call")).flop3).toBe(false);
  });
});

describe("the sizes asked", () => {
  it("leave no size the solver takes past the tolerance of one, and the limits are the engine's", () => {
    for (const k of AT_KEYS) {
      const [lo, hi] = PF_SIZE_LIMITS[k];
      const grid = PF_SIZE_GRID[k];
      expect([...grid].sort((a, b) => a - b)).toEqual(grid);
      expect(grid[0]!).toBeGreaterThanOrEqual(lo);
      expect(grid.at(-1)!).toBeLessThanOrEqual(hi);
      for (let x = lo; x <= hi + 1e-9; x += 0.01) expect(Math.min(...grid.map((g) => Math.abs(x / g - 1))), `${k} ${x.toFixed(2)}`).toBeLessThanOrEqual(PF_SIZE_TOL + 1e-9);
    }
    const study = readFileSync(resolve(ROOT, "solver/gto/pf_study.py"), "utf8");
    const of = (k: string) => new RegExp(`"${k}": \\(([\\d.]+), ([\\d.]+)\\)`).exec(study)!.slice(1).map(Number);
    expect([PF_SIZE_LIMITS.open, PF_SIZE_LIMITS.sb_open, PF_SIZE_LIMITS.ip_3bet, PF_SIZE_LIMITS.blind_3bet, PF_SIZE_LIMITS.four_x]).toEqual(["open", "sb_open", "ip_3bet", "blind_3bet", "four_x"].map(of));
    const engine = readFileSync(resolve(ROOT, "engine/pf_engine.py"), "utf8");
    expect(/^AT_KEYS = \(([^)]+)\)/m.exec(engine)![1]!.split(",").map((s) => s.trim().replace(/"/g, ""))).toEqual([...AT_KEYS]);
  });
});

describe("games shared", () => {
  const need = (levels: AtSizes, limpers: string[] = [], flop3 = false) => ({ levels, limpers, flop3 });
  it("by decisions whose levels don't contradict each other", () => {
    expect(mergeSizes(need({ open: 3 }), need({ sb_open: 2.1, bvb_3bet: "chart" }))).toEqual(need({ open: 3, sb_open: 2.1, bvb_3bet: "chart" }));
    expect(mergeSizes(need({ open: 3 }), need({ open: 3, ip_3bet: 3.5 }))).toEqual(need({ open: 3, ip_3bet: 3.5 }));
    expect(mergeSizes(need({ open: 3 }), need({ open: "chart", ip_3bet: 3.5 }))).toBeNull();
    expect(mergeSizes(need({ open: 3 }), need({ iso: "chart" }, ["CO"]))).toBeNull();
    expect(mergeSizes(need({}, ["CO"]), need({ iso: 3.5 }, ["CO", "SB"]))).toEqual(need({ iso: 3.5 }, ["CO", "SB"]));
    expect(mergeSizes(need({}, ["UTG"]), need({}, ["CO"]))).toBeNull();
  });
  it("and by a game solved before, where it holds what the decision needs", () => {
    const tree = treeOf(need({ open: 3, ip_3bet: "chart", four_x: "jam" }));
    expect(tree).toEqual({ sizing: "chart", at: { open: 3, four_x: "jam" } });
    expect(sizesHold(tree, need({ open: 3, ip_3bet: "chart" }))).toBe(true);
    expect(sizesHold(tree, need({ open: 3, ip_3bet: 3.5 }))).toBe(false);
    expect(sizesHold(tree, need({ open: "chart" }))).toBe(false);
    expect(sizesHold(tree, need({ open: 3 }, ["CO"]))).toBe(false);
    expect(sizesHold({ sizing: "chart" } as never, need({ open: "chart" }))).toBe(true);
  });
});
