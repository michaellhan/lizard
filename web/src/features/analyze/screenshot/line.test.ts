import { describe, expect, it } from "vitest";
import { noLines } from "@/poker/table";
import { basisOf, chipsOf, linesFor, sayLine, sayTurn, type Candidate, type Chips, type ChipSeat, type LineMoves } from "./line";
import type { ActionKind } from "./numbers";
import type { Reading } from "./read";

interface S {
  bet?: number;
  behind?: number;
  in?: boolean | null;
  label?: ActionKind;
}
const ORDER: Record<number, string[]> = { 2: ["SB", "BB"], 3: ["BTN", "SB", "BB"], 4: ["CO", "BTN", "SB", "BB"], 6: ["UTG", "HJ", "CO", "BTN", "SB", "BB"] };
/** A table of `players` with 100bb behind each seat, but for what is said of some; who isn't named has folded. */
function chips(players: number, seats: Record<string, S>, over: Partial<Chips> = {}): Chips {
  return {
    players,
    cards: 0,
    over: false,
    sb: 0.5,
    ante: 0,
    bbAnte: 0,
    straddle: false,
    pot: {},
    seats: ORDER[players]!.map((pos): ChipSeat => {
      const s = seats[pos];
      return { pos, bet: s?.bet ?? 0, behind: s?.behind ?? 100, in: s ? (s.in === undefined ? true : s.in) : false, label: s?.label ?? null, sure: { bet: true, in: true, label: true } };
    }),
    hero: null,
    turn: null,
    near: 0.01,
    ...over,
  };
}
const BLINDS = { SB: { bet: 0.5 }, BB: { bet: 1 } };
const SIGN = { read: "", worked: "~", assumed: "?" } as const;
const say = (c: Pick<Candidate, "lines">) => Object.entries(c.lines).flatMap(([s, ms]) => (ms.length ? [`${s}: ${ms.map((m) => `${m.pos} ${m.action}${m.to ? ` ${m.to}` : ""}${SIGN[m.basis]}`).join(", ")}`] : []));
const best = (c: Chips) => linesFor(c).candidates[0]!;

describe("before the flop", () => {
  it("nobody in yet: the line is who folded, and it's the next seat's turn", () => {
    const r = linesFor(chips(6, { HJ: {}, CO: {}, BTN: {}, ...BLINDS }, { hero: "HJ", pot: { all: 1.5 } }));
    expect(r.candidates).toHaveLength(1);
    expect(say(r.candidates[0]!)).toEqual(["preflop: UTG fold"]);
    expect(r.candidates[0]).toMatchObject({ street: "preflop", toAct: "HJ", at: 1, notes: [] });
  });

  it("an open and a 3-bet, whose sizes show, with the opener to act", () => {
    const c = best(chips(6, { CO: { bet: 2.5 }, BTN: { bet: 8 }, SB: { bet: 0.5, in: false }, BB: { bet: 1, in: false } }, { hero: "CO", pot: { all: 12 } }));
    expect(say(c)).toEqual(["preflop: UTG fold, HJ fold, CO raise 2.5~, BTN raise 8~, SB fold, BB fold"]);
    expect(c.toAct).toBe("CO");
    expect(c.stacks).toMatchObject({ CO: 102.5, BTN: 108, SB: 100.5 });
  });

  it("marks an action read only where the table prints it, and its chips were read too", () => {
    const c = best(chips(3, { BTN: { bet: 3, label: "raise" }, ...BLINDS, SB: { bet: 0.5, in: false } }, { hero: "BB", pot: { all: 4.5 } }));
    expect(say(c)).toEqual(["preflop: BTN raise 3, SB fold"]);
    expect(basisOf(c)).toBe("read");
    const bare = best(chips(3, { BTN: { bet: 3 }, ...BLINDS, SB: { bet: 0.5, in: false } }, { hero: "BB", pot: { all: 4.5 } }));
    expect(say(bare)).toEqual(["preflop: BTN raise 3~, SB fold"]);
    expect(basisOf(bare)).toBe("worked");
  });

  it("assumes a raise whose chips the same seat has since put more on", () => {
    // the button's 22 went in after its own open and the big blind's 9
    const c = best(chips(3, { BTN: { bet: 22, behind: 78 }, SB: { bet: 0.5, in: false }, BB: { bet: 9, behind: 91 } }, { hero: "BB", pot: { all: 31.5 } }));
    expect(say(c)).toEqual(["preflop: BTN raise 2.5?, SB fold, BB raise 9~, BTN raise 22~"]);
    expect(basisOf(c)).toBe("assumed");
  });

  it("a straddle is posted, not raised, and its seat acts last", () => {
    const c = best(chips(6, { UTG: { bet: 2, label: "straddle" }, CO: { bet: 6 }, SB: { bet: 0.5, in: false }, BB: { bet: 1, in: false } }, { hero: "UTG", straddle: true, pot: { all: 9.5 } }));
    expect(say(c)).toEqual(["preflop: HJ fold, CO raise 6~, BTN fold, SB fold, BB fold"]);
    expect(c.toAct).toBe("UTG");
  });

  it("posts the blinds where they weren't read, and says so", () => {
    const r = linesFor(chips(3, { BTN: {}, SB: {}, BB: {} }, { hero: "BTN", pot: { all: 1.5 } }));
    expect(say(r.candidates[0]!)).toEqual([]);
    expect(r.candidates[0]!.toAct).toBe("BTN");
    expect(r.notes.join(" ")).toMatch(/No blind was read in front of (the )?(small blind|SB).*taken as posted/i);
  });

  it("takes a call said but not seen at the bet it faces", () => {
    const r = linesFor(chips(3, { BTN: { bet: 3 }, SB: { label: "call" }, BB: { bet: 1 } }, { hero: "BB", pot: { all: 7 } }));
    expect(say(r.candidates[0]!)).toEqual(["preflop: BTN raise 3~, SB call~"]);
    expect(r.notes.join(" ")).toMatch(/said to have called/);
  });
});

