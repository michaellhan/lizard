// The tournament spots the worker answers from a stored preflop solve (engine/pf_icm_stored.py, built by
// scripts/pf_icm/build_stored.py into engine/pf_icm/, engine/pf_icm.py's game on the calibrated flop model): the stage and format
// presets, the final-table set (its payout structures and shapes), the bounty set (KO and PKO), the satellite set, the
// chip EV set and the real final tables (tournaments/realTables.ts). A Practice session set to one of these, as it sets the table and not played out, has its preflop graded by
// the solve as a cash session's is by the stored grid, and so does Analyze for a hand kept from one (in prize equity).
//
// PF_ICM_PRESETS is every spot the build makes, in engine/pf_icm_stored.py ALL's order; pfIcmBuilt.json (written by the
// build's `index`) the ones whose files are under their games' keys now (the flop model's tag, which names the class
// equity table and the calibration, is in the key). Only those are matched: a spot whose file is missing or stale (another
// model, equity table or calibration: its key is another) is said to need a solve.
// pfIcmStored.test.ts holds the lists to engine/pf_icm/sets.json and the manifest, each one's request as Practice sends it.
//
// Left out: the spin and the double or nothing in chip EV, whose games the cash grid holds (equal stacks, no ante). The 7-
// to 9-player spots are stored on the 7-9 handed tree (nobody cold 4bets or cold-calls a 3bet, at most two see a flop),
// said in the answer.
import { BOUNTY_SET, CHIP_SET, FINAL_TABLE_SET, mysteryEnvelopes, presetAnte, SATELLITE_SET, STORED_STAGES, storedStage, type StagePreset } from "@/features/tournaments/tournament";
import { REAL_TABLE_SET } from "@/features/tournaments/realTables";
import { seatsOf } from "@/poker/seats";
import built from "./pfIcmBuilt.json";

/** The stage and format presets stored, in the manifest's order. */
export const PF_ICM_STAGES = STORED_STAGES;

/** Every spot the build makes, in its order: the presets, the final-table set, the bounty, satellite and chip EV sets, the real final tables. */
export const PF_ICM_PRESETS: readonly StagePreset[] = [
  ...PF_ICM_STAGES.map(storedStage),
  ...FINAL_TABLE_SET,
  ...BOUNTY_SET,
  ...SATELLITE_SET,
  ...CHIP_SET,
  ...REAL_TABLE_SET,
];

/** The built spots' PF_ICM_PRESETS indexes, from the runs pfIcmBuilt.json keeps them in ([first, last], both in). */
export const expandRanges = (ranges: readonly (readonly number[])[]): number[] => ranges.flatMap(([a, b]) => Array.from({ length: b! - a! + 1 }, (_, k) => a! + k));

/** The flop model's tag the stored files are built on (pf_icm.FLOP_MODEL_TAG), and which spots are built (PF_ICM_PRESETS indexes). */
export const PF_ICM_BUILD: { model: string; built: readonly number[] } = (() => {
  // (the indexes themselves, as a test may give them, are taken as they are)
  const raw = built as { model: string; ranges?: number[][]; built?: number[] };
  return { model: raw.model, built: raw.built ?? expandRanges(raw.ranges ?? []) };
})();

/** The spots whose stored solve is built on the current game: the only ones matched. */
export const PF_ICM_STORED: readonly StagePreset[] = PF_ICM_BUILD.built.map((i) => PF_ICM_PRESETS[i]!).filter(Boolean);
const STORED = new Set(PF_ICM_STORED);

/** A tournament session's game, as far as the stored solve's key goes. */
export interface IcmGame {
  model: "icm" | "chips";
  stacks: Record<string, number>;
  payouts?: number[];
  field?: { players: number; avg: number };
  /** KO or PKO: each seat's bounty (or every seat's), and the other tables' average; mystery: the envelopes left (as
   * Practice keeps them), or the money in them and how many (as the engine is asked) */
  bounty?: { format: string; seats?: Record<string, number>; each?: number; field?: number; envelopes?: number[]; pool?: number; left?: number };
}

