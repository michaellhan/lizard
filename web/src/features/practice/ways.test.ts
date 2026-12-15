// The ways a session puts its decisions to you (ways.ts): the random number's ranges, which must cover 1 to 100 once and
// follow the rule said on screen, and what each option is read back as.
import { describe, expect, it } from "vitest";
import { acted, asksMix, autoWords, closeRule, drawnAt, gradedByWords, isClose, linkedWays, mixRead, mixScoreText, mixSums, mixTally, pointedAt, readShares, readWays, rollAt, rollRanges, rollRead, rollRule, rollTally, scoreMix, waysOf, waysWords, type RollEnd } from "./ways";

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

describe("an answer by frequency", () => {
  const ev = (e: (number | null)[], rough?: number) => MIX.map((a, i) => ({ ...a, ev: e[i]!, ...(i === rough ? { rough: true as const } : {}) }));

  it("takes shares that add to all of it, and nothing else", () => {
    expect(readShares([0.2, 0.3, 0.5], 3)).toEqual([0.2, 0.3, 0.5]);
    expect(readShares([0.33, 0.33, 0.34], 3)!.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    for (const bad of [[0.5, 0.5], [0.5, 0.4, 0], [1.5, -0.5, 0], [NaN, 0.5, 0.5], []]) expect(readShares(bad, 3)).toBeNull();
  });

  it("scores what it has in common with the answer's: 100 the same mix, 0 nothing shared", () => {
    const none = ev([null, null, null]);
    expect(scoreMix([0.15, 0.45, 0.4], none, 0)).toEqual({ score: 100 });
    expect(scoreMix([0, 0, 1], none, 0)).toEqual({ score: 40 });
    expect(scoreMix([0.5, 0.5, 0], none, 0)).toEqual({ score: 60 });
    expect(scoreMix([1, 0], [{ action: "check", freq: 0, ev: null }, { action: "bet", freq: 1, ev: null }], 0)).toEqual({ score: 0 });
    // (frequencies that don't add to 1 are read as shares; none at all scores nothing)
    expect(scoreMix([1, 0, 0], ev([null, null, null]).map((a) => ({ ...a, freq: a.freq / 2 })), 0)).toEqual({ score: 15 });
    expect(scoreMix([1, 0, 0], none.map((a) => ({ ...a, freq: 0 })), 0)).toEqual({});
  });

  it("gives up the EV each action lacks by how often it's taken, only where every action has one", () => {
    const r = scoreMix([0.5, 0.25, 0.25], ev([2, 1, 0]), 0.05);
    expect(r).toMatchObject({ noise: 0.05 });
    expect(r.loss).toBeCloseTo(0.25 * 1 + 0.25 * 2, 12);
    // (the solver's own mix among equal actions gives up nothing)
    expect(scoreMix([0.15, 0.45, 0.4], ev([1, 1.005, 0.999]), 0.05).loss).toBe(0);
    expect(scoreMix([0, 0, 1], ev([2, null, 0]), 0)).toEqual({ score: 40 });
    expect(scoreMix([1, 0, 0], ev([2, 1, 0], 0), 0)).toHaveProperty("rough", true);
    expect(scoreMix([0, 1, 0], ev([2, 1, 0], 0), 0)).not.toHaveProperty("rough");
  });

  it("draws the move from your mix, never from the answer's", () => {
    for (let n = 1; n <= 100; n++) {
      expect(drawnAt([0, 1, 0], MIX, { n, to: "high" })).toBe(1);
      expect(drawnAt([0.5, 0, 0.5], MIX, { n, to: "high" })).toBe(n <= 50 ? 2 : 0);
    }
  });

  it("says what was given, what it scored and against what, and a chart's is called no solve", () => {
    const d = { answered: { f: [0.25, 0.75, 0], n: 12, score: 60 }, mix: ev([null, null, null]), chose: "call", pot: 3, provenance: { source: "charts" as const } };
    expect(mixRead(d, label)).toEqual({
      yours: "Your mix: raise 2.5 25%, call 75%.",
      score: "It scores 60 of 100 against the mix of the chart (not a solve).",
      ev: "No EV for this mix: the answer has none here.",
      drawn: "The hand went on with call, drawn from your mix by the number 12.",
    });
    const solved = { ...d, answered: { ...d.answered, loss: 0.3, noise: 0.05 }, provenance: { source: "live" as const } };
    expect(mixRead(solved, label)!.ev).toBe("Your mix gives up 0.30bb on average (10.0% of the pot) against the best action.");
    expect(mixRead({ ...solved, answered: { ...solved.answered, noise: 0.5 } }, label)!.ev).toContain("within what this answer can tell apart (0.50bb)");
    expect(mixRead({ ...solved, answered: { ...solved.answered, loss: 0 } }, label)!.ev).toBe("Your mix gives up no EV.");
    expect(mixRead({ ...d, answered: { f: [1, 0, 0], n: 1 } }, label)).toMatchObject({ score: "Not scored." });
    expect(mixRead({ ...d, answered: undefined }, label)).toBeNull();
  });

  it("keeps a chart's scores apart from a solve's", () => {
    const at = (source: "charts" | "live" | "library", score: number, loss?: number) => ({ answered: { f: [1], n: 1, score, ...(loss === undefined ? {} : { loss }) }, pot: 10, provenance: { source } });
    let t = mixTally(undefined, at("charts", 40));
    t = mixTally(t, at("live", 80, 0.5));
    t = mixTally(t, at("library", 90));
    expect(mixTally(t, { answered: { f: [1], n: 1 }, pot: 1 })).toBe(t);
    const { solved, unsolved } = mixSums(t);
    expect(solved).toEqual({ n: 2, score: 170, ne: 1, loss: 0.5, lossPct: 5 });
    expect(unsolved).toMatchObject({ n: 1, score: 40, ne: 0 });
    expect(mixScoreText(solved!)).toBe("85 of 100 over 2");
    expect(mixSums(undefined)).toEqual({ solved: null, unsolved: null });
  });
});

describe("only close decisions", () => {
  const evs = (...ev: (number | null)[]) => ev.map((e, i) => ({ action: `a${i}`, freq: i ? 0 : 1, ev: e }));
  it("are those whose two best EVs are within the share of the pot asked for, whatever the mix", () => {
    // (10 bb in the pot: 2% is 0.2 bb)
    expect(isClose(evs(1, 1.2, -4), 10, 2)).toBe(true);
    expect(isClose(evs(1, 1.21, -4), 10, 2)).toBe(false);
    expect(isClose(evs(1, 1.21, -4), 10, 5)).toBe(true);
    expect(isClose(evs(-3, -3.05), 10, 1)).toBe(true);
    expect(isClose(evs(1), 10, 5)).toBe(false);
  });

  it("go by frequency where an action has no EV", () => {
    const mix = (...f: number[]) => f.map((freq, i) => ({ action: `a${i}`, freq, ev: null }));
    expect(isClose(mix(0.8, 0.2, 0), 10, 1)).toBe(true);
    expect(isClose(mix(0.81, 0.19), 10, 5)).toBe(false);
    expect(isClose(mix(1), 10, 5)).toBe(false);
    expect(isClose([{ action: "fold", freq: 0.75, ev: 0 }, { action: "call", freq: 0.25, ev: null }], 10, 1)).toBe(true);
  });

  it("say their rule and what was played for you", () => {
    expect(closeRule(2)).toMatch(/within 2% of the pot of each other, or, where the answer has no EVs \(the charts\), when its second most played action is played 20% of the time or more/);
    expect(autoWords(1, 0)).toBe("1 decision played for you as not close");
    expect(autoWords(12, 3)).toBe("12 decisions played for you as not close, 3 whole hands among them");
    expect(acted({ decisions: [{ auto: true }] })).toBe(false);
    expect(acted({ decisions: [{ auto: true }, {}] })).toBe(true);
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
    expect(readWays({ answer: "freq" })).toEqual({ answer: "freq" });
    expect(readWays({ answer: "essay" })).toBeNull();
    expect(waysWords({ answer: "freq" })).toEqual(["answering by frequency"]);
    expect(readWays({ clock: 15 })).toEqual({ clock: 15 });
    expect(readWays({ clock: 12 })).toBeNull();
    expect(readWays({ clock: "15" })).toBeNull();
    expect(linkedWays(new URLSearchParams("clock=7&rng=low&play=full"))).toEqual({ rng: "low", clock: 7 });
    expect(waysWords({ clock: 25 })).toEqual(["25 s a decision"]);
    expect(readWays({ close: 2 })).toEqual({ close: 2 });
    expect([readWays({ close: 3 }), readWays({ close: "2" }), readWays({ close: true })]).toEqual([null, null, null]);
    expect(linkedWays(new URLSearchParams("close=5"))).toEqual({ close: 5 });
    expect(waysWords({ close: 2 })).toEqual(["close decisions only (within 2% of the pot)"]);
    expect([asksMix({ answer: "freq" }, 1), asksMix({ answer: "freq" }, 2), asksMix({}, 1)]).toEqual([true, false, false]);
  });
});