describe("after the flop", () => {
  const flop = { cards: 3 };
  it("the pot says what the flop cost: a raise and a call, ahead of anything rarer", () => {
    const r = linesFor(chips(6, { BTN: {}, BB: {} }, { ...flop, hero: "BB", pot: { all: 5.5 } }));
    expect(say(r.candidates[0]!)).toEqual(["preflop: UTG fold~, HJ fold~, CO fold~, BTN raise 2.5~, SB fold~, BB call~"]);
    expect(r.candidates[0]).toMatchObject({ street: "flop", toAct: "BB", at: 0 });
    expect(r.candidates[0]!.stacks).toMatchObject({ BTN: 102.5, BB: 102.5 });
  });

  it("offers more than one line where more than one fits, none of it marked read", () => {
    // 20 in the middle on the turn, nothing in front: a bet on the flop, or a 3-bet pot checked through, and more
    const r = linesFor(chips(6, { BTN: {}, BB: {} }, { cards: 4, hero: "BB", pot: { all: 20.5 } }));
    expect(r.candidates.length).toBeGreaterThan(1);
    const said = r.candidates.map((c) => say(c).join(" | "));
    expect(new Set(said).size).toBe(said.length);
    expect(said.some((s) => /BTN raise 10|BB raise 10/.test(s) && /flop: BB check~, BTN check~/.test(s))).toBe(true);
    expect(said.some((s) => /flop: .*(bet|raise)/.test(s))).toBe(true);
    for (const c of r.candidates) expect(Object.values(c.lines).flat().filter((m) => m.basis === "read")).toEqual([]);
    // likeliest first
    expect(r.candidates.map((c) => c.cost)).toEqual(r.candidates.map((c) => c.cost).sort((a, b) => a - b));
  });

  it("reads this street off its chips and its labels", () => {
    const c = best(chips(6, { BTN: { bet: 4, label: "bet" }, BB: { label: "check" } }, { ...flop, hero: "BB", pot: { all: 9.5 } }));
    expect(say(c).at(-1)).toBe("flop: BB check, BTN bet 4");
    expect(c.toAct).toBe("BB");
    // (the streets before are never read: the mark of the whole line is the least sure)
    expect(basisOf(c)).toBe("worked");
  });

  it("a pot said to be before this street's bets leaves them out", () => {
    const all = best(chips(6, { BTN: { bet: 4 }, BB: {} }, { ...flop, hero: "BB", pot: { all: 9.5 } }));
    const before = best(chips(6, { BTN: { bet: 4 }, BB: {} }, { ...flop, hero: "BB", pot: { before: 5.5 } }));
    expect(say(before)).toEqual(say(all));
  });

  it("a big blind's ante is in the pot, and comes off no call", () => {
    const c = best(chips(6, { BTN: {}, BB: {} }, { ...flop, hero: "BB", bbAnte: 1, pot: { all: 6.5 } }));
    expect(say(c)[0]).toMatch(/BTN raise 2.5~, SB fold~, BB call~/);
    expect(c.stacks).toMatchObject({ BTN: 102.5, BB: 103.5 });
  });

  it("with a straddle, the straddler acts last before the flop", () => {
    const c = best(chips(6, { UTG: {}, CO: {} }, { ...flop, straddle: true, hero: "CO", pot: { all: 13.5 } }));
    expect(say(c)).toEqual(["preflop: HJ fold~, CO raise 6~, BTN fold~, SB fold~, BB fold~, UTG call~", "flop: UTG check~"]);
  });

  it("assumes who folded where the picture doesn't show who is in, and says so", () => {
    const seats = Object.fromEntries(ORDER[6]!.map((p) => [p, { in: p === "BB" ? true : null }]));
    const c = best(chips(6, seats, { ...flop, hero: "BB", pot: { all: 5.5 } }));
    expect(c.lines.preflop.filter((m) => m.action === "fold").every((m) => m.basis === "assumed")).toBe(true);
    expect(c.notes.join(" ")).toMatch(/doesn't show who is still in/);
  });

  it("no pot read: this street's chips still say this street, and what came before is assumed", () => {
    const c = best(chips(6, { BTN: { bet: 4 }, BB: {} }, { ...flop, hero: "BB" }));
    expect(say(c).at(-1)).toBe("flop: BB check~, BTN bet 4~");
    expect(basisOf(c)).toBe("assumed");
  });

  it("a hand that's over opens at the last street, nobody to act", () => {
    const c = best(chips(2, { SB: {}, BB: {} }, { cards: 5, over: true, hero: "BB", pot: { all: 2 } }));
    expect(c).toMatchObject({ street: "river", toAct: null, at: 0 });
  });

  it("goes by the chips where what the table prints can't go with them, and says so", () => {
    // (said to have checked, with chips in front)
    const r = linesFor(chips(6, { BTN: { bet: 4, label: "check" }, BB: {} }, { ...flop, hero: "BB", pot: { all: 9.5 } }));
    expect(say(r.candidates[0]!).at(-1)).toBe("flop: BB check~, BTN bet 4~");
    expect(r.notes.join(" ")).toMatch(/chips were gone by/);
  });
});

describe("chips that fit nothing", () => {
  it("offers nothing rather than a line that doesn't fit", () => {
    expect(linesFor(chips(2, { SB: {}, BB: {} }, { cards: 3, hero: "BB", pot: { all: 0.7 } })).candidates).toEqual([]);
  });
});

describe("chipsOf", () => {
  it("says what is missing", () => {
    expect(chipsOf({ layout: null } as Reading)).toMatch(/stacks weren't read/);
  });
});

describe("a line in words", () => {
  const lines: LineMoves = {
    ...(noLines() as LineMoves),
    preflop: [
      { pos: "UTG", action: "fold", basis: "worked" },
      { pos: "HJ", action: "fold", basis: "worked" },
      { pos: "CO", action: "fold", basis: "read" },
      { pos: "BTN", action: "raise", to: 2.499, basis: "read" },
      { pos: "SB", action: "fold", basis: "worked" },
      { pos: "BB", action: "call", basis: "worked" },
    ],
    flop: [{ pos: "BB", action: "check", basis: "assumed" }],
  };
  it("puts folds in a row together, but not a read one with a worked out one", () => {
    expect(sayLine(lines, 6).map((s) => [s.street, s.said.map((x) => `${x.text}${SIGN[x.basis]}`)])).toEqual([
      ["preflop", ["UTG and HJ fold~", "CO folds", "BTN raises to 2.5", "SB folds~", "BB calls~"]],
      ["flop", ["BB checks?"]],
    ]);
  });
  it("says whose turn it is", () => {
    expect(sayTurn({ toAct: "BTN" }, 6)).toBe("BTN to act");
    expect(sayTurn({ toAct: null }, 6)).toBe("the betting is over");
  });
  it("is as sure as its least sure action", () => {
    expect(basisOf({ lines })).toBe("assumed");
    expect(basisOf({ lines: { ...lines, flop: [] } })).toBe("worked");
    expect(basisOf({ lines: noLines() as LineMoves })).toBe("worked");
  });
});
