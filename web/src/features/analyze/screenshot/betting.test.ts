// @vitest-environment node
// The betting read off the committed synthetic tables (fixtures/betting/, drawn by scripts/screenshot/make-fixtures.mjs
// betting in styles the reader was tuned on: a check that it still reads them, not a measure of how well it reads). The
// pixels are read here; the text is what the app's OCR read of these pictures in Chromium, kept in lines.json.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NEED, noLines, simulate, STREETS, type Lines, type Street } from "@/poker/table";
import { chipsOf, linesFor, type Candidate, type Chips } from "./line";
import { lookAt } from "./read";
import { draftOf, spotOf, valuesOf } from "./spot";
import { BETTING, bettingTruthOf, readPng, recordedLines, type BettingTruth } from "./testPng";

const recorded = recordedLines();
const near = (a: number | undefined | null, b: number) => a != null && Math.abs(a - b) < 0.006;
const reads = bettingTruthOf().map((t) => {
  const r = lookAt(readPng(join(BETTING, t.file))).table(recorded[t.file]!);
  const chips = chipsOf(r);
  return { t, r, chips, lines: typeof chips === "string" ? [] : linesFor(chips).candidates };
});
const at = (file: number) => reads[file - 1]!;

const kind = (a: string) => (a === "all-in" ? "raise" : a);
/** Whether a line is the one played on a street, sizes as close as the picture shows them. */
const played = (t: BettingTruth, c: Candidate, s: Street) => {
  const a = t.line[s], b = c.lines[s];
  return a.length === b.length && a.every((m, i) => m.pos === b[i]!.pos && kind(m.action) === kind(b[i]!.action) && Math.abs((m.to ?? 0) - (b[i]!.to ?? 0)) <= (t.unit === "bb" ? 0.11 : 0.02) * Math.max(1, (m.to ?? 0) * 0.01));
};

describe("the generator's hands (synthetic)", () => {
  // (its own little table engine, against the app's: the truth the reader is measured by is a legal hand)
  it.each(reads.map(({ t }) => [t.file, t] as const))("%s replays through the app's table engine, chip for chip", (_f, t) => {
    const inBB = (v: number) => (t.unit === "bb" ? v : v / t.bb);
    const stacks = Object.fromEntries(Object.entries(t.start).map(([p, v]) => [p, p === "BB" ? v - t.bbAnteBB : v]));
    const sim = simulate({ players: t.players, stacks, ante: t.anteBB, straddle: t.straddle, smallBlind: t.sb / t.bb }, { ...noLines(), ...t.line }, t.board.length / 2);
    expect(sim.toAct).toBe(t.over ? null : t.toAct);
    expect(sim.handOver).toBe(t.over);
    const info = sim.streets[t.street]!;
    const bets = t.over ? 0 : Object.values(info.bets).reduce((a, b) => a + b, 0);
    const pot = sim.pot + t.bbAnteBB - (t.potKind === "collected" ? bets : 0);
    // (big blinds are printed to a tenth)
    const loose = t.unit === "bb" ? 0.06 : 0.01;
    if (t.pot !== null) expect(Math.abs(pot - inBB(t.pot))).toBeLessThanOrEqual(loose);
    if (!t.over) for (const [p, v] of Object.entries(info.bets)) expect(Math.abs(v - inBB(t.bets[p] ?? 0)), p).toBeLessThanOrEqual(loose);
  });
});

