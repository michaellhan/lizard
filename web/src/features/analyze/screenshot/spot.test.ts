import { describe, expect, it } from "vitest";
import { fromSearch } from "@/features/study/studyState";
import type { FoundCard } from "./cards";
import type { ActionKind, PotRead } from "./numbers";
import type { Reading, TableSeat } from "./read";
import { bettingOf, draftOf, reworked, spotOf, valuesOf, withPlay, type Values } from "./spot";

const card = (code: string, x: number, y: number, conf = 0.9): FoundCard => ({ code, box: { x, y, w: 40, h: 56 }, faceH: 56, conf, rankConf: conf, suitConf: conf, suitBy: "colour" });
const BOX = { x: 0, y: 0, w: 1, h: 1 };
interface Extra {
  bet?: number;
  in?: boolean;
  says?: ActionKind;
}
const seat = (pos: string, value: number, hero = false, conf = 0.9, x: Extra = {}): TableSeat => ({
  stack: { amount: { value, unit: "money" }, allIn: false, conf, box: BOX, from: String(value) },
  pos,
  hero,
  dealer: pos === "BTN",
  bet: x.bet ? { amount: { value: x.bet, unit: "money" }, conf: 0.9, box: BOX, from: String(x.bet) } : null,
  label: x.says ? { kind: x.says, amount: null, conf: 0.9, box: BOX, from: x.says } : null,
  in: x.in ?? null,
  inConf: x.in === undefined ? 0 : 0.9,
  inWhy: "",
});

function reading(over: Partial<Reading> = {}): Reading {
  const hero = [card("9d", 380, 480), card("Jc", 400, 480)];
  const board = [card("Kh", 300, 270), card("5h", 345, 270), card("6h", 390, 270)];
  return {
    width: 800,
    height: 600,
    cards: [...hero, ...board],
    groups: { board, hands: [hero], loose: [], boardGap: false },
    hero: { cards: hero, conf: 0.9 },
    fourColour: false,
    dealer: { x: 0, y: 0, r: 10, conf: 0.9 },
    blinds: { value: { sb: 1, bb: 2 }, conf: 0.9, from: "NL 1/2" },
    pot: { value: { value: 11, unit: "money" }, conf: 0.9, from: "Pot: 11", kind: "pot", box: { x: 0, y: 0, w: 1, h: 1 } },
    pots: [],
    buttons: null,
    unit: "money",
    currency: "",
    layout: {
      seats: [seat("CO", 180, true), seat("BTN", 300), seat("SB", 150), seat("BB", 260), seat("UTG", 400), seat("HJ", 90)],
      middle: { x: 400, y: 300 },
      hero: 0,
      dealer: 1,
    },
    lines: [],
    notes: [],
    ...over,
  };
}

const pot = (value: number, kind: PotRead["kind"] = "total"): PotRead => ({ value: { value, unit: "money" }, conf: 0.9, from: `${kind} ${value}`, kind, box: BOX });
const DEFAULT = reading();
/** The same table with its betting shown: the cutoff opened to 5 (2.5bb), the big blind called, then bet 4 into 11. */
const bet = (over: Partial<Reading> = {}): Reading => {
  const out = { in: false };
  return reading({
    pot: pot(15),
    pots: [pot(15)],
    layout: { ...DEFAULT.layout!, seats: [seat("CO", 180, true), seat("BTN", 300, false, 0.9, out), seat("SB", 150, false, 0.9, out), seat("BB", 260, false, 0.9, { bet: 4, in: true, says: "bet" }), seat("UTG", 400, false, 0.9, out), seat("HJ", 90, false, 0.9, out)] },
    ...over,
  });
};

