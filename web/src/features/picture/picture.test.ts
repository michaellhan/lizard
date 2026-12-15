// A hand's picture: what's in it, what's left out, and that every part of it is drawn inside its edges.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DecisionRecord } from "@/data/db";
import { recordOf } from "@/features/analyze/analyze";
import { decisionId } from "@/features/analyze/grading";
import { practiceRecord } from "@/features/practice/history";
import { dealNext, finish, newHand, phaseOf, withVillain, type Decision, type PracticeHand } from "@/features/practice/practice";
import { importHand } from "@/hh/replay";
import { STREETS, type Move } from "@/poker/table";
import type { Provenance } from "@/solver/types";
import { fromAnalyze, fromPractice, hasNames, layout, pictureFile, pictureText, WIDTH, wrap, type HandPicture, type Measure } from "./picture";

const HH = (f: string) => readFileSync(join(process.cwd(), "..", "solver", "tests", "data", "hh", f), "utf8");
const prov = (source: Provenance["source"], extra: Partial<Provenance> = {}): Provenance => ({ source, approximate: source === "charts", mode: "quick", transport: "worker", solverVersion: "t", partial: false, receivedAt: 0, ...extra });
const mv = (pos: string, action: Move["action"], to?: number): Move => ({ pos, action, ...(to !== undefined ? { to } : {}) });

const MIX = [
  { action: "check", freq: 0.4, ev: 2 },
  { action: "bet 33%", freq: 0.6, ev: 2.5, amount: 1.6 },
];
const decision = (street: Decision["street"], move: Move, rest: Partial<Decision>): Decision => ({ street, move, chose: move.action, grade: null, provenance: null, mix: MIX, pot: 5, study: "", ...rest }) as Decision;
const graded = (verdict: string, byEv: boolean, loss = 0) => ({ verdict, byEv, a: loss ? 0 : 1, best: 1, loss, lossPct: loss * 20, mixed: false }) as unknown as NonNullable<Decision["grade"]>;

/** A heads-up hand to showdown: you open, check the flop back, and check it down. */
function hand(decisions: (h: PracticeHand) => Decision[]): PracticeHand {
  let h: PracticeHand = { ...newHand(2, 100, 0, 7), hero: "SB" };
  const line = [mv("SB", "raise", 2.5), mv("BB", "call"), mv("BB", "check"), mv("SB", "check"), mv("BB", "check"), mv("SB", "check"), mv("BB", "check"), mv("SB", "check")];
  const deal = () => {
    for (let p = phaseOf(h); p.kind === "deal"; p = phaseOf(h)) h = dealNext(h, p.street);
  };
  for (const m of line) {
    deal();
    h = withVillain(h, m);
  }
  deal();
  h = { ...h, decisions: decisions(h) };
  return { ...h, result: finish(h) };
}
const full = () =>
  hand(() => [
    decision("preflop", mv("SB", "raise", 2.5), { grade: graded("Best", false), provenance: prov("charts") }),
    decision("flop", mv("SB", "check"), { grade: graded("Mistake", true, 0.5), provenance: prov("live") }),
    decision("turn", mv("SB", "check"), { timedOut: true } as Partial<Decision>),
    decision("river", mv("SB", "check"), { answered: { freqs: [1, 0], score: 64 }, provenance: prov("rules", { approximate: true }) } as unknown as Partial<Decision>),
  ]);

const verdicts = (p: HandPicture) => p.streets.flatMap((s) => s.verdicts);
const all = (p: HandPicture) => JSON.stringify(p);
// (wide enough of a font to be no easier than a browser's)
const measure: Measure = (t, f) => [...t].length * f.size * (f.bold ? 0.6 : 0.55);

