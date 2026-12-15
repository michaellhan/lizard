// A finished hand as a picture: what's in it (a Practice hand, or one of Analyze's, made into the same parts), and where
// each part goes (`layout`, as plain drawing steps, so a test reads them with no canvas). HandPicturePanel.tsx draws them
// and saves the PNG, in this page: nothing is uploaded.
//
// Every verdict says what graded it, `≈` where that's approximate and "not a solve" where it's none, and the foot says the
// whole of each answer's provenance. A decision with no grade says why. Other players go by their seats; their screen names
// go in only where you ask. The site's hand number, the date and the tournament's name are never in it, as they'd say
// whose hand it was.
import { bb } from "@/components/actions";
import type { DecisionRecord, HandRecord, SetAside } from "@/data/db";
import { PRACTICE_SITE } from "@/data/hands";
import { decisionId } from "@/features/analyze/grading";
import { isGraded } from "@/features/analyze/report";
import { NOT_SOLVED } from "@/features/practice/copyForAi";
import { assumedWords } from "@/features/practice/exploit";
import { boardShown, gameLabel, optionLabel, shownCards, simOf, type Decision, type PracticeHand } from "@/features/practice/practice";
import { recheckWords } from "@/features/practice/recheck";
import { resultLine } from "@/features/practice/TableTile";
import { isSolve } from "@/features/practice/ways";
import type { Verdict } from "@/grading/grade";
import { finalSim, type ReplayedHand } from "@/hh/replay";
import { seatLabel, seatsOf } from "@/poker/seats";
import { STREETS, type Lines, type Move, type Street } from "@/poker/table";
import { describe as describeProvenance, evUnit, PRIZE_UNIT } from "@/solver/provenance";
import type { ResultSource } from "@/solver/types";

export type Tone = "good" | "warn" | "bad" | "none";
export interface PictureVerdict {
  /** your move there, as the line says it */
  move: string;
  /** the verdict's word, or "Not graded" */
  word: string;
  tone: Tone;
  /** the EV given up, that it's by frequency, or why there's no grade */
  detail: string;
  /** what graded it, in short; "" where nothing did */
  source: string;
}
export interface PictureStreet {
  street: string;
  cards: string[];
  moves: { text: string; you: boolean }[];
  verdicts: PictureVerdict[];
}
export interface HandPicture {
  title: string;
  game: string;
  you: { seat: string; cards: string[] };
  board: string[];
  /** other hands the hand ended by showing */
  shown: { who: string; cards: string[] }[];
  streets: PictureStreet[];
  result: string;
  /** what the verdicts stand on, each answer once, whole */
  foot: string[];
}

const fmt = (x: number) => String(Math.round(x * 100) / 100);
const capital = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);
const OUT: Record<Street, [number, number]> = { preflop: [0, 0], flop: [0, 3], turn: [3, 4], river: [4, 5] };
const TONE: Record<Verdict, Tone> = { Best: "good", Correct: "good", Inaccuracy: "warn", Mistake: "bad", Blunder: "bad" };
const SAY: Record<string, [string, string]> = {
  fold: ["folds", "fold"],
  check: ["checks", "check"],
  call: ["calls", "call"],
  bet: ["bets", "bet"],
  raise: ["raises to", "raise to"],
  "all-in": ["goes all-in", "go all-in"],
};
/** Why a decision has no grade, by its reason (data/db.ts SetAside). */
const WHY: Record<"reveal" | SetAside, string> = {
  reveal: "made after the answer was revealed",
  mix: "answered by frequency",
  time: "time ran out, so it was played for you",
  auto: "not a close decision, so it was played for you",
};

/** What graded a decision, in short: the first words of its provenance, `≈` where approximate, and said to be no solve
 * where it's none and they don't say so. */
function sourceWords(source: ResultSource, label: string, approximate: boolean): string {
  const first = label.split(" · ")[0]!;
  return `${approximate ? "≈ " : ""}${first}${!isSolve(source) && source !== "unknown" && !/\bnot (a|an|the)\b/.test(first) ? " (not a solve)" : ""}`;
}
/** The same for the foot: the whole of it, and what isn't a solve said outright. */
const footWords = (source: ResultSource, label: string) => `${label}.${NOT_SOLVED[source] ? ` ${NOT_SOLVED[source]}` : ""}`;

