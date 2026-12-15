// The ways a session puts its decisions to you (ways.ts): the random number's ranges, which must cover 1 to 100 once and
// follow the rule said on screen, and what each option is read back as.
import { describe, expect, it } from "vitest";
import { gradedByWords, pointedAt, readWays, rollAt, rollRanges, rollRead, rollRule, rollTally, waysOf, waysWords, type RollEnd } from "./ways";

// (in an answer's own order, the raise first, as the charts list them)
const MIX = [
  { action: "raise 2.5", freq: 0.15, amount: 2.5 },
  { action: "call", freq: 0.45 },
  { action: "fold", freq: 0.4 },
];
const label = (a: { action: string }) => a.action;

describe("the random number", () => {
  it("is 1 to 100, the same for the same decision and another at the next", () => {
    const seen = new Set<number>();
    for (let seed = 0; seed < 4000; seed++) {
      const n = rollAt({ seed, decisions: [] });
      expect(Number.isInteger(n) && n >= 1 && n <= 100).toBe(true);
      seen.add(n);
    }
    expect(seen.size).toBe(100);
    const hand = { seed: 77, decisions: [1, 2] };
    expect(rollAt(hand)).toBe(rollAt({ seed: 77, decisions: ["x", "y"] }));
    const along = Array.from({ length: 12 }, (_, k) => rollAt({ seed: 77, decisions: Array.from({ length: k }) }));
    expect(new Set(along).size).toBeGreaterThan(8);
  });

  it("is even enough over hands: each tenth comes up about a tenth of the time", () => {
    const tenths = Array.from({ length: 10 }, () => 0);
    for (let seed = 1; seed <= 20000; seed++) tenths[Math.floor((rollAt({ seed, decisions: [null] }) - 1) / 10)]! += 1;
    for (const n of tenths) expect(Math.abs(n / 20000 - 0.1)).toBeLessThan(0.01);
  });

  it("lays the actions from the most passive at 1, or at 100 where low is aggressive, each as long as it's played", () => {
    expect(rollRanges(MIX, "high")).toEqual([
      { i: 2, from: 1, to: 40 },
      { i: 1, from: 41, to: 85 },
      { i: 0, from: 86, to: 100 },
    ]);
    expect(rollRanges(MIX, "low")).toEqual([
      { i: 0, from: 1, to: 15 },
      { i: 1, from: 16, to: 60 },
      { i: 2, from: 61, to: 100 },
    ]);
  });

  it("covers every number once whatever the mix, and gives none to what's hardly played", () => {
    const mixes = [
      [0.333, 0.333, 0.334],
      [0.0001, 0.9999, 0],
      [0.005, 0.2, 0.795],
      // (a mix that doesn't quite add to 1, as a rounded answer's doesn't)
      [0.3, 0.3, 0.39],
    ];
    for (const f of mixes)
      for (const to of ["high", "low"] as RollEnd[]) {
        const r = rollRanges(MIX.map((a, i) => ({ ...a, freq: f[i]! })), to);
        expect(r[0]!.from).toBe(1);
        expect(r.at(-1)!.to).toBe(100);
        r.slice(1).forEach((x, i) => expect(x.from).toBe(r[i]!.to + 1));
        for (const x of r) expect(Math.abs((x.to - x.from + 1) / 100 - f[x.i]! / f.reduce((a, b) => a + b, 0))).toBeLessThanOrEqual(0.0101);
      }
    expect(rollRanges(MIX.map((a) => ({ ...a, freq: 0 })), "high")).toEqual([]);
    expect(pointedAt([], { n: 5, to: "high" })).toBe(-1);
  });

  it("says where it pointed, whether you took that, and that a chart is no solve", () => {
    const d = { roll: { n: 63, to: "high" as const }, mix: MIX, chose: "call", provenance: { source: "charts" as const } };
    const r = rollRead(d, label)!;
    expect(r).toMatchObject({ i: 1, hit: true });
    expect(r.says).toBe("Your number was 63 (high is the more aggressive). The chart (not a solve) gives fold 1–40, call 41–85, raise 2.5 86–100, so it pointed to call, which you took.");
    expect(rollRead({ ...d, chose: "fold" }, label)!.says).toMatch(/pointed to call; you took fold\.$/);
    expect(rollRead({ ...d, provenance: { source: "live" } }, label)!.says).toContain("The solver gives fold");
    expect(rollRead({ ...d, roll: undefined }, label)).toBeNull();
    expect(gradedByWords({ byEv: true })).toContain("by EV, not by the number");
    expect(gradedByWords({ byEv: false })).toContain("by the mix");
    expect(rollRule("low")).toMatch(/^Low numbers are the more aggressive/);
  });

  it("counts the decisions that had one and those played by it", () => {
    const d = { roll: { n: 10, to: "high" as const }, mix: MIX, chose: "fold" };
    const one = rollTally(undefined, d);
    expect(one).toEqual({ n: 1, hit: 1 });
    expect(rollTally(one, { ...d, chose: "call" })).toEqual({ n: 2, hit: 1 });
    expect(rollTally(one, { ...d, roll: undefined })).toBe(one);
  });
});

describe("a setup's ways", () => {
  it("are read back as the form offers them, left out where off, and refused where they're nothing it does", () => {
    expect(readWays({ rng: "low", other: 1 })).toEqual({ rng: "low" });
    expect(readWays({})).toEqual({});
    expect(readWays({ rng: null })).toEqual({});
    expect(readWays({ rng: "sideways" })).toBeNull();
    expect(waysOf({ rng: undefined })).toEqual({});
    expect(waysWords({ rng: "high" })).toEqual(["random number (high is aggressive)"]);
    expect(waysWords({})).toEqual([]);
  });
});