describe("the betting on the synthetic tables", () => {
  it("has the set it reads: both units, antes, a straddle, every street, a showdown, light felts, fanned cards and ones with no corner index", () => {
    const ts = reads.map((x) => x.t);
    expect(ts).toHaveLength(11);
    expect(new Set(ts.map((t) => t.unit)).size).toBe(2);
    for (const f of [(t: BettingTruth) => t.ante > 0, (t: BettingTruth) => t.bbAnte > 0, (t: BettingTruth) => t.straddle, (t: BettingTruth) => t.over, (t: BettingTruth) => t.light, (t: BettingTruth) => t.tilt > 0, (t: BettingTruth) => t.cardStyle === "centre"]) expect(ts.some(f)).toBe(true);
    for (const s of STREETS) expect(ts.some((t) => t.street === s)).toBe(true);
  });

  it("reads the cards, the board, the button and your seat", () => {
    for (const { t, r } of reads) {
      expect(r.hero?.cards.map((c) => c.code).join(""), t.file).toBe(t.hero);
      expect(r.groups.board.map((c) => c.code).join(""), t.file).toBe(t.board);
      expect(r.layout?.seats.find((s) => s.hero)?.pos, t.file).toBe(t.heroPos);
      expect(r.layout?.seats, t.file).toHaveLength(t.players);
    }
  });

  it("reads every bet at its seat, and none where there is none", () => {
    for (const { t, r } of reads) for (const s of r.layout!.seats) expect(s.bet?.amount.value ?? 0, `${t.file} ${s.pos}`).toBeCloseTo(t.bets[s.pos!] ?? 0, 5);
  });

  it("reads who has folded, where the picture shows it, and doesn't say where it doesn't", () => {
    for (const { t, r } of reads) for (const s of r.layout!.seats) if (t.foldsShow && t.folded.length) expect(s.in, `${t.file} ${s.pos}`).toBe(!t.folded.includes(s.pos!));
  });

  // (the one known misreading: in hand-009 a seat's tag is drawn over the blinds' line. Its ante is cut short, taken as a
  // big blind and marked to check; the tag isn't read as the seat's)
  it("reads the action labels, the antes and the straddle, but for a tag drawn over other text", () => {
    for (const { t, r } of reads) {
      const b = r.blinds?.value;
      expect(near(b?.sb, t.sb) && near(b?.bb, t.bb), t.file).toBe(true);
      expect(r.blinds!.conf >= 0.6, t.file).toBe(t.file !== "hand-009.png");
      expect([b?.ante ?? 0, b?.bbAnte ?? 0], t.file).toEqual([t.ante, t.bbAnte]);
      expect(!!b?.straddle || r.layout!.seats.some((s) => s.label?.kind === "straddle"), t.file).toBe(t.straddle);
      for (const s of r.layout!.seats) expect(s.label?.kind ?? null, `${t.file} ${s.pos}`).toBe(t.file === "hand-009.png" && s.pos === "UTG" ? null : (t.labels[s.pos!] ?? null));
    }
  });

  it("puts this street's play first on every table where somebody is to act", () => {
    for (const { t, lines } of reads) if (!t.over) expect(lines[0] && lines[0].street === t.street && played(t, lines[0], t.street), t.file).toBe(true);
  });

  it("offers the whole line played: alone before the flop, among others after it, and not always", () => {
    const place = reads.map(({ lines, t }) => lines.findIndex((c) => c.street === t.street && STREETS.every((s) => played(t, c, s))));
    const only = reads.map(({ lines }) => lines.length === 1);
    expect(reads.map(({ t }, i) => `${t.file.slice(5, 8)} ${t.over ? "over" : t.street} ${place[i]! < 0 ? "not offered" : `${place[i]! + 1}${only[i] ? ", the only one" : ""}`}`)).toMatchInlineSnapshot(`
      [
        "001 preflop 1, the only one",
        "002 preflop 1, the only one",
        "003 preflop 1, the only one",
        "004 flop 1, the only one",
        "005 flop 2",
        "006 flop 1",
        "007 turn 1",
        "008 turn not offered",
        "009 turn 5",
        "010 river not offered",
        "011 over not offered",
      ]
    `);
  });

  it("marks read only what was played, and nothing on a street before the picture's", () => {
    let n = 0;
    for (const { t, lines } of reads)
      for (const c of lines)
        for (const s of STREETS)
          for (const m of c.lines[s].filter((x) => x.basis === "read")) {
            n++;
            if (c === lines[0]) expect(t.line[s].some((x) => x.pos === m.pos && kind(x.action) === kind(m.action)), `${t.file} ${s} ${m.pos} ${m.action}`).toBe(true);
            // (a fold before the flop can still be read off a seat that shows no cards)
            if (s !== c.street) expect(m.action, `${t.file} ${s}`).toBe("fold");
          }
    expect(n).toBeGreaterThan(0);
  });

  it("gives every line the picture's chips when replayed", () => {
    for (const { t, chips, lines } of reads) {
      const c = chips as Chips;
      expect(lines.length, t.file).toBeGreaterThan(0);
      for (const k of lines) {
        const own = Object.fromEntries(Object.entries(k.stacks).map(([p, v]) => [p, p === "BB" ? v - k.bbAnte : v]));
        const sim = simulate({ players: t.players, stacks: own, ante: k.ante, straddle: k.straddle, smallBlind: k.sb }, k.lines as Lines, NEED[k.street]);
        expect(sim.toAct, t.file).toBe(k.toAct);
        for (const s of c.seats) if (k.toAct) expect(Math.abs(sim.streets[k.street]!.bets[s.pos]! - s.bet), `${t.file} ${s.pos}`).toBeLessThan(0.21);
      }
    }
  });

  it("opens Study on the decision the picture shows", () => {
    for (const { t, r } of reads) {
      const v = valuesOf(draftOf(r));
      const { spot, problems } = spotOf(v);
      expect(problems, t.file).toEqual([]);
      const h = spot!.hand;
      expect(h.players).toBe(t.players);
      expect(h.board).toBe(t.board.slice(0, 2 * NEED[v.street]));
      if (t.over) continue;
      expect(h[t.street].map((m) => `${m.pos} ${m.action}`), t.file).toEqual(t.line[t.street].map((m) => `${m.pos} ${m.action}`));
    }
  });

  it("keeps a straddle and an ante in the spot", () => {
    const setup = (n: number) => spotOf(valuesOf(draftOf(at(n).r))).spot!.hand.setup;
    expect(at(3).t.straddle).toBe(true);
    expect(setup(3)).toMatchObject({ straddle: true });
    expect(at(8).t.ante).toBeGreaterThan(0);
    expect(setup(8)?.ante).toBeCloseTo(at(8).t.anteBB, 2);
  });
});
