// The table left once the seats that folded first are out (docs/ACCURACY.md section 50), and that its game of raises is the
// whole table's, held to the engine's lines (pfLineSizes.fixture.json).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { seatsOf } from "@/poker/seats";
import type { Move } from "@/poker/table";
import type { AdvisorState } from "@/solver/protocol";
import { lineSizes } from "./pfLineSizes";
import { leftNote, PF_LEFT_OWN, PF_LEFT_PLAYERS, requestAt, tableLeft } from "./pfTable";

const table = (players: number, stack = 100, o: { ante?: number; straddle?: boolean } = {}) => ({ players, stacks: Object.fromEntries(seatsOf(players).map((p) => [p, stack])), ...o });
const fold = (pos: string): Move => ({ pos, action: "fold" });
const raise = (pos: string, to: number): Move => ({ pos, action: "raise", to });

describe("the table left", () => {
  it("leaves out the seats that folded before anyone put chips in, and no one after", () => {
    const stacks = { UTG: 10, HJ: 20, CO: 30, BTN: 40, SB: 50, BB: 60 };
    const line = [fold("UTG"), fold("HJ"), raise("CO", 2.5), fold("BTN"), fold("SB")];
    const t = tableLeft({ ...table(6), stacks }, line);
    expect(t).toEqual({ table: { players: 4, stacks: { CO: 30, BTN: 40, SB: 50, BB: 60 } }, line: line.slice(2), out: ["UTG", "HJ"] });
    expect(leftNote(t)).toBe("read at the 4-handed game left after the UTG and the HJ folded first, without the little their folds say of the cards left");
    const state: AdvisorState = { players: 6, hero: "BB", hole: "AhKh", stack: 60, stacks, preflop: line.map((m) => ({ ...m })) };
    expect(requestAt(state, t)).toEqual({ players: 4, hero: "BB", hole: "AhKh", stack: 60, stacks: { CO: 30, BTN: 40, SB: 50, BB: 60 }, preflop: line.slice(2) });
    expect(requestAt({ players: 6, hero: "BB", hole: "AhKh", stack: 60 }, t)).toEqual({ players: 4, hero: "BB", hole: "AhKh", stack: 60, preflop: [] });
  });
  it("is the whole table where the first seat plays, every seat posts an ante, the first seat straddled or there are over 6 players", () => {
    const cases: [number, { ante?: number; straddle?: boolean }, Move[]][] = [
      [6, {}, [raise("UTG", 2.5)]],
      [6, { ante: 0.17 }, [fold("UTG")]],
      [6, { straddle: true }, [fold("HJ")]],
      [7, {}, [fold("UTG"), fold("LJ")]],
      [9, {}, [fold("UTG"), fold("UTG1")]],
    ];
    for (const [n, o, line] of cases) {
      const whole = table(n, 100, o);
      const t = tableLeft(whole, line);
      expect(t).toEqual({ table: whole, line, out: [] });
      expect(leftNote(t)).toBe("");
      const state: AdvisorState = { players: n, hero: "HJ" };
      expect(requestAt(state, t)).toBe(state);
    }
  });
  it("keeps three seats, as heads-up the small blind has the button", () => {
    expect(tableLeft(table(6), ["UTG", "HJ", "CO", "BTN"].map(fold))).toMatchObject({ table: { players: 3 }, line: [{ pos: "BTN", action: "fold" }], out: ["UTG", "HJ", "CO"] });
    expect(tableLeft(table(2), [])).toMatchObject({ table: { players: 2 }, out: [] });
  });
  it("keeps the whole table where more seats are left than asked for", () => {
    const line = [fold("UTG"), raise("HJ", 2.5)];
    expect(tableLeft(table(6), line).table.players).toBe(5);
    expect(tableLeft(table(6), line, PF_LEFT_OWN)).toEqual({ table: table(6), line, out: [] });
    expect(tableLeft(table(6), [fold("UTG"), ...line.slice(1).map(() => fold("HJ"))], PF_LEFT_OWN).table.players).toBe(4);
  });
  it("has the same names for the seats left at every size it leaves", () => {
    for (let n = 3; n <= PF_LEFT_PLAYERS; n++) expect(seatsOf(n)).toEqual(seatsOf(PF_LEFT_PLAYERS).slice(PF_LEFT_PLAYERS - n));
  });
});

describe("its game of raises", () => {
  it("is the whole table's, at every line of the engine's the folds leave", () => {
    interface Case { players: number; depth: number; ante: number; straddle: boolean; line: [string, Move["action"], number?][] }
    const cases = JSON.parse(readFileSync(resolve(import.meta.dirname, "pfLineSizes.fixture.json"), "utf8")) as Case[];
    let less = 0;
    for (const c of cases) {
      const whole = { ...table(c.players, c.depth), ante: c.ante, straddle: c.straddle };
      const line = c.line.map(([pos, action, to]): Move => ({ pos, action, ...(to !== undefined && action === "raise" ? { to } : {}) }));
      const own = line.at(-1)!;
      const a = lineSizes(whole, whole, line.slice(0, -1), own);
      const t = tableLeft(whole, line.slice(0, -1));
      if (!t.out.length || "why" in a) continue;
      less++;
      const b = lineSizes(t.table, t.table, t.line, own);
      if ("why" in b) throw new Error(b.why);
      expect(b).toMatchObject({ levels: a.levels, tos: a.tos, allins: a.allins, mine: a.mine });
      expect(a.limpers.every((p) => b.limpers.includes(p))).toBe(true);
      expect(b.flop3 && !a.flop3).toBe(false);
    }
    expect(less).toBeGreaterThan(30);
  });
});