/** A screen name in a picture: one line, with nothing unseen in it, and no longer than reads. (It can hold anything a site
 * let someone type.) */
const tidyName = (s: string) =>
  [...s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")]
    .slice(0, 20)
    .join("")
    .trim();

/** A street's moves, the folds before anyone's in said as one. */
function movesOf(ms: readonly Move[], street: Street, hero: string, who: (pos: string) => string): PictureStreet["moves"] {
  const say = (m: Move) => {
    const you = m.pos === hero;
    return { text: `${you ? "You" : who(m.pos)} ${SAY[m.action]?.[you ? 1 : 0] ?? m.action}${m.to !== undefined ? ` ${fmt(m.to)}bb` : ""}`, you };
  };
  const lead = street === "preflop" ? ms.findIndex((m) => m.action !== "fold") : 0;
  const folds = ms.slice(0, lead < 0 ? ms.length : lead);
  if (folds.length < 2 || folds.some((m) => m.pos === hero)) return ms.map(say);
  return [{ text: `${folds.length} folds`, you: false }, ...ms.slice(folds.length).map(say)];
}

function streetsOf(lines: Lines, board: readonly string[], hero: string, who: (pos: string) => string, verdict: (street: Street, i: number, k: number, move: string) => PictureVerdict | null): PictureStreet[] {
  return STREETS.flatMap((street) => {
    const cards = board.slice(...OUT[street]);
    const ms = lines[street];
    if (!ms.length && !cards.length) return [];
    let k = -1;
    const verdicts = ms.flatMap((m, i) => {
      if (m.pos !== hero) return [];
      k += 1;
      const v = verdict(street, i, k, movesOf([m], street, hero, who)[0]!.text);
      return v ? [v] : [];
    });
    return [{ street, cards, moves: movesOf(ms, street, hero, who), verdicts }];
  });
}

// ---- Practice

function practiceVerdict(d: Decision, move: string): PictureVerdict {
  const g = d.grade;
  const p = d.provenance;
  const source = p ? sourceWords(p.source, describeProvenance(p), p.approximate) : "";
  if (g) {
    const gave = !g.byEv ? "by frequency" : g.loss > 0.005 ? `−${d.mix[g.a]?.rough || d.mix[g.best]?.rough ? "≈" : ""}${bb(g.loss)}${evUnit(p)}` : "no EV lost";
    const best = g.a !== g.best && d.mix[g.best] ? `best was ${optionLabel(d.mix[g.best]!.action, d.mix[g.best]!.amount)}` : "";
    return { move, word: g.verdict, tone: TONE[g.verdict], detail: [gave, best, recheckWords(d)].filter(Boolean).join(", "), source };
  }
  if (d.answered?.score !== undefined) return { move, word: `Mix score ${d.answered.score} of 100`, tone: "none", detail: "answered by frequency; the move was drawn from your mix, with no grade", source };
  const why = d.auto ? WHY.auto : d.timedOut ? WHY.time : d.answered ? WHY.mix : d.revealed ? WHY.reveal : d.offProfile ? "no best response came back" : "no answer to grade it against";
  return { move, word: "Not graded", tone: "none", detail: why, source: "" };
}

/** A finished Practice hand. */
export function fromPractice(h: PracticeHand): HandPicture {
  const who = (p: string) => seatLabel(p, h.players);
  const sim = simOf(h);
  const board = h.board.slice(0, boardShown(h));
  const used = h.decisions.filter((d) => d.provenance && (d.grade || d.answered?.score !== undefined));
  return {
    title: "Practice hand",
    game: [
      h.players === 2 ? "Heads-up" : `${h.players}-max`,
      h.stacks ? `you ${fmt(h.stacks[h.hero] ?? h.stack)}bb` : `${fmt(h.stack)}bb`,
      h.ante ? `${fmt(h.ante)}bb ante` : "",
      h.straddle ? "straddle" : "",
      h.pushFold ? "push/fold" : "",
      h.tournament ? gameLabel(h.tournament) : "",
      h.rake ? `rake ${h.rake.pct}%${h.rake.cap ? `, cap ${h.rake.cap}bb` : ""}` : "",
      h.exploit ? `against ${assumedWords(h.exploit)}` : "",
      h.opponents ? "opponents by hand-set rules, not the equilibrium" : "",
      h.pot ? "preflop played from the charts" : "",
    ]
      .filter(Boolean)
      .join(" · "),
    you: { seat: who(h.hero), cards: [...h.hands[h.hero]!] },
    board,
    shown: seatsOf(h.players).flatMap((p) => {
      const cards = p === h.hero ? null : shownCards(h, p, sim);
      return cards ? [{ who: who(p), cards: [...cards] }] : [];
    }),
    // (your moves on a street are your decisions there, in order: only a preflop played for you has others)
    streets: streetsOf(h.lines, board, h.hero, who, (street, _i, k, move) => {
      const d = h.decisions.filter((x) => x.street === street)[k];
      return d ? practiceVerdict(d, move) : null;
    }),
    result: h.result ? [resultLine(h.result), h.result.says].filter(Boolean).join(". ") : "",
    foot: [...new Set(used.map((d) => footWords(d.provenance!.source, describeProvenance(d.provenance!))))],
  };
}

// ---- Analyze

/** What a kept grade's EV is in: a tournament answer's label says where that's prize equity, and not chips. */
const unitOf = (label: string) => (/prize[- ]equity/.test(label) && !/chips are prizes/.test(label) ? PRIZE_UNIT : "bb");

function analyzeVerdict(d: DecisionRecord, move: string): PictureVerdict {
  if (!isGraded(d)) return { move, word: "Not graded", tone: "none", detail: d.why ?? "", source: "" };
  const gave = d.evLossBb == null ? "by frequency" : d.evLossBb > 0.005 ? `−${d.roughEv ? "≈" : ""}${fmt(d.evLossBb)}${unitOf(d.label)}` : "no EV lost";
  const best = d.best && d.best !== d.matched && d.verdict !== "Best" ? `best was ${d.best}` : "";
  return { move, word: d.verdict, tone: TONE[d.verdict as Verdict] ?? "none", detail: [gave, best].filter(Boolean).join(", "), source: sourceWords(d.source as ResultSource, d.source === "charts" ? "Preflop charts" : d.label, !!d.approximate) };
}

/** Whether a hand's history gives other players names of their own. */
export const hasNames = (hand: Pick<HandRecord, "site">, r: ReplayedHand): boolean => hand.site !== PRACTICE_SITE && r.hand.seats.some((s) => s.pos !== r.hand.hero && !!tidyName(s.name) && s.name !== s.pos);

/** A hand kept in Analyze, with the grades it has there. `names`: the other players' screen names with their seats. */
export function fromAnalyze(hand: HandRecord, r: ReplayedHand, decisions: readonly DecisionRecord[], names = false): HandPicture {
  const h = r.hand;
  const graded = new Map(decisions.map((d) => [d.id, d]));
  const nameOf = names && hasNames(hand, r) ? new Map(h.seats.map((s) => [s.pos, tidyName(s.name)])) : null;
  const who = (p: string) => `${seatLabel(p, h.players)}${nameOf?.get(p) ? ` (${nameOf.get(p)})` : ""}`;
  const used = decisions.filter((d) => d.handId === hand.id && isGraded(d));
  const aside = new Set(hand.revealed ?? []);
  return {
    title: hand.site === PRACTICE_SITE ? "Practice hand" : `${hand.site} hand`,
    game: [`${h.players}-handed`, `big blind ${hand.bb}`, `you ${fmt(h.stack)}bb`, h.ante ? `${fmt(h.ante)}bb ante` : "", h.straddle ? "straddle" : "", hand.tournament !== undefined || h.tournament ? "tournament" : "", hand.playedFor ? "preflop played from the charts" : ""].filter(Boolean).join(" · "),
    you: { seat: seatLabel(h.hero, h.players), cards: [...h.hole] },
    board: [...h.board],
    shown: [],
    streets: streetsOf(r.lines, h.board, h.hero, who, (street, i, _k, move) => {
      const d = graded.get(decisionId(hand.id, street, i));
      if (d) return analyzeVerdict(d, move);
      const key = `${street}|${i}`;
      return aside.has(key) ? { move, word: "Not graded", tone: "none", detail: WHY[hand.ungraded?.[key] ?? "reveal"] ?? "set aside", source: "" } : null;
    }),
    result: `Pot ${fmt(finalSim(r).pot)}bb (${hand.end})`,
    foot: used.length ? [...new Set(used.map((d) => footWords(d.source as ResultSource, d.label)))] : ["No decision in this hand has been graded."],
  };
}

// ---- in words

const SUITS: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
const RANKS: Record<string, string> = { T: "10" };
const cardWords = (c: string) => `${RANKS[c[0]!] ?? c[0]}${SUITS[c[1]!] ?? ""}`;

const verdictWords = (v: PictureVerdict) => `${v.move}: ${v.word}${v.detail ? `, ${v.detail}` : ""}${v.source ? `. ${v.source}` : ""}`;

/** Everything in the picture as text, for who can't see it. */
export function pictureText(p: HandPicture): string {
  return [
    `${p.title}. ${p.game}`,
    `You are ${p.you.seat} with ${p.you.cards.map(cardWords).join(" ")}`,
    p.board.length ? `Board ${p.board.map(cardWords).join(" ")}` : "",
    ...p.streets.map((s) => `${capital(s.street)}: ${s.moves.map((m) => m.text).join(", ") || "no action"}${s.verdicts.length ? `. ${s.verdicts.map(verdictWords).join(". ")}` : ""}`),
    ...p.shown.map((s) => `${s.who} showed ${s.cards.map(cardWords).join(" ")}`),
    p.result,
    ...p.foot,
  ]
    .filter(Boolean)
    .map((s) => s.replace(/[.\s]+$/, ""))
    .join(". ")
    .concat(".");
}

/** The PNG's name: your cards, and nothing that says whose hand it was. */
export const pictureFile = (p: HandPicture) => `lizard-hand-${p.you.cards.join("")}.png`;

// ---- where it goes

/** A colour by its token (styles/index.css `--color-*`). */
export type Ink = "bg" | "surface" | "surface-2" | "border" | "text" | "muted" | "faint" | "accent" | "warn" | "danger-soft" | "danger" | "card-face" | "suit-s" | "suit-h" | "suit-d" | "suit-c";
export interface Font {
  size: number;
  bold?: boolean;
}
export type Step =
  | { kind: "box"; x: number; y: number; w: number; h: number; r: number; ink: Ink; alpha?: number }
  | { kind: "text"; x: number; y: number; text: string; font: Font; ink: Ink; centre?: boolean };
/** How wide a text is, px. */
export type Measure = (text: string, font: Font) => number;

/** The picture's width, and its margin, px before scaling. */
export const WIDTH = 720;
const PAD = 28;
const TONES: Record<Tone, { text: Ink; tint: Ink }> = {
  good: { text: "accent", tint: "accent" },
  warn: { text: "warn", tint: "warn" },
  bad: { text: "danger-soft", tint: "danger" },
  none: { text: "muted", tint: "muted" },
};

/** Text broken into lines no wider than `w`; a word wider than that is broken where it must be. */
export function wrap(text: string, w: number, font: Font, measure: Measure, first = w): string[] {
  const out: string[] = [];
  let line = "";
  const room = () => (out.length ? w : first);
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next, font) <= room()) {
      line = next;
      continue;
    }
    if (line) out.push(line);
    else if (!out.length && first < w) out.push("");
    line = "";
    for (const ch of word) {
      if (line && measure(line + ch, font) > room()) {
        out.push(line);
        line = "";
      }
      line += ch;
    }
  }
  if (line) out.push(line);
  return out;
}