describe("draftOf", () => {
  it("prefills what was read, each field marked", () => {
    const d = draftOf(reading());
    expect(d.players).toEqual({ value: 6, mark: "read" });
    expect(d.heroPos).toEqual({ value: "CO", mark: "read" });
    expect(d.hero).toEqual({ value: "9dJc", mark: "read" });
    expect(d.board).toEqual({ value: "Kh5h6h", mark: "read" });
    expect(d.bb).toEqual({ value: "2", mark: "read" });
    // yours (90bb left) and what the likeliest line has you put in before (2.5bb): worked out, so always to check
    expect(d.stack).toEqual({ value: "92.5", mark: "check" });
    // your own line, should none that fits be the one: a default, you open
    expect(d.line).toEqual({ value: "srp", mark: "guess" });
    expect(d.opener.value).toBe("CO");
    expect(d.caller.value).toBe("BB");
    expect(d.street).toEqual({ value: "flop", mark: "read" });
  });
  const river = [card("Kh", 300, 270), card("5h", 345, 270), card("6h", 390, 270), card("2c", 435, 270), card("9s", 480, 270)];
  it("a turn or river board opens on that street, with the line that got there", () => {
    const d = draftOf(reading({ groups: { board: river, hands: [], loose: [], boardGap: false } }));
    expect(d.board.value).toBe("Kh5h6h2c9s");
    expect(d.street).toEqual({ value: "river", mark: "read" });
    expect(d.play.value).toBe(0);
  });
  it("with no line worked out, a turn or river board opens on the flop, a default rather than a reading", () => {
    const d = draftOf(reading({ blinds: null, groups: { board: river, hands: [], loose: [], boardGap: false } }));
    expect(d.street).toEqual({ value: "flop", mark: "guess" });
    expect(d.play).toEqual({ value: -1, mark: "guess" });
    expect(d.betting.why).toMatch(/blinds weren't read/);
  });
  it("marks a board with an unread card in it to check", () => {
    expect(draftOf(reading({ groups: { ...reading().groups, boardGap: true } })).board.mark).toBe("check");
  });
  it("marks a card read without much confidence to check", () => {
    const hero = [card("9d", 380, 480, 0.4), card("Jc", 400, 480)];
    expect(draftOf(reading({ hero: { cards: hero, conf: 0.4 } })).hero.mark).toBe("check");
  });
  it("falls back to defaults marked not read where nothing was", () => {
    const d = draftOf(reading({ cards: [], groups: { board: [], hands: [], loose: [], boardGap: false }, hero: null, dealer: null, blinds: null, pot: null, layout: null }));
    expect(d.players).toEqual({ value: 6, mark: "guess" });
    expect(d.hero).toEqual({ value: "", mark: "guess" });
    expect(d.board.mark).toBe("guess");
    expect(d.stack).toEqual({ value: "100", mark: "guess" });
    expect(d.line.value).toBe("none");
    expect(d.street.value).toBe("preflop");
  });
  it("needs the blinds to turn money into big blinds, unless the room shows big blinds", () => {
    expect(draftOf(reading({ blinds: null })).stack.mark).toBe("guess");
    const bb = reading({ blinds: null, unit: "bb" });
    expect(draftOf(bb).stack.value).toBe("182.5");
  });
  it("starts with the likeliest line of play, marked by its least sure action", () => {
    const d = draftOf(bet());
    const [line] = d.betting.candidates;
    expect(line!.lines.flop).toEqual([{ pos: "BB", action: "bet", to: 2, basis: "read" }]);
    expect(line!.lines.preflop.map((m) => `${m.pos} ${m.action}${m.to ?? ""} ${m.basis}`)).toEqual(["UTG fold worked", "HJ fold worked", "CO raise2.5 worked", "BTN fold worked", "SB fold worked", "BB call worked"]);
    expect(d.play).toEqual({ value: 0, mark: "check" });
    // (what you have left, and the 2.5bb you put in before the flop)
    expect(d.stack.value).toBe("92.5");
  });
});

describe("bettingOf", () => {
  it("says why no line was worked out", () => {
    expect(bettingOf(reading({ layout: null })).why).toMatch(/stacks weren't read/);
    expect(bettingOf(reading({ blinds: null })).why).toMatch(/blinds weren't read/);
    expect(bettingOf(reading({ cards: [], groups: { board: [], hands: [], loose: [], boardGap: false } })).why).toMatch(/no cards were read/);
    expect(bettingOf(reading(), { players: 5 }).why).toMatch(/set to 5 players and 6 were read/);
    expect(bettingOf(reading(), { cards: -1 }).why).toMatch(/board/);
  });
  it("needs the dealer button or your seat to say who is where", () => {
    const nobody = reading();
    nobody.layout!.seats = nobody.layout!.seats.map((s) => ({ ...s, pos: null }));
    expect(bettingOf(nobody).why).toMatch(/dealer button wasn't found/);
    expect(bettingOf(nobody, { heroPos: "CO" }).candidates.length).toBeGreaterThan(0);
  });
});

describe("the form after a change", () => {
  it("works the lines out again at another seat, from the same chips", () => {
    const v = reworked({ ...valuesOf(draftOf(bet())), heroPos: "BTN" }, bet(), false);
    expect(v.play).toBe(0);
    // (every seat moves one round: the one that bet is under the gun now)
    expect(v.betting.candidates[0]!.lines.flop.map((m) => `${m.pos} ${m.action}`)).toContain("UTG bet");
  });
  it("keeps a stack you set, and a line you set", () => {
    const own = { ...valuesOf(draftOf(bet())), stack: "77" };
    expect(reworked({ ...own, heroPos: "BTN" }, bet(), true).stack).toBe("77");
    expect(reworked({ ...own, play: -1, heroPos: "BTN" }, bet(), true).play).toBe(-1);
  });
  it("has no line at another number of players than were read, and the form's own takes its place", () => {
    const v = reworked({ ...valuesOf(draftOf(bet())), players: 5 }, bet(), false);
    expect(v.play).toBe(-1);
    expect(v.betting.why).toMatch(/5 players and 6/);
  });
  it("choosing a line sets its street and its stack, unless you set the stack", () => {
    const v = { ...valuesOf(draftOf(bet())), street: "preflop" as const, stack: "50" };
    expect(withPlay(v, 0, false)).toMatchObject({ play: 0, street: "flop", stack: "92.5" });
    expect(withPlay(v, 0, true)).toMatchObject({ play: 0, street: "flop", stack: "50" });
    expect(withPlay(v, -1, false)).toMatchObject({ play: -1, stack: "50" });
  });
});

describe("spotOf with a line the chips fit", () => {
  const base = (r = bet()): Values => valuesOf(draftOf(r));
  const said = (h: { pos: string; action: string; to?: number }[]) => h.map((a) => `${a.pos}:${a.action}${a.to ?? ""}`);
  it("opens Study on the decision the picture shows, the line before it whole", () => {
    const { spot, problems, notes } = spotOf(base());
    expect(problems).toEqual([]);
    const h = fromSearch(spot!.study.slice("/study?".length))!;
    expect(said(h.preflop)).toEqual(["UTG:fold", "HJ:fold", "CO:raise2.5", "BTN:fold", "SB:fold", "BB:call"]);
    expect(said(h.flop)).toEqual(["BB:bet2"]);
    expect(h).toMatchObject({ stack: 92.5, board: "Kh5h6h" });
    // (the big blind started with more than you: its own stack goes along)
    expect(h.setup?.stacks).toEqual({ BB: 134.5 });
    expect(notes).toEqual([]);
  });
  it("one stack for everyone once you set it", () => {
    const { spot } = spotOf({ ...base(), stack: "100" });
    expect(spot!.hand.stack).toBe(100);
    expect(spot!.hand.setup).toBeUndefined();
  });
  it("opens at the start of an earlier street, and says so", () => {
    const { spot, notes } = spotOf({ ...base(), street: "preflop" });
    expect(spot!.hand.preflop).toEqual([]);
    expect(spot!.hand.board).toBe("");
    expect(notes.join(" ")).toMatch(/first decision before the flop.*Kh 5h 6h come later/);
  });
  it("says what's wrong: a street past the picture's, a stack the line can't fit", () => {
    expect(spotOf({ ...base(), board: "Kh5h6h2c", street: "turn" }).problems.join(" ")).toMatch(/stops on the flop/);
    expect(spotOf({ ...base(), stack: "1.5" }).problems.join(" ")).toMatch(/at least 2(\.5)?bb/);
  });
  it("takes an ante and a straddle along, the big blind's ante shared out", () => {
    const blinds = (x: object) => ({ value: { sb: 1, bb: 2, ...x }, conf: 0.9, from: "" });
    expect(spotOf(base(bet({ blinds: blinds({ ante: 0.2 }), pot: pot(16.2), pots: [pot(16.2)] }))).spot!.hand.setup).toMatchObject({ ante: 0.1 });
    const bb = spotOf(base(bet({ blinds: blinds({ bbAnte: 2 }), pot: pot(17), pots: [pot(17)] })));
    expect(bb.spot!.hand.setup!.ante).toBeCloseTo(1 / 6, 3);
    expect(bb.notes.join(" ")).toMatch(/big blind's ante of 1bb is put in as 0\.1667bb a seat/);
  });
  it("says where Study's small blind isn't the table's", () => {
    // (7.5 each and the dead 1, and the bet of 4)
    const v = base(bet({ blinds: { value: { sb: 1, bb: 3 }, conf: 0.9, from: "" }, pot: pot(20), pots: [pot(20)] }));
    expect(v.play).toBe(0);
    expect(spotOf(v).notes.join(" ")).toMatch(/small blind of 0\.5bb, and this table's is 0\.33bb/);
  });
});

describe("spotOf with the form's own line", () => {
  const base = (): Values => ({ ...valuesOf(draftOf(reading())), play: -1, stack: "90" });
  it("makes Study's link: the line in seat order, the board, your cards", () => {
    const { spot, problems } = spotOf(base());
    expect(problems).toEqual([]);
    expect(spot!.study.startsWith("/study?")).toBe(true);
    expect(spot!.study).toContain("hand=9dJc");
    expect(spot!.solve.startsWith("/solve?")).toBe(true);
    const h = fromSearch(spot!.study.slice("/study?".length))!;
    expect(h).toMatchObject({ players: 6, stack: 90, board: "Kh5h6h", flop: [], turn: [], river: [] });
    expect(h.preflop.map((a) => `${a.pos}:${a.action}${a.to ?? ""}`)).toEqual(["UTG:fold", "HJ:fold", "CO:raise2.5", "BTN:fold", "SB:fold", "BB:call"]);
  });
  it("a 3-bet pot: the 3-bettor raises and the opener calls", () => {
    const { spot } = spotOf({ ...base(), line: "3bet", opener: "CO", caller: "BTN", threeBet: "7.5" });
    expect(spot!.hand.preflop.filter((a) => a.action !== "fold").map((a) => `${a.pos}:${a.action}${a.to ?? ""}`)).toEqual(["CO:raise2.5", "BTN:raise7.5", "CO:call"]);
  });
  it("on the river the flop and turn check through, said so", () => {
    const { spot, notes } = spotOf({ ...base(), board: "Kh5h6h2c9s", street: "river" });
    expect(spot!.hand.flop.map((a) => `${a.pos}:${a.action}`)).toEqual(["BB:check", "CO:check"]);
    expect(spot!.hand.turn).toHaveLength(2);
    expect(notes.join(" ")).toMatch(/checked through/);
  });
  it("opens on an earlier street than the board, the rest dealt later", () => {
    const { spot, notes } = spotOf({ ...base(), board: "Kh5h6h2c" });
    expect(spot!.hand.board).toBe("Kh5h6h");
    expect(notes.join(" ")).toMatch(/2c comes later/);
  });
  it("preflop with no line opens Study's first decision", () => {
    const { spot } = spotOf({ ...base(), board: "", street: "preflop", line: "none" });
    expect(spot!.hand.preflop).toEqual([]);
    expect(spot!.hand.board).toBe("");
  });
  it("says what's wrong", () => {
    const p = (v: Partial<Values>) => spotOf({ ...base(), ...v }).problems.join(" | ");
    expect(p({ hero: "9d" })).toMatch(/your cards/);
    expect(p({ hero: "9d9d" })).toMatch(/your cards/);
    expect(p({ board: "Kh5h" })).toMatch(/the board/);
    expect(p({ hero: "Kh9d" })).toMatch(/both yours and on the board/);
    expect(p({ stack: "0" })).toMatch(/the stack/);
    expect(p({ street: "turn" })).toMatch(/the turn needs 4/);
    expect(p({ opener: "BB", caller: "CO" })).toMatch(/acts after the opener/);
    expect(p({ open: "500" })).toMatch(/the open/);
    expect(p({ line: "none" })).toMatch(/opens preflop/);
    expect(spotOf({ ...base(), hero: "" }).spot).toBeNull();
  });
  it("notes when your seat isn't in the pot", () => {
    expect(spotOf({ ...base(), heroPos: "UTG" }).notes.join(" ")).toMatch(/isn't one of the two in the pot/);
  });
});
