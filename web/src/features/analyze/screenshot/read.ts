// A screenshot read: the cards (cards.ts) and the OCR's lines (text.ts, numbers.ts) put together on the table's layout
// (layout.ts, seating.ts). Every value keeps how sure the reader is and what it was read from; what wasn't read is listed
// in words. readPicture is the whole reading, from pixels, with the OCR given: the browser's, or Node's for the tests and
// the folder reader (scripts/screenshot/read.mjs), so all three are the same reader.
import { dealerBox, scanCards, type CardScan, type FoundCard } from "./cards";
import type { Box } from "./glyph";
import { segment, type Img } from "./image";
import { inkOf, showsAgain, type Ink, type Shape } from "./ink";
import { centreOf, groupCards, seatLayout, type CardGroups, type SeatLayout, type SeatRead } from "./layout";
import { readBlinds, readPots, readPot, unionBox, unitOf, UNREAD_STACK, type ActionRead, type OcrLine, type PotRead, type Read, type Stakes, type Unit } from "./numbers";
import { middleOf, nearest, offLine, seating, type BetRead, type Seating } from "./seating";
import { readLines, type Ocr } from "./text";

/** A seat with what is in front of it. */
export interface TableSeat extends SeatRead {
  /** the chips in front of it on this street */
  bet: BetRead | null;
  /** what it last did, where the table prints it */
  label: ActionRead | null;
  /** still in the hand; null: the picture doesn't say */
  in: boolean | null;
  inConf: number;
  inWhy: string;
}

export interface Reading {
  width: number;
  height: number;
  cards: FoundCard[];
  groups: CardGroups;
  /** your two cards: the hand lowest on the screen */
  hero: { cards: FoundCard[]; conf: number } | null;
  fourColour: boolean;
  dealer: CardScan["dealer"];
  blinds: Read<Stakes> | null;
  pot: PotRead | null;
  /** every pot the table names, the one in `pot` among them */
  pots: PotRead[];
  /** the stacks' unit: the screenshot's money, or big blinds where the room shows them so */
  unit: Unit;
  currency: string;
  layout: (Omit<SeatLayout, "seats"> & { seats: TableSeat[] }) | null;
  /** your own buttons, where they show: it's your turn */
  buttons: Seating["buttons"];
  lines: OcrLine[];
  /** what wasn't read, or was read in a way to check, in words */
  notes: string[];
}

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function readTable(size: { width: number; height: number }, scan: CardScan, lines: readonly OcrLine[], shapes: readonly Shape[] = [], again?: (s: Shape, within: Box) => boolean): Reading {
  const notes: string[] = [];
  const groups = groupCards(scan.cards, size);
  const lowest = groups.hands.at(-1);
  const hero = lowest ? { cards: lowest, conf: Math.min(...lowest.map((c) => c.conf)) * (groups.hands.length > 1 ? 0.8 : 1) } : null;
  if (!scan.cards.length) notes.push("No cards were found: cards face up, with the rank and suit clear, read best.");
  else if (!hero) notes.push("Your two cards weren't found as a pair.");
  if (groups.hands.length > 1) notes.push(`${groups.hands.length} hands show: the lowest on the screen was taken as yours.`);
  if (groups.boardGap) notes.push("The board has a gap where a card wasn't read: add it.");
  if (groups.loose.length) notes.push(`${groups.loose.length === 1 ? "A card" : `${groups.loose.length} cards`} found on ${groups.loose.length === 1 ? "its" : "their"} own, not in the board or a hand: left out.`);
  const cardBoxes = scan.cards.map((c) => c.box);
  const text = lines.filter((l) => !cardBoxes.some((b) => overlaps(b, l.box)));
  const blinds = readBlinds(text);
  if (!blinds) notes.push("The blinds weren't read, so money wasn't put in big blinds: set the stack yourself.");
  const pots = readPots(text);
  const pot = readPot(text);
  if (!pot) notes.push("The pot wasn't read.");
  const boxOf = (cs: readonly FoundCard[]) => (cs.length ? unionBox(cs.map((c) => c.box)) : null);
  const board = boxOf(groups.board);
  // your seat: by your cards; without them, by a card found alone lowest on the screen, or else the lowest seat (where
  // rooms seat you), either one a guess for the form to mark
  const lowestLoose = [...groups.loose].sort((a, b) => b.box.y - a.box.y)[0];
  const heroBox = hero ? boxOf(hero.cards) : (lowestLoose?.box ?? null);
  const sat = seating({
    lines: text,
    skip: text.filter((l) => l.text === blinds?.from || (blinds?.box && besideOf(l.box, blinds.box)) || pots.some((p) => overlaps({ x: p.box.x + 0.3 * p.box.w, y: p.box.y + 0.3 * p.box.h, w: 0.4 * p.box.w, h: 0.4 * p.box.h }, l.box)) || /p[o0]t\b/i.test(l.text)),
    board,
    pot: pot?.box ?? null,
    hero: hero ? heroBox : null,
    shown: groups.hands.slice(0, -1).flatMap((h) => boxOf(h) ?? []),
    shapes,
    again,
    least: blinds ? 0.45 * blinds.value.sb : 0,
  });
  const { seats } = sat;
  const unit = unitOf([...seats.map((s) => s.stack).filter((s) => !s.allIn && !s.unread), ...seats.flatMap((s) => (s.bet ? [s.bet] : []))]);
  const currency = [blinds?.from, ...seats.map((s) => s.stack.amount.currency)].map((s) => /[$€£¥₹]/.exec(s ?? "")?.[0]).find(Boolean) ?? "";
  let layout: Reading["layout"] = null;
  if (seats.length >= 2) {
    const middle = middleOf(seats.map((s) => s.stack.box), board, pot?.box ?? null);
    const lowestSeat = [...seats].sort((a, b) => b.stack.box.y - a.stack.box.y)[0]!;
    const heroSeat = heroBox ? seats[nearest(seats, centreOf(heroBox))]! : lowestSeat;
    const order = seatLayout(
      seats.map((s) => s.stack),
      { middle, heroAt: centreOf(heroSeat.stack.box), dealerAt: scan.dealer ? centreOf(seats[dealerSeat(scan.dealer, seats, middle)]!.stack.box) : undefined },
    );
    layout = {
      ...order,
      seats: order.seats.map((s) => {
        const at = seats.find((x) => x.stack === s.stack)!;
        return { ...s, bet: at.bet, label: at.label, in: at.in, inConf: at.inConf, inWhy: at.inWhy };
      }),
    };
  }
  if (!layout) notes.push(seats.length ? "Only one seat's stack was read." : "No seat's stack was read.");
  else {
    const blank = layout.seats.filter((s) => s.stack.unread);
    if (blank.length) notes.push(`${blank.length === 1 ? "A seat was" : `${blank.length} seats were`} found with no stack that could be read${scan.dealer ? ` (${blank.map((s) => s.pos).join(", ")})` : ""}: taken as ${UNREAD_STACK}bb. Check the players and your seat.`);
    if (!scan.dealer) notes.push("The dealer button wasn't found, so the seats' positions weren't named.");
    if (!hero) notes.push(`Without your cards, your seat was taken as the ${lowestLoose ? "one by the card found lowest on the screen" : "lowest on the screen"}: check it.`);
    if (sat.loose.length) notes.push(`${sat.loose.length === 1 ? "An amount" : `${sat.loose.length} amounts`} on the table (${sat.loose.map((b) => b.from).join(", ")}) ${sat.loose.length === 1 ? "wasn't" : "weren't"} put with a seat: left out.`);
  }
  return { ...size, cards: scan.cards, groups, hero, fourColour: scan.fourColour, dealer: scan.dealer, blinds, pot, pots, unit, currency, layout, buttons: sat.buttons, lines: [...lines], notes };
}