/** The picture's drawing steps, and its height. */
export function layout(p: HandPicture, measure: Measure): { height: number; steps: Step[] } {
  const steps: Step[] = [];
  const right = WIDTH - PAD;
  let y = PAD;
  const text = (s: string, x: number, at: number, font: Font, ink: Ink, centre = false) => void (s && steps.push({ kind: "text", x, y: at, text: s, font, ink, ...(centre ? { centre: true } : {}) }));
  /** lines of a paragraph from `x`, moving down */
  const para = (s: string, x: number, font: Font, ink: Ink, gap = 5) => {
    for (const line of wrap(s, right - x, font, measure)) {
      text(line, x, y, font, ink);
      y += font.size + gap;
    }
  };
  const card = (c: string, x: number, at: number, h: number) => {
    const w = Math.round(h * 0.72);
    const ink = `suit-${c[1]}` as Ink;
    const size = Math.round(h * 0.36);
    steps.push({ kind: "box", x, y: at, w, h, r: h > 40 ? 6 : 4, ink: "card-face" });
    text(RANKS[c[0]!] ?? c[0]!, x + w / 2, at + h * 0.12, { size, bold: true }, ink, true);
    // (the text form of the suit, which some systems would draw as a picture)
    text(`${SUITS[c[1]!]}\ufe0e`, x + w / 2, at + h * 0.52, { size }, ink, true);
    return w;
  };
  const cards = (cs: readonly string[], x: number, at: number, h: number) => cs.reduce((at2, c) => at2 + card(c, at2, at, h) + (h > 40 ? 6 : 4), x);

  para(p.title, PAD, { size: 22, bold: true }, "text");
  y += 2;
  para(p.game, PAD, { size: 13 }, "muted");
  y += 12;

  // your cards, and the board beside them
  const top = y;
  text(`You · ${p.you.seat}`, PAD, top, { size: 13 }, "muted");
  const after = cards(p.you.cards, PAD, top + 20, 64);
  if (p.board.length) {
    const x = Math.max(after + 30, PAD + measure(`You · ${p.you.seat}`, { size: 13 }) + 30);
    text("Board", x, top, { size: 13 }, "muted");
    cards(p.board, x, top + 20, 64);
  }
  y = top + 20 + 64 + 18;

  const moves: Font = { size: 15 };
  for (const s of p.streets) {
    steps.push({ kind: "box", x: PAD, y, w: right - PAD, h: 1, r: 0, ink: "border" });
    y += 12;
    text(capital(s.street), PAD, y + 3, { size: 13, bold: true }, "muted");
    const x0 = PAD + 74;
    let x = s.cards.length ? cards(s.cards, x0, y - 5, 30) + 8 : x0;
    if (!s.moves.length) text("no action", x, y + 1, moves, "muted");
    s.moves.forEach((m, i) => {
      const font: Font = { ...moves, ...(m.you ? { bold: true } : {}) };
      const said = `${m.text}${i < s.moves.length - 1 ? "," : ""}`;
      // (a move is kept whole on a line where one can hold it)
      const lines = wrap(said, right - x0, font, measure, x + measure(said, font) <= right ? right - x : 0);
      lines.forEach((line, k) => {
        if (k) {
          x = x0;
          y += 25;
        }
        text(line, x, y + 1, font, m.you ? "text" : "muted");
        x += measure(line, font);
      });
      x += 6;
    });
    y += 28;
    for (const v of s.verdicts) {
      const font: Font = { size: 13, bold: true };
      const w = measure(v.word, font) + 14;
      const tone = TONES[v.tone];
      steps.push({ kind: "box", x: x0, y: y - 3, w, h: 21, r: 4, ink: tone.tint, alpha: 0.16 });
      text(v.word, x0 + 7, y + 1, font, tone.text);
      const small: Font = { size: 13 };
      const body = [v.move, v.detail, v.source].filter(Boolean).join(" · ");
      wrap(body, right - x0, small, measure, right - x0 - w - 8).forEach((line, k) => {
        if (k) y += 18;
        text(line, k ? x0 : x0 + w + 8, y + 1, small, "text");
      });
      y += 27;
    }
    y += 4;
  }

  steps.push({ kind: "box", x: PAD, y, w: right - PAD, h: 1, r: 0, ink: "border" });
  y += 14;
  for (const s of p.shown) {
    const font: Font = { size: 14 };
    text(`${s.who} showed`, PAD, y + 4, font, "muted");
    cards(s.cards, PAD + measure(`${s.who} showed`, font) + 10, y - 3, 30);
    y += 36;
  }
  para(p.result, PAD, { size: 16, bold: true }, "text", 7);
  y += 8;
  if (p.foot.length) {
    para("What the verdicts stand on", PAD, { size: 12, bold: true }, "muted", 5);
    for (const f of p.foot) {
      para(f, PAD, { size: 12 }, "muted", 4);
      y += 4;
    }
  }
  y += 4;
  text("Lizard · poker study", PAD, y, { size: 12, bold: true }, "accent");
  return { height: Math.ceil(y + 12 + PAD - 6), steps };
}
