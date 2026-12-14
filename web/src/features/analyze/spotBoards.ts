// The spot table after the flop (nodes.ts spotTable), split by board. Three splits, each over the spots of the streets
// it can read:
// - Flop texture: every spot after the flop, its decisions by their flop's texture in one group at a time (high card,
//   suits, pairing, connectedness: practice/texture.ts, the classes Drills, the board view and the breakdowns use).
// - Turn card: turn and river spots, by what the turn card did to the flop.
// - River card: river spots, by what the river card did to the turn's board.
// What a card did is study/runouts.ts cardClass, the classes Study's turn and river reports and Reports' turn report use,
// so a row here reads against theirs: the first of these that holds, in this order: completes a flush, pairs the board,
// completes a straight, an overcard, an undercard, a brick (CARD_MEANS says each in words). A split row is the table's
// own row (nodes.ts spotRow) over its decisions: your fold, check or call and bet or raise against the answer's for the
// same hands, its count, its marks, and the EV given up per decision past the answers' noise. A decision whose hand
// keeps too little of the board for the split is counted under `left`, with why. Worked out only when a split is chosen:
// one pass over the decisions, each board read once.
import type { DecisionRecord, HandRecord } from "@/data/db";
import { TEXTURE_GROUPS, texture, type TextureKey } from "@/features/practice/texture";
import { cardClass, CLASSES, type CardClass } from "@/features/study/runouts";
import { bySize, isSpotDecision, spotRow, type SpotRow } from "./nodes";
import { spotOf } from "./report";

export type BoardSplit = "flop" | "turn" | "river";

export interface SplitInfo {
  /** the control's words */
  label: string;
  /** the streets whose spots it splits */
  streets: readonly string[];
  /** the board's characters it reads: the flop, the flop and turn, all five */
  need: number;
  /** why a decision has no class under it */
  why: string;
}

export const SPLITS: Record<BoardSplit, SplitInfo> = {
  flop: { label: "Flop texture", streets: ["flop", "turn", "river"], need: 6, why: "its hand keeps no flop" },
  turn: { label: "Turn card", streets: ["turn", "river"], need: 8, why: "its hand keeps no turn card" },
  river: { label: "River card", streets: ["river"], need: 10, why: "its hand keeps no river card" },
};
export const SPLIT_ORDER: readonly BoardSplit[] = ["flop", "turn", "river"];

/** The card classes in the order cardClass tries them: a card is in the first that holds. */
export const CARD_ORDER: readonly CardClass[] = ["flush", "pair", "straight", "over", "under", "brick"];
/** What each card class means, as cardClass reads it ("the board": the cards before the new one). */
export const CARD_MEANS: Record<CardClass, string> = {
  flush: "its suit's third card on the board, or more",
  pair: "its rank is already on the board",
  straight: "it and two or more of the board's ranks fit in five ranks in a row (the ace high or low)",
  over: "above every card on the board",
  under: "below the board's top card and above its lowest",
  brick: "below every card on the board",
};

/** What each flop texture class means (texture.ts texture). */
export const TEXTURE_MEANS: Record<TextureKey, Record<string, string>> = {
  hi: { A: "its top card is an ace", K: "its top card is a king", Q: "its top card is a queen", J: "its top card is a jack", T: "its top card is a ten", "9-": "its top card is a nine or lower" },
  suits: { rainbow: "three suits", twotone: "two cards of one suit", mono: "all three of one suit" },
  pair: { unpaired: "three ranks", paired: "two cards of one rank", trips: "three of one rank" },
  conn: {
    conn: "its three ranks fit in five in a row (the ace high or low): a straight with two hole cards",
    semi: "two of its ranks fit in five in a row",
    dry: "no two of its ranks do",
  },
};

export interface SplitClass {
  /** the class's key: a texture value ("mono") or a card class ("flush") */
  key: string;
  label: string;
  means: string;
}

/** A split's classes in the table's order: the texture group's own order, or the order cards are tried in. */
export function splitClasses(by: BoardSplit, group: TextureKey = "hi"): SplitClass[] {
  if (by === "flop") {
    const g = TEXTURE_GROUPS.find((x) => x.key === group)!;
    return Object.entries(g.values).map(([key, label]) => ({ key, label, means: TEXTURE_MEANS[group][key]! }));
  }
  return CARD_ORDER.map((key) => ({ key, label: CLASSES[key], means: CARD_MEANS[key] }));
}

const CARDS = /^(?:[2-9TJQKA][shdc])+$/;

/** A board's class under a split (its first `need` characters), or null where it doesn't hold that much of the board. */
export function boardClass(board: string, by: BoardSplit, group: TextureKey = "hi"): string | null {
  const b = board.slice(0, SPLITS[by].need);
  if (b.length < SPLITS[by].need || !CARDS.test(b)) return null;
  if (by === "flop") return texture(b)[group];
  return by === "turn" ? cardClass(b.slice(0, 6), b.slice(6, 8)) : cardClass(b.slice(0, 8), b.slice(8, 10));
}

export interface SplitRow extends SpotRow {
  cls: SplitClass;
}

export interface SplitSpot {
  /** the spot's row over all of its decisions, as the unsplit table has it */
  spot: SpotRow;
  /** then by board, in the split's order; a class with no decision gets no row */
  rows: SplitRow[];
}

export interface SpotSplit {
  by: BoardSplit;
  group: TextureKey;
  /** the spots of the split's streets, the most decisions first */
  spots: SplitSpot[];
  /** decisions of those spots with no class, by why */
  left: { why: string; n: number }[];
}

/** The spot table's spots on the split's streets, each then by board. */
export function splitSpots(ds: readonly DecisionRecord[], byId: ReadonlyMap<string, HandRecord>, by: BoardSplit, group: TextureKey = "hi"): SpotSplit {
  const { streets, need, why } = SPLITS[by];
  const seen = new Map<string, string | null>();
  const spots = new Map<string, { all: DecisionRecord[]; by: Map<string, DecisionRecord[]> }>();
  let none = 0;
  for (const d of ds) {
    if (!streets.includes(d.street) || !isSpotDecision(d)) continue;
    const key = spotOf(d)!;
    let s = spots.get(key);
    if (!s) spots.set(key, (s = { all: [], by: new Map() }));
    s.all.push(d);
    const b = (byId.get(d.handId)?.board ?? "").slice(0, need);
    let c = seen.get(b);
    if (c === undefined) seen.set(b, (c = boardClass(b, by, group)));
    if (c === null) none++;
    else (s.by.get(c) ?? s.by.set(c, []).get(c)!).push(d);
  }
  const classes = splitClasses(by, group);
  return {
    by,
    group,
    spots: [...spots]
      .map(([key, s]) => ({
        spot: spotRow(key, s.all),
        rows: classes.flatMap((cls) => {
          const rs = s.by.get(cls.key);
          return rs ? [{ ...spotRow(key, rs), cls }] : [];
        }),
      }))
      .sort((a, b) => bySize(a.spot, b.spot)),
    left: none ? [{ why, n: none }] : [],
  };
}

/** A split row's decisions: the spot's, on boards of the class. */
export const splitTest =
  (byId: ReadonlyMap<string, HandRecord>, by: BoardSplit, group: TextureKey, key: string, cls: string) =>
  (d: DecisionRecord): boolean =>
    isSpotDecision(d) && spotOf(d) === key && SPLITS[by].streets.includes(d.street) && boardClass(byId.get(d.handId)?.board ?? "", by, group) === cls;
