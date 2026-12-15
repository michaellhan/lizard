// A tournament hand history read for the table a spot is set up from (W18, 2026-12-14): what's genuinely in the file,
// and what isn't said as such.
//
// In the file: every hand's seats and their chips, the blinds and the ante, so the file's last hand that reads gives the
// table as it was when the file ends (parseHandHistory reads it, positions named as the page names them). PokerStars and
// Winamax write each seat's bounty in a bounty tournament's seat lines ("(5000 in chips, $4.40 bounty)"); a PKO's hands
// say a bounty grew ("their own bounty increases by"). PokerStars writes a line when a player at the table busts ("X
// finished the tournament in 45th place"): 44 were left after it, so later hands have at most that many, and a bust in the
// last hand itself says at least that many were in at its start.
//
// Not in any file: how many players are left (only those busts at your table bound it), the other tables' stacks, the
// payouts (a summary has them, a hand history doesn't), and, where no grown bounty is seen, whether bounties are KO or PKO.

import { parseHandHistory, splitHands, type HhTournament } from "@/hh/parse";

export interface FileTable {
  /** which hand was read (1-based, of `hands`): the file's last that reads */
  hand: number;
  hands: number;
  site: string;
  tournament?: HhTournament;
  players: number;
  /** each seat's chips at that hand's start, bb, by the page's seat names */
  stacks: Record<string, number>;
  /** each seat's ante, bb */
  ante: number;
  /** the big blind, in chips */
  bb: number;
  hero: string;
  /** each seat's bounty as its seat line writes it, in the room's money, where the room writes them */
  bounties?: Record<string, number>;
  /** a PKO by the file's own words (a bounty that grew), else unknown */
  pko?: true;
  /** players left at that hand's start, as the busts at this table bound it */
  left?: { atMost?: number; atLeast?: number; why: string };
}

// a seat line's bounty: PokerStars "(10,250 in chips, $8.80 bounty)", Winamax "(20000, 2.50€ bounty)"
const SEAT_BOUNTY = /^Seat \d+: (.{1,64}?) \(\s*[\d.,]+(?: in chips)?,\s*[$€£]?\s?(\d[\d,]*(?:\.\d+)?)\s?[€£]?\s+bounty\)/gim;
// a bust at this table: "alpha finished the tournament in 45th place" (and "and received $12.34")
const BUST = /^(.{1,64}?) finished the tournament in (\d+)(?:st|nd|rd|th)? place/gim;
const PKO = /bounty increases by/i;

const num = (s: string) => Number(s.replace(/,/g, ""));
const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** The table at a tournament hand history's last hand that reads, or null for text with no tournament hand in it. */
export function readTableFile(text: string): FileTable | null {
  const hands = splitHands(text);
  for (let i = hands.length - 1; i >= 0; i--) {
    let h;
    try {
      h = parseHandHistory(hands[i]!);
    } catch {
      continue;
    }
    if (!h.tournament) continue;
    const out: FileTable = { hand: i + 1, hands: hands.length, site: h.site, tournament: h.tournament, players: h.players, stacks: h.stacks, ante: h.ante, bb: h.bb, hero: h.hero };
    const posOf = new Map(h.seats.map((s) => [s.name, s.pos]));
    const bounties: Record<string, number> = {};
    for (const m of hands[i]!.matchAll(SEAT_BOUNTY)) {
      const p = posOf.get(m[1]!.trim());
      if (p) bounties[p] = num(m[2]!);
    }
    if (Object.keys(bounties).length) out.bounties = bounties;
    if (hands.some((x) => PKO.test(x))) out.pko = true;
    // (busts in the hands before this one bound it from above; one in this hand from below)
    let a: { n: number; who: string; hand: number } | null = null;
    let b: { n: number; who: string } | null = null;
    for (let k = 0; k <= i; k++)
      for (const m of hands[k]!.matchAll(BUST)) {
        const place = Number(m[2]);
        if (k < i && (!a || place - 1 < a.n)) a = { n: place - 1, who: m[1]!.trim(), hand: k + 1 };
        if (k === i && (!b || place > b.n)) b = { n: place, who: m[1]!.trim() };
      }
    if (a || b)
      out.left = {
        ...(a ? { atMost: a.n } : {}),
        ...(b ? { atLeast: b.n } : {}),
        why: [a && `${a.who} finished ${nth(a.n + 1)} in hand ${a.hand}, so at most ${a.n} were left after it`, b && `${b.who} finishes ${nth(b.n)} in this hand, so ${b.n} or more were in at its start`].filter(Boolean).join("; "),
      };
    return out;
  }
  return null;
}

/** What was read and set, and what the file doesn't say, in words. */
export function fileTableWords(t: FileTable): string {
  const said: string[] = [
    `hand ${t.hand} of ${t.hands} (the file's last that reads): ${t.players} seats, ${Object.entries(t.stacks)
      .map(([p, v]) => `${p} ${v}bb`)
      .join(", ")}${t.ante ? `, a ${t.ante}bb ante` : ""} (at a ${t.bb.toLocaleString("en-US")} big blind)`,
  ];
  if (t.bounties) said.push(`each seat's bounty as written (${Object.entries(t.bounties).map(([p, v]) => `${p} ${v}`).join(", ")})${t.pko ? ", a PKO (a bounty grew in the file)" : ""}`);
  if (t.left) said.push(`players left: ${t.left.atMost !== undefined ? `at most ${t.left.atMost}` : ""}${t.left.atMost !== undefined && t.left.atLeast !== undefined ? ", " : ""}${t.left.atLeast !== undefined ? `at least ${t.left.atLeast}` : ""} (${t.left.why})`);
  const not = [
    t.left ? "the exact players left" : "how many players are left",
    "the other tables' stacks",
    "the payouts",
    ...(t.bounties && !t.pko ? ["whether the bounties are KO or PKO"] : []),
  ];
  return `Read ${said.join("; ")}. Not in the file: ${not.join(", ")}`;
}
