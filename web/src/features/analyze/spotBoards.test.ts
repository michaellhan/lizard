// The spot table split by board (spotBoards.ts): the classes a board falls in under each split, and the split rows,
// each the table's own row over its decisions, on decisions made up for it.
import { describe, expect, it } from "vitest";
import type { DecisionRecord, HandRecord } from "@/data/db";
import { TEXTURE_GROUPS } from "@/features/practice/texture";
import { CLASSES } from "@/features/study/runouts";
import { MIN_MARK, spotRow, spotTable } from "./nodes";
import { boardClass, CARD_MEANS, CARD_ORDER, splitClasses, splitSpots, splitTest, TEXTURE_MEANS } from "./spotBoards";

let k = 0;
const hand = (board: string): HandRecord => ({ id: `h${k++}`, board, potType: "SRP", hero: "BTN", hole: "AhKd" }) as HandRecord;
// a bet the answer makes 40% of the time, made (bet) or not (check), on the decision's street
const bet = (h: HandRecord, street: string, action = "bet 3", o: Partial<DecisionRecord> = {}): DecisionRecord => ({
  id: `${h.id}|${street}|${k++}`,
  handId: h.id,
  street,
  pos: "BTN",
  action,
  situation: "SRP · IP · checked to",
  role: "PFR",
  facing: false,
  multi: false,
  ip: true,
  mix: [["check", 0.6, 3.1], ["bet 33%", 0.4, 2.5]],
  verdict: "Best",
  evLossBb: 0,
  lossPct: 0,
  source: "library",
  label: "Precomputed solution · srp_btn_bb",
  gradedAt: 0,
  ...o,
});
const deck = (board: string) => {
  const off = new Set(board.match(/../g));
  return [..."AKQJT98765432"].flatMap((r) => [..."shdc"].map((s) => r + s)).filter((c) => !off.has(c));
};

describe("a board's class under each split", () => {
  it("reads the flop's texture in the group asked", () => {
    expect(boardClass("Kh7h2c", "flop", "suits")).toBe("twotone");
    expect(boardClass("Kh7h2c5d", "flop", "hi")).toBe("K");
    expect(boardClass("Kh7h2c", "flop", "pair")).toBe("unpaired");
    expect(boardClass("Kh7h2c", "flop", "conn")).toBe("dry");
    expect(boardClass("9c8d7h", "flop", "conn")).toBe("conn");
    expect(boardClass("8s8d8h", "flop", "pair")).toBe("trips");
    expect(boardClass("6s6d2s", "flop", "hi")).toBe("9-");
  });

  it("reads what the turn card did to the flop, the first class that holds", () => {
    const turn = (b: string) => boardClass(b, "turn");
    expect(turn("Kh7h2c5h")).toBe("flush"); // the third heart
    expect(turn("Kh7h2c7h")).toBe("flush"); // (a flush before a pair)
    expect(turn("Kh7h2c7d")).toBe("pair");
    expect(turn("9c8d2hJd")).toBe("straight"); // J with the 9 and 8
    expect(turn("5d4c9hAh")).toBe("straight"); // (the ace plays low)
    expect(turn("Kh7h2cAs")).toBe("over");
    expect(turn("Kh7h2cQd")).toBe("under");
    expect(turn("Kh7h5c2d")).toBe("brick");
  });

  it("reads what the river card did to the turn's board", () => {
    const river = (b: string) => boardClass(b, "river");
    expect(river("Qs8d3c7h2s")).toBe("brick");
    expect(river("Qs8d3c7h6s")).toBe("straight");
    expect(river("Qs8d3c7hQd")).toBe("pair");
    expect(river("Qs8d3c7s2s")).toBe("flush");
    expect(river("Qs8d3c7hKd")).toBe("over");
    expect(river("Qs8d3c7h5d")).toBe("straight"); // 5 with the 7 and the 3
    expect(river("Qs8d3c7hTd")).toBe("straight"); // T with the Q and the 8
  });

  it("puts every card in exactly one class, and none where the board is short or isn't cards", () => {
    for (const c of deck("Qh8h4c")) expect(CARD_ORDER).toContain(boardClass(`Qh8h4c${c}`, "turn"));
    for (const c of deck("Qh8h4c9d")) expect(CARD_ORDER).toContain(boardClass(`Qh8h4c9d${c}`, "river"));
    expect(boardClass("", "flop")).toBeNull();
    expect(boardClass("Qs8d", "flop")).toBeNull();
    expect(boardClass("Qs8d3c", "turn")).toBeNull();
    expect(boardClass("Qs8d3c7h", "river")).toBeNull();
    expect(boardClass("Qs8d3cXx", "turn")).toBeNull();
  });

  it("names each class and says what it means, in the order a card is tried", () => {
    expect(splitClasses("turn").map((c) => c.label)).toEqual(["Completes a flush", "Pairs the board", "Completes a straight", "Overcards", "Undercards", "Bricks"]);
    expect(splitClasses("river").map((c) => c.key)).toEqual([...CARD_ORDER]);
    for (const c of CARD_ORDER) expect(CLASSES[c] && CARD_MEANS[c]).toBeTruthy();
    expect(splitClasses("flop", "suits")).toEqual([
      { key: "rainbow", label: "Rainbow", means: "three suits" },
      { key: "twotone", label: "Two-tone", means: "two cards of one suit" },
      { key: "mono", label: "Monotone", means: "all three of one suit" },
    ]);
    for (const g of TEXTURE_GROUPS) for (const v of Object.keys(g.values)) expect(TEXTURE_MEANS[g.key][v], `${g.key}:${v}`).toBeTruthy();
  });
});

