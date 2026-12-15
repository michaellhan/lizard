// Real final tables (2026-12-15): tournaments' last tables as PokerNews's live reports published them, with their own chips,
// blinds, ante and prizes, each opening in Study or Practice with the preflop of its first hand stored
// (engine/pf_icm_stored.py REAL_SET, built as the other stored spots are). realTables.json is the record, in chips and money
// as the pages give them, with each page's address and the day it was read; this file and the engine each turn it into big
// blinds the same way (pfIcmStored.test.ts holds the two together). The players aren't named: the seats are positions, and
// the source says who sat where.
//
// One rule for all of them. A table is in only where the report gives every seat's chips in seat order, the blinds and ante
// and the prizes of the places left; where its first hands (or a plain statement) put the button in one seat for hand 1 and
// nothing in them contradicts it (`hands`: the positions it reports, by hand number); and where the chips add up to the
// entries' starting stacks within 0.5%. Nothing is assumed. `startingStack` is as the pages state it, or the round number
// the count gives where none was found stated (WSOP 2026 and 2023, EPT Monte Carlo 2026 and 2024, the four online). The
// prizes are the ones posted, whatever a deal at the end paid. What was looked at and left out, and why, is in
// docs/ACCURACY.md 48.
import { seatsOf } from "@/poker/seats";
import record from "./realTables.json";
import { presetAnte, type StagePreset } from "./tournament";

export interface RealTable {
  id: string;
  event: string;
  year: number;
  buyIn: string;
  online: boolean;
  /** the final table's first hand, or the first hand of the last day, the table already playing */
  start: "table" | "day";
  entries: number;
  startingStack: number;
  /** small and big blind, in chips */
  blinds: [number, number];
  /** a big-blind ante (the big blind puts in the table's), or each seat's own, in chips */
  ante: { kind: "bb" | "each"; chips: number };
  /** the seat with the button in the first hand, by its number */
  button: number;
  /** what fixes it: [hand, seat, position] as reported, hand 1 the first */
  hands: [number, number, string][];
  /** [seat number, chips], in seat order (an empty seat's number is missing) */
  seats: [number, number][];
  currency: string;
  /** the places left, first place first */
  prizes: number[];
  source: { title: string; url: string; read: string };
  /** where the prizes are on another page than the chips */
  prizesUrl?: string;
}

export const REAL_TABLES = record as unknown as readonly RealTable[];

/** To 0.01bb, half up (the engine's list rounds alike). */
const cent = (x: number) => Math.round(x * 100) / 100;

/** The seat numbers in the order they act before the flop in hand 1: the button third from the end, then the blinds. */
export function actingOrder(t: RealTable): [number, number][] {
  const k = t.seats.findIndex(([s]) => s === t.button);
  return t.seats.map((_, i) => t.seats[(k + 3 + i) % t.seats.length]!);
}

/** The average stack left, in big blinds. */
export const realAverage = (t: RealTable): number => t.seats.reduce((a, [, c]) => a + c, 0) / t.seats.length / t.blinds[1];

export const realTableName = (t: RealTable): string => `${t.event} ${t.year}, ${t.seats.length} left`;

/** The table as a preset: every stack in big blinds at that level, the ante as the engine takes it (a big-blind ante as each
 * seat's share of it, as the stages are), the prizes in the event's money. */
export function realTableSpot(t: RealTable): StagePreset {
  const [, bb] = t.blinds;
  return {
    name: realTableName(t),
    about: `${t.start === "table" ? "The final table's first hand" : "The last day's first hand"}, ${t.seats.length} left of ${t.entries.toLocaleString("en-US")} entries (${t.buyIn}${t.online ? ", online" : ""}), stacks in big blinds at ${chipWords(t.blinds[0])}/${chipWords(bb)}`,
    players: t.seats.length,
    stacks: actingOrder(t).map(([, c]) => cent(c / bb)),
    payouts: t.prizes,
    ...(t.ante.kind === "each" ? { ante: cent(t.ante.chips / bb) } : {}),
  };
}

/** Every real table as a stored spot, in the record's order. */
export const REAL_TABLE_SET: readonly StagePreset[] = REAL_TABLES.map(realTableSpot);

const BY_ID = new Map(REAL_TABLES.map((t, i) => [t.id, { table: t, spot: REAL_TABLE_SET[i]! }]));
/** A real table by its id (a link's), or undefined. */
export const realTableById = (id: string | null | undefined) => (id ? BY_ID.get(id) : undefined);

/** Chips in short ("1.6M", "125k", "50k", "37,500"). */
export function chipWords(x: number): string {
  if (x >= 1e6 && x % 1e4 === 0) return `${x / 1e6}M`;
  return x >= 1e4 && x % 1e3 === 0 ? `${x / 1e3}k` : x.toLocaleString("en-US");
}

/** Money as the pages write it, whole where it is. */
export const moneyWords = (t: RealTable, x: number): string =>
  `${t.currency}${x.toLocaleString("en-US", Number.isInteger(x) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The level as the report has it: the blinds and the ante, in chips. */
export const levelWords = (t: RealTable): string =>
  `${chipWords(t.blinds[0])}/${chipWords(t.blinds[1])}, ${t.ante.kind === "bb" ? `${chipWords(t.ante.chips)} big-blind ante` : `${chipWords(t.ante.chips)} ante each`}`;

/** Where the engine's game isn't the table's: the small blind it plays (half the big blind) and an ante rounded to the cent.
 * The big-blind ante's split is said for the whole list. Null where there's nothing to say. */
export function realTableDiffers(t: RealTable): string | null {
  const [sb, bb] = t.blinds;
  const out: string[] = [];
  // (which way, for all four: ACCURACY 48.3. The other seats move by half a point of hands on average)
  if (sb * 2 !== bb) out.push(`The small blind was ${chipWords(sb)}, ${cent(sb / bb)}bb; Lizard's solver always posts 0.5bb, so the small blind plays ${sb * 2 > bb ? "fewer" : "more"} hands here than it should`);
  const a = t.ante.chips / bb;
  if (t.ante.kind === "each" && cent(a) !== a) out.push(`The ante was ${a}bb a seat, played as ${presetAnte(realTableSpot(t))}bb`);
  return out.length ? `${out.join(". ")}.` : null;
}

/** The position each seat number has in hand 1. */
export const realPositions = (t: RealTable): { seat: number; chips: number; pos: string; bb: number }[] => {
  const names = seatsOf(t.seats.length);
  return actingOrder(t).map(([seat, chips], i) => ({ seat, chips, pos: names[i]!, bb: cent(chips / t.blinds[1]) }));
};