describe("a Practice hand's picture", () => {
  it("has your cards, the board, the line by street and the result", () => {
    const h = full();
    const p = fromPractice(h);
    expect(p.you).toEqual({ seat: "BTN/SB", cards: h.hands.SB });
    expect(p.board).toEqual(h.board.slice(0, 5));
    expect(p.streets.map((s) => [s.street, s.cards.length])).toEqual([["preflop", 0], ["flop", 3], ["turn", 1], ["river", 1]]);
    expect(p.streets[0]!.moves).toEqual([{ text: "You raise to 2.5bb", you: true }, { text: "BB calls", you: false }]);
    expect(p.shown).toEqual([{ who: "BB", cards: h.hands.BB }]);
    expect(p.result).toMatch(/^You (win|lose|break even)/);
    expect(p.game).toContain("Heads-up · 100bb");
    expect(pictureFile(p)).toBe(`lizard-hand-${h.hands.SB!.join("")}.png`);
  });

  it("says what graded each decision, and that a chart or the rules are no solve", () => {
    const [pre, flop, turn, river] = verdicts(fromPractice(full()));
    expect(pre).toMatchObject({ word: "Best", detail: "by frequency", source: "≈ Preflop charts (not a solve)" });
    expect(flop).toMatchObject({ word: "Mistake", tone: "bad", detail: "−0.50bb, best was bet 33% (1.6bb)", source: "Live solve (Quick)" });
    // (no grade, and why; a mix's score is called one, and not a verdict)
    expect(turn).toMatchObject({ word: "Not graded", tone: "none", detail: "time ran out, so it was played for you", source: "" });
    expect(river).toMatchObject({ word: "Mix score 64 of 100", tone: "none", source: "≈ Heuristic rules (not a solve)" });
    const foot = fromPractice(full()).foot.join("\n");
    expect(foot).toContain("The preflop charts are approximate tables. They are not a solved answer, and they have no EVs.");
    expect(foot).toContain("These betting rules are a fallback. They are not a solved answer.");
    expect(foot).toMatch(/^Live solve/m);
  });

  it("gives the reason wherever there's no grade", () => {
    const why = (d: Partial<Decision>) => verdicts(fromPractice(hand(() => [decision("preflop", mv("SB", "raise", 2.5), d)])))[0]!.detail;
    expect(why({ auto: true } as Partial<Decision>)).toBe("not a close decision, so it was played for you");
    expect(why({ revealed: true })).toBe("made after the answer was revealed");
    expect(why({})).toBe("no answer to grade it against");
  });

  it("shows a hand that folded no cards but yours, and no board that wasn't dealt", () => {
    let h: PracticeHand = { ...newHand(2, 100, 0, 7), hero: "SB" };
    h = withVillain(h, mv("SB", "fold"));
    const p = fromPractice({ ...h, result: finish(h) });
    expect(p.shown).toEqual([]);
    expect(p.board).toEqual([]);
    expect(p.streets.map((s) => s.street)).toEqual(["preflop"]);
    expect(all(p)).not.toContain(h.hands.BB![0]);
  });
});

describe("an Analyze hand's picture", () => {
  const of = (f: string) => {
    const text = HH(f);
    const r = importHand(text);
    return { r, hand: recordOf(text, r, { id: "i", name: f, at: 0 }) };
  };
  const { r, hand } = of("stars_6max_srp.txt");
  const at = (street: (typeof STREETS)[number]) => r.lines[street].findIndex((m) => m.pos === r.hand.hero);
  const record = (street: (typeof STREETS)[number], rest: Partial<DecisionRecord>): DecisionRecord => ({ id: decisionId(hand.id, street, at(street)), handId: hand.id, street, pos: hand.hero, action: "bet", verdict: "Not graded", evLossBb: null, source: "unknown", label: "", ...rest }) as DecisionRecord;

  it("leaves out screen names, the hand's number and its date, unless the names are asked for", () => {
    const others = r.hand.seats.filter((s) => s.pos !== r.hand.hero).map((s) => s.name);
    const you = r.hand.seats.find((s) => s.pos === r.hand.hero)!.name;
    expect(hasNames(hand, r)).toBe(true);
    const plain = fromAnalyze(hand, r, []);
    for (const s of [...others, you, hand.number, hand.played.slice(0, 10)]) expect(`${all(plain)}${pictureText(plain)}${pictureFile(plain)}`).not.toContain(s);
    const named = fromAnalyze(hand, r, [], true);
    expect(others.some((s) => all(named).includes(`(${s})`))).toBe(true);
    // (yours isn't theirs to ask for: you're always "You")
    expect(all(named)).not.toContain(you);
    expect(all(named)).not.toContain(hand.number);
  });

  it("has the grades kept for it, each with what graded it, and the folds before the pot as one", () => {
    const p = fromAnalyze(hand, r, [
      record("preflop", { verdict: "Best", source: "charts", label: "Preflop charts · 100bb", approximate: true }),
      record("flop", { verdict: "Blunder", evLossBb: 1.25, best: "check", matched: "bet 33%", source: "library", label: "Precomputed solution · 100bb" }),
      record("turn", { why: "the solve ran out of time" }),
    ]);
    expect(verdicts(p).map((v) => [v.word, v.detail, v.source])).toEqual([
      ["Best", "by frequency", "≈ Preflop charts (not a solve)"],
      ["Blunder", "−1.25bb, best was check", "Precomputed solution"],
      ["Not graded", "the solve ran out of time", ""],
    ]);
    expect(p.streets[0]!.moves[0]).toEqual({ text: "3 folds", you: false });
    expect(p.foot).toHaveLength(2);
    expect(p.foot[0]).toContain("not a solved answer");
    expect(p.result).toMatch(/^Pot [\d.]+bb \(.+\)$/);
    expect(fromAnalyze(hand, r, []).foot).toEqual(["No decision in this hand has been graded."]);
  });

  it("says what Practice set aside in a hand it kept, and offers no names for one", () => {
    const h = full();
    const rec = practiceRecord(h, { id: "s1", startedAt: 1000 }, new Date(2026, 10, 3));
    const back = importHand(rec.text);
    expect(hasNames(rec, back)).toBe(false);
    const p = fromAnalyze(rec, back, []);
    expect(p.title).toBe("Practice hand");
    expect(verdicts(p).map((v) => v.detail)).toEqual(["time ran out, so it was played for you", "answered by frequency"]);
  });
});

