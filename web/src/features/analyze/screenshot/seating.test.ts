import { describe, expect, it } from "vitest";
import type { Box } from "./glyph";
import { readPot, type OcrLine } from "./numbers";
import { assign, offLine, seating, type SeatingInput } from "./seating";

type Ground = NonNullable<OcrLine["ground"]>;
const PLATE: Ground = { r: 30, g: 30, b: 34, x0: 0, x1: 120 };
const FELT: Ground = { r: 20, g: 90, b: 60, x0: 0, x1: 900 };
/** A line of text centred on (x, y), 9px a letter. */
function line(text: string, x: number, y: number, ground = PLATE, contrast = 200): OcrLine {
  const w = 9 * text.length;
  let at = x - w / 2;
  const words = text.split(" ").map((t) => {
    const b = { x: at, y: y - 7, w: 9 * t.length, h: 14 };
    at += 9 * (t.length + 1);
    return { text: t, conf: 95, box: b };
  });
  return { text, conf: 95, box: { x: x - w / 2, y: y - 7, w, h: 14 }, words, ground, contrast };
}
/** A seat's plate: a name over a stack. */
const plate = (name: string, stack: string, x: number, y: number, contrast = 200) => [line(name, x, y - 9, PLATE, contrast), line(stack, x, y + 9, PLATE, contrast)];
// four seats round a table whose middle is (400, 250): you at the foot, then clockwise left, top, right
const AT = { me: [400, 440], left: [100, 250], top: [400, 60], right: [700, 250] } as const;
const BOARD: Box = { x: 300, y: 220, w: 200, h: 60 };
const HERO: Box = { x: 365, y: 360, w: 70, h: 50 };
const seats = (dim: Partial<Record<keyof typeof AT, number>> = {}) => [
  ...plate("Hero", "$98.50", ...AT.me),
  ...plate("Moose", "$120", ...AT.left, dim.left),
  ...plate("Lumen", "$45", ...AT.top, dim.top),
  ...plate("Orca", "$200", ...AT.right, dim.right),
];
const run = (lines: OcrLine[], over: Partial<SeatingInput> = {}) => seating({ lines, skip: [], board: BOARD, pot: null, hero: HERO, shown: [], shapes: [], ...over });
const by = (r: ReturnType<typeof run>, stack: number) => r.seats.find((s) => s.stack.amount.value === stack)!;

describe("stacks and bets", () => {
  it("an amount under a name is a stack; one on the felt is a bet, the seat's it lies in front of", () => {
    const r = run([...seats(), line("$6", 230, 250, FELT), line("$2.50", 400, 330, FELT)]);
    expect(r.seats).toHaveLength(4);
    expect(by(r, 120).bet?.amount.value).toBe(6);
    expect(by(r, 98.5).bet?.amount.value).toBe(2.5);
    expect(by(r, 45).bet).toBeNull();
    expect(r.loose).toEqual([]);
  });
  it("gives each seat at most one bet", () => {
    const r = run([...seats(), line("$6", 230, 250, FELT), line("$18", 260, 268, FELT)]);
    expect(r.seats.filter((s) => s.bet)).toHaveLength(2 - r.loose.length);
    expect(r.seats.filter((s) => s.bet?.amount.value === 6)).toHaveLength(1);
  });
  it("leaves out what was read as something else", () => {
    const pot = line("Pot: $12", 400, 200, FELT);
    expect(readPot([pot])?.value.value).toBe(12);
    const r = run([...seats(), pot], { skip: [pot] });
    expect(r.seats.every((s) => !s.bet)).toBe(true);
    expect(r.loose).toEqual([]);
  });
  it("a lone figure with no sign, where the table's amounts have one, is no bet", () => {
    expect(run([...seats(), line("7", 230, 250, FELT)]).seats.every((s) => !s.bet)).toBe(true);
  });
  it("an all-in in the stack's place is a seat with nothing left", () => {
    const r = run([...seats().slice(0, 6), line("Orca", 700, 241), line("All-in", 700, 259), line("$200", 560, 250, FELT)]);
    const s = r.seats.find((x) => x.stack.allIn)!;
    expect(s.stack.amount.value).toBe(0);
    expect(s.bet?.amount.value).toBe(200);
  });
});