describe("the spot table split by board", () => {
  // flop c-bets on a two-tone and a rainbow flop, turn bets on a flush card, a pairing card and an undercard, and a
  // river bet; a preflop decision and one not graded, neither in any spot
  const mk = () => {
    const tt = Array.from({ length: 12 }, () => hand("Kh7h2c5h3d"));
    const rb = Array.from({ length: 4 }, () => hand("Qs8d3c7d2s"));
    const pr = Array.from({ length: 3 }, () => hand("Kh7h2c7s"));
    const flopOnly = hand("Kh7h2c");
    const hs = [...tt, ...rb, ...pr, flopOnly];
    const ds = [
      ...tt.map((h) => bet(h, "flop")),
      ...rb.map((h, i) => bet(h, "flop", i % 2 ? "check" : "bet 3", i === 0 ? { verdict: "Mistake", evLossBb: 1, past: 0.5 } : {})),
      ...tt.map((h) => bet(h, "turn")),
      ...rb.map((h) => bet(h, "turn", "check")),
      ...pr.map((h) => bet(h, "turn")),
      bet(flopOnly, "turn"), // (its hand keeps no turn card)
      ...rb.map((h) => bet(h, "river")),
      bet(tt[0]!, "preflop", "raise to 2.5", { situation: "RFI" }),
      bet(tt[1]!, "turn", "bet 3", { verdict: "Not graded", why: "x", mix: undefined }),
    ];
    return { hs, ds, byId: new Map(hs.map((h) => [h.id, h])) };
  };

  it("splits each flop, turn and river spot by the flop's texture, each row the table's own over its decisions", () => {
    const { ds, byId } = mk();
    const s = splitSpots(ds, byId, "flop", "suits");
    // (the most decisions first)
    expect(s.spots.map((x) => x.spot.key)).toEqual(["Turn · SRP · IP · checked to", "Flop · SRP · IP · checked to", "River · SRP · IP · checked to"]);
    // the spot's own row is the unsplit table's
    expect(s.spots.map((x) => x.spot)).toEqual(spotTable(ds));
    const flop = s.spots[1]!;
    expect(flop.rows.map((r) => [r.cls.label, r.n])).toEqual([["Rainbow", 4], ["Two-tone", 12]]);
    const tt = flop.rows[1]!;
    expect(tt).toMatchObject({ key: "Flop · SRP · IP · checked to", n: 12, fold: null, ev: 12, avg: 0 });
    expect(tt.aggr).toMatchObject({ n: 12, k: 12, you: 1, mark: "over" });
    expect(tt.aggr!.gto).toBeCloseTo(0.4, 12);
    const rb = flop.rows[0]!;
    expect(rb).toMatchObject({ n: 4, ev: 4, avg: 0.125 });
    expect(rb.aggr).toMatchObject({ k: 2, mark: null }); // (fewer than MIN_MARK: never marked)
    expect(4).toBeLessThan(MIN_MARK);
    // the turn and river spots by their flop: the flop-only hand's turn bet is two-tone too
    expect(s.spots[0]!.rows.map((r) => [r.cls.key, r.n])).toEqual([["rainbow", 4], ["twotone", 16]]);
    expect(s.left).toEqual([]);
  });

  it("splits turn and river spots by the turn card, flop spots left out, and counts what has no turn card", () => {
    const { ds, byId } = mk();
    const s = splitSpots(ds, byId, "turn");
    expect(s.spots.map((x) => x.spot.key)).toEqual(["Turn · SRP · IP · checked to", "River · SRP · IP · checked to"]);
    const turn = s.spots[0]!;
    expect(turn.spot.n).toBe(20);
    // 5h on Kh7h2c: the third heart; 7s: pairs; 7d on Qs8d3c: below the Q, above the 3
    expect(turn.rows.map((r) => [r.cls.label, r.n])).toEqual([["Completes a flush", 12], ["Pairs the board", 3], ["Undercards", 4]]);
    expect(turn.rows.reduce((n, r) => n + r.n, 0) + s.left.reduce((n, l) => n + l.n, 0)).toBe(turn.spot.n);
    expect(s.left).toEqual([{ why: "its hand keeps no turn card", n: 1 }]);
    expect(turn.rows[2]!.passive).toMatchObject({ k: 4, you: 1 });
    expect(turn.rows[2]!.aggr).toMatchObject({ k: 0, you: 0 });
    // a row's decisions are the ones it counts
    for (const r of turn.rows) expect(ds.filter(splitTest(byId, "turn", "hi", r.key, r.cls.key))).toHaveLength(r.n);
    expect(ds.filter(splitTest(byId, "turn", "hi", turn.spot.key, "flush")).every((d) => byId.get(d.handId)!.board.startsWith("Kh7h2c5h"))).toBe(true);
    // a river spot by its turn card
    expect(s.spots[1]!.rows.map((r) => [r.cls.key, r.n])).toEqual([["under", 4]]);
  });

  it("splits river spots by the river card, and nothing else", () => {
    const { ds, byId } = mk();
    const s = splitSpots(ds, byId, "river");
    expect(s.spots).toHaveLength(1);
    expect(s.spots[0]!.rows.map((r) => [r.cls.label, r.n])).toEqual([["Bricks", 4]]);
    expect(s.spots[0]!.rows[0]).toEqual({ ...spotRow("River · SRP · IP · checked to", ds.filter((d) => d.street === "river")), cls: splitClasses("river")[5] });
    expect(splitSpots(ds.filter((d) => d.street !== "river"), byId, "river").spots).toEqual([]);
  });

  it("counts a decision whose hand isn't kept, or keeps no flop, as left out", () => {
    const h = hand("");
    const ds = [bet(h, "flop"), bet({ id: "gone" } as HandRecord, "flop")];
    const s = splitSpots(ds, new Map([[h.id, h]]), "flop");
    expect(s.spots[0]!.spot.n).toBe(2);
    expect(s.spots[0]!.rows).toEqual([]);
    expect(s.left).toEqual([{ why: "its hand keeps no flop", n: 2 }]);
  });
});