describe("the layout", () => {
  const pictures = (): HandPicture[] => [
    fromPractice(full()),
    ...["stars_9max_mtt_ante.txt", "gg_limped_multiway.txt", "winamax_3bet_pot.txt", "stars_zoom_names.txt"].map((f) => {
      const text = HH(f);
      const r = importHand(text);
      return fromAnalyze(recordOf(text, r, { id: "i", name: f, at: 0 }), r, [], true);
    }),
  ];

  it("keeps every part inside the picture, and draws no text over another", () => {
    for (const p of pictures()) {
      const { height, steps } = layout(p, measure);
      const texts = steps.flatMap((s) => (s.kind === "text" ? [{ ...s, left: s.centre ? s.x - measure(s.text, s.font) / 2 : s.x, right: s.centre ? s.x + measure(s.text, s.font) / 2 : s.x + measure(s.text, s.font) }] : []));
      for (const t of texts) {
        expect(t.left, t.text).toBeGreaterThanOrEqual(0);
        expect(t.right, t.text).toBeLessThanOrEqual(WIDTH);
        expect(t.y + t.font.size, t.text).toBeLessThanOrEqual(height);
      }
      for (const [i, a] of texts.entries())
        for (const b of texts.slice(i + 1)) expect(a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.y < b.y + b.font.size && b.y < a.y + a.font.size, `${a.text} / ${b.text}`).toBe(false);
    }
  });

  it("draws everything the picture has", () => {
    for (const p of pictures()) {
      const drawn = layout(p, measure)
        .steps.flatMap((s) => (s.kind === "text" ? [s.text] : []))
        .join(" ")
        .replace(/[\s,]+/g, "");
      for (const s of [p.title, p.game, p.result, ...p.foot, ...p.streets.flatMap((x) => [...x.moves.map((m) => m.text), ...x.verdicts.flatMap((v) => [v.word, v.detail, v.source])])]) expect(drawn).toContain(s.replace(/[\s,]+/g, ""));
    }
  });

  it("breaks a word no line holds, and starts beside what's there where it fits", () => {
    const f = { size: 10 };
    const m: Measure = (t) => t.length * 10;
    expect(wrap("ab cd ef", 50, f, m)).toEqual(["ab cd", "ef"]);
    expect(wrap("abcdefgh", 50, f, m)).toEqual(["abcde", "fgh"]);
    expect(wrap("abcd ef", 50, f, m, 20)).toEqual(["", "abcd", "ef"]);
    expect(wrap("ab cd", 50, f, m, 20)).toEqual(["ab", "cd"]);
  });
});

it("says all of it in words for who can't see it", () => {
  const p = fromPractice(full());
  const t = pictureText(p);
  expect(t).toMatch(/^Practice hand\. Heads-up/);
  expect(t).toContain("You are BTN/SB with ");
  expect(t).toContain("You check: Mistake, −0.50bb, best was bet 33% (1.6bb). Live solve (Quick)");
  expect(t).toContain("≈ Preflop charts (not a solve)");
  expect(t).toContain("BB showed ");
});