describe("a seat whose stack wasn't read", () => {
  const rest = () => seats().slice(0, 6);
  it("keeps its place where its name or its action was read: left out, everyone's position would shift", () => {
    for (const l of [line("Orca", 700, 241), line("Fold", 700, 222, FELT)]) {
      const r = run([...rest(), l]);
      expect(r.seats).toHaveLength(4);
      const s = r.seats.find((x) => x.stack.unread)!;
      expect(s.stack).toMatchObject({ conf: 0, allIn: false });
      expect(s.plate.x).toBeGreaterThan(600);
      expect(s.label?.kind ?? null).toBe(l.text === "Fold" ? "fold" : null);
    }
  });
  it("isn't made of your buttons, an empty seat, the table's name or a word in the middle", () => {
    for (const ls of [
      [line("Fold", 480, 520), line("Call $6", 590, 520), line("Raise $18", 710, 520)],
      [line("Check", 400, 520), line("Bet $6", 520, 520)],
      [line("Empty", 700, 250)],
      [line("Table Kestrel", 780, 20, FELT)],
      [line("Lizard", 460, 250, FELT)],
    ])
      expect(run([...rest(), ...ls]).seats.filter((s) => s.stack.unread), ls[0]!.text).toEqual([]);
  });
});

describe("an amount cut in two", () => {
  it("is put together, and is to check", () => {
    const r = run([...seats().slice(0, 7), line("$99.", 690, 259), line("50", 722, 259)]);
    expect(r.seats).toHaveLength(4);
    expect(by(r, 99.5).stack.conf).toBeLessThan(0.6);
  });
});

describe("labels and buttons", () => {
  it("takes an action on the plate, or on a tag at its edge, as that seat's", () => {
    const r = run([...seats(), line("Raise", 100, 222, FELT), line("Fold", 700, 278)]);
    expect(by(r, 120).label?.kind).toBe("raise");
    expect(by(r, 200).label?.kind).toBe("fold");
    expect(by(r, 98.5).label).toBeNull();
    expect(r.buttons).toBeNull();
  });
  it("two or more action words in a row below every seat are your buttons, not labels", () => {
    const r = run([...seats(), line("Fold", 480, 520), line("Call $6", 590, 520), line("Raise $18", 710, 520)]);
    expect(r.buttons).toMatchObject({ check: false, call: { value: 6 } });
    expect(r.seats.every((s) => !s.label)).toBe(true);
    expect(run([...seats(), line("Check", 590, 520), line("Bet $6", 710, 520)]).buttons).toMatchObject({ check: true, call: null });
  });
});

describe("who is still in", () => {
  it("isn't said where nothing shows it, but for you", () => {
    const r = run(seats());
    expect(r.seats.map((s) => s.in).sort()).toEqual([null, null, null, true].sort());
    expect(by(r, 98.5).in).toBe(true);
  });
  it("goes by a fold or another action printed at the seat", () => {
    const r = run([...seats(), line("Fold", 700, 278), line("Call", 100, 278)]);
    expect([by(r, 200).in, by(r, 120).in]).toEqual([false, true]);
    expect(by(r, 200).inWhy).toMatch(/fold printed/);
  });
  it("goes by a plate dimmed beside brighter ones", () => {
    const r = run(seats({ top: 70, right: 75 }));
    expect([by(r, 45).in, by(r, 200).in, by(r, 120).in]).toEqual([false, false, true]);
    expect(by(r, 45).inConf).toBeLessThan(0.9);
  });
  it("of dimmed plates over two grounds, both are dimmed", () => {
    const r = run(seats({ left: 100, top: 100, right: 50 }));
    expect([by(r, 120).in, by(r, 45).in, by(r, 200).in]).toEqual([false, false, false]);
  });
  it("doesn't take for card backs what is at the dimmed seats as much as at the others", () => {
    const at = (x: number, y: number) => ({ x: x - 20, y: y + 22, w: 44, h: 30, fill: 0.95 });
    const all = run(seats({ left: 70, top: 70 }), { shapes: [at(100, 250), at(400, 60), at(700, 250)] as never });
    expect([by(all, 120).in, by(all, 45).in, by(all, 200).in]).toEqual([false, false, true]);
    const one = run(seats(), { shapes: [at(700, 250)] as never });
    expect([by(one, 120).in, by(one, 45).in, by(one, 200).in]).toEqual([false, false, true]);
    expect(by(one, 200).inWhy).toMatch(/card backs/);
  });
  it("goes by another hand face up", () => {
    const r = run(seats(), { shown: [{ x: 60, y: 180, w: 70, h: 50 }] });
    expect(by(r, 120)).toMatchObject({ in: true, inWhy: "cards shown" });
  });
});

describe("amounts to seats", () => {
  it("assign takes the cheapest way overall, not the first come", () => {
    // the first could take either; the second only the one the first likes best
    expect(assign([[1, 2], [1.5, 50]], 10)).toEqual([1, 0]);
    expect(assign([[50, 60]], 10)).toEqual([-1]);
  });
  it("offLine is least on the way from the seat to the middle", () => {
    const seat = { x: 0, y: 0 }, middle = { x: 100, y: 0 };
    expect(offLine({ x: 30, y: 0 }, seat, middle)).toBeLessThan(offLine({ x: 30, y: 30 }, seat, middle));
    expect(offLine({ x: 30, y: 0 }, seat, middle)).toBeLessThan(offLine({ x: 70, y: 0 }, seat, middle));
  });
});