/** A preset's game, as a session set to it is (one prize: chip EV, no other tables). */
export const presetGame = (st: StagePreset): IcmGame => {
  const stacks = Object.fromEntries(seatsOf(st.players).map((p, i) => [p, st.stacks[i]!]));
  if (st.payouts.length < 2) return { model: "chips", stacks };
  return {
    model: "icm",
    stacks,
    payouts: st.payouts,
    ...(st.field ? { field: st.field } : {}),
    ...(st.bounty ? { bounty: presetBounty(st) } : {}),
  };
};

/** A preset's bounties as a session set to it has them: every head the same, or each seat's own (`heads`), the other
 * tables' average `each`; mystery, its envelopes (`mysteryEnvelopes`). */
export function presetBounty(st: StagePreset): NonNullable<IcmGame["bounty"]> {
  const b = st.bounty!;
  if (b.format === "mystery") return { format: b.format, envelopes: mysteryEnvelopes(st) };
  if (b.heads) return { format: b.format, seats: Object.fromEntries(seatsOf(st.players).map((p, i) => [p, b.heads![i]!])), field: b.each };
  return { format: b.format, each: b.each, field: b.each };
}

const same = (a: readonly number[] | undefined, b: readonly number[] | undefined) => (a ?? []).length === (b ?? []).length && (a ?? []).every((x, i) => Math.abs(x - b![i]!) < 1e-9);
const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-9;

const cent = (x: number) => Math.round(x * 100) / 100;

/** Whether the session's bounties are the preset's: none and none; or the same format with each seat's its head (every
 * head the same, or the preset's own `heads`) and the other tables' average its bounty a head; or mystery with as many
 * envelopes left and as much in them, to the cent (all the engine is asked: the pool and how many). */
function sameBounty(p: StagePreset, b: IcmGame["bounty"], seats: readonly string[]): boolean {
  if (!p.bounty || !b) return !p.bounty && !b;
  if (b.format !== p.bounty.format) return false;
  const each = p.bounty.each;
  if (p.bounty.format === "mystery") {
    const left = p.players + (p.field?.players ?? 0) - 1;
    const n = b.envelopes ? b.envelopes.length : b.left;
    const pool = b.envelopes ? cent(b.envelopes.reduce((x, y) => x + y, 0)) : b.pool;
    return n === left && near(pool, cent(each * left));
  }
  const heads = p.bounty.heads;
  return seats.every((s, i) => near(b.seats?.[s] ?? b.each, heads ? heads[i]! : each)) && near(b.field ?? 0, each);
}

/** The stored spot this session's game is, or null: the same table, every seat's chips, ante, prizes (one prize: chip EV),
 * other tables and bounties, among the spots built on the current game. */
export function pfIcmStage(players: number, stack: number, ante: number | undefined, t: IcmGame | undefined, among: readonly StagePreset[] = PF_ICM_STORED): StagePreset | null {
  if (!t) return null;
  const seats = seatsOf(players);
  const chips = t.model === "chips";
  return (
    among.find(
      (p) =>
        p.players === players &&
        Math.abs(Math.max(...p.stacks) - stack) < 1e-9 &&
        Math.abs(presetAnte(p) - (ante ?? 0)) < 1e-9 &&
        (chips ? p.payouts.length === 1 && !t.bounty : p.payouts.length > 1 && same(p.payouts, t.payouts) && sameBounty(p, t.bounty, seats)) &&
        (chips || (p.field ? !!t.field && t.field.players === p.field.players && Math.abs(t.field.avg - p.field.avg) < 1e-9 : !t.field)) &&
        seats.every((s, i) => Math.abs((t.stacks[s] ?? stack) - p.stacks[i]!) < 1e-9),
    ) ?? null
  );
}

const count = (set: readonly StagePreset[]) => set.filter((p) => STORED.has(p)).length;

/** The stored spots in words: the presets, and each set with how many of its spots are built. */
export const PF_ICM_WORDS = PF_ICM_STORED.length
  ? `the presets ${PF_ICM_STAGES.filter((n) => PF_ICM_STORED.some((p) => p.name === n)).join(", ")}; the final-table set (${count(FINAL_TABLE_SET)} spots), the bounty set (${count(BOUNTY_SET)}), the satellite set (${count(SATELLITE_SET)}), the chip EV set (${count(CHIP_SET)}) and the real final tables (${count(REAL_TABLE_SET)}), on the Tournaments page`
  : "none at the moment (the stored solves are being rebuilt on the current game)";