/** Whether a piece of text goes on from another: level with it and right after it. */
const besideOf = (b: Box, a: Box) => Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) <= 0.5 * Math.max(a.h, b.h) && b.x >= a.x + a.w - 2 && b.x - (a.x + a.w) <= 2 * a.h;

/** The button's seat: the nearest, one it lies in front of before one it lies beside. */
function dealerSeat(d: { x: number; y: number }, seats: Seating["seats"], middle: { x: number; y: number }): number {
  const cost = seats.map((s) => {
    const b: Box = s.plate;
    const gap = Math.hypot(Math.max(b.x - d.x, 0, d.x - (b.x + b.w)), Math.max(b.y - d.y, 0, d.y - (b.y + b.h)));
    return gap + 0.4 * offLine(d, centreOf(b), middle);
  });
  return cost.indexOf(Math.min(...cost));
}

/** What a picture's pixels give before any text is read: the cards, the text's ink, and the table once its lines are. */
export function lookAt(img: Img): { ink: Ink; table: (lines: readonly OcrLine[]) => Reading } {
  const cut = segment(img);
  const scan = scanCards(img, cut);
  const ink = inkOf(img, cut.labels, cut.regions, [...scan.cards.map((c) => c.box), ...(scan.dealer ? [dealerBox(scan.dealer)] : [])]);
  const table = (lines: readonly OcrLine[]) =>
    readTable(
      { width: img.width, height: img.height },
      scan,
      lines.map((l) => ({ ...l, ground: ink.ground(l.box), contrast: ink.contrast(l.box) })),
      ink.shapes,
      (one, within) => showsAgain(img, one, within),
    );
  return { ink, table };
}

/** A picture read whole: its cards, its text, and who has what where. `step` is told what is being done. A text reader
 * that doesn't start leaves the cards read, and says so. */
export async function readPicture(img: Img, ocr: Ocr, step: (what: string, done: number) => void = () => undefined): Promise<Reading> {
  const { ink, table } = lookAt(img);
  let lines: OcrLine[] = [];
  let failed = "";
  try {
    lines = await readLines(ink, ocr, (done) => step("recognizing text", done));
  } catch (e) {
    // (Tesseract's worker can fail without saying why)
    failed = `The text reader didn't start${e ? ` (${e instanceof Error ? e.message : String(e)})` : ""}, so no number was read: the cards were.`;
  }
  const r = table(lines);
  if (failed) r.notes.unshift(failed);
  return r;
}
