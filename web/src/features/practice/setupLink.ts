// A Practice setup as a link: what's played, your seat and the table, and how its decisions are put to you (ways.ts), in
// the address, so a page can offer a session with its settings and nothing need be stored until you save it. A link can
// come from anywhere, so it's read as a stored setup is (data/scenarios.ts readSetup): one that makes no sense starts
// nothing. A real final table's link names the table (tournaments/realTables.ts), and the stacks, blinds and prizes are
// read from Lizard's record of it, not from the address.
import { readSetup, type ScenarioSetup } from "@/data/scenarios";
import { realTableById } from "@/features/tournaments/realTables";
import { presetAnte, type StagePreset } from "@/features/tournaments/tournament";
import { seatsOf } from "@/poker/seats";
import { isPotDrill, pfByDefault, type PotDrill } from "./practice";
import { linkedWays, WAY_PARAMS, waysOf, type PlayWays } from "./ways";

export type PlayKind = "full" | "preflop" | PotDrill;
export interface LinkSetup extends PlayWays {
  play: PlayKind;
  /** a seat's name, or "moves" */
  seat: string;
  players: number;
  stack: number;
  /** a pot drill's hand filter, by its key (handFilter.ts) */
  hand?: string;
}

const GAME_PARAMS = ["play", "seat", "players", "stack", "hand", "table"] as const;
export const SETUP_PARAMS: readonly string[] = [...GAME_PARAMS, ...WAY_PARAMS];

/** The setup a link stands for, whole and playable, else null. */
export function linkSetup({ play, seat, players, stack, hand, ...ways }: LinkSetup): ScenarioSetup | null {
  const s = play === "full" || play === "preflop" || isPotDrill(play) ? readSetup({ players, stack, opts: { ...ways, seat, preflopOnly: play === "preflop", pot: isPotDrill(play) ? play : null, hand } }) : null;
  // (a link says nothing of the grade, so preflop is graded by the solve where the game is stored, as a new session's is)
  return s && { ...s, opts: pfByDefault(s.players, s.stack, s.opts) };
}

export const setupLink = ({ play, seat, players, stack, hand, ...ways }: LinkSetup): string =>
  `/practice?${new URLSearchParams({ play, seat, players: String(players), stack: String(stack), ...(hand ? { hand } : {}), ...Object.fromEntries(Object.entries(waysOf(ways)).map(([k, v]) => [k, String(v)])) })}`;

/** A real final table's session: `play=table` and the table's id. */
export const realTableLink = (id: string): string => `/practice?${new URLSearchParams({ play: "table", table: id })}`;

/** A tournament preset as a session: its stacks, ante and prizes, your seat moving, preflop graded by the solve where the
 * game is stored; null where Practice can't deal it. */
export function presetSetup(st: StagePreset): ScenarioSetup | null {
  const stack = Math.max(...st.stacks);
  const stacks = Object.fromEntries(seatsOf(st.players).map((p, i) => [p, st.stacks[i]!]));
  const s = readSetup({ players: st.players, stack, opts: { seat: "moves", ante: presetAnte(st), tournament: { model: "icm", stacks, payouts: st.payouts } } });
  return s && { ...s, opts: pfByDefault(s.players, s.stack, s.opts) };
}

/** What a link's setup is called, where it has a name of its own (a real final table's). */
export const setupLinkName = (p: URLSearchParams): string | undefined => (p.get("play") === "table" ? realTableById(p.get("table"))?.spot.name : undefined);

/** The link's own params in an address, as a string that stands still while nothing about them moves; null with none. */
export function setupLinkKey(p: URLSearchParams): string | null {
  if (!p.get("play")) return null;
  return new URLSearchParams(SETUP_PARAMS.flatMap((k) => (p.get(k) ? [[k, p.get(k)!]] : []))).toString();
}

/** A link's setup read back; null where it isn't one. */
export function readSetupLink(p: URLSearchParams): ScenarioSetup | null {
  const [play, seat, players, stack, hand, table] = GAME_PARAMS.map((k) => p.get(k));
  if (play === "table") {
    const real = realTableById(table);
    return real ? presetSetup(real.spot) : null;
  }
  if (!play || !seat || !players || !stack) return null;
  return linkSetup({ play: play as PlayKind, seat, players: Number(players), stack: Number(stack), ...(hand === null ? {} : { hand: hand! }), ...linkedWays(p) });
}
